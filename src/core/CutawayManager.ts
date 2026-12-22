import * as THREE from 'three';
import type { MaterialLibrary } from './Materials';
import type { SectionState } from './types';
import { computeSectionPlane } from './helpers';

interface StencilEntry {
  index: number;
  plane: THREE.Plane;
  baseRenderOrder: number;
  stencilRoot: THREE.Group;
  backMat: THREE.MeshBasicMaterial;
  frontMat: THREE.MeshBasicMaterial;
  capMat: THREE.MeshPhysicalMaterial;
  cap: THREE.Mesh;
  pairs: Map<string, { src: THREE.Mesh; back: THREE.Mesh; front: THREE.Mesh }>;
}

export interface SectionSource {
  mesh: THREE.Mesh;
  partId: string;
}

/**
 * True solid sectioning using the stencil-buffer shell-counting method.
 * Keeps half-space normal·p + constant >= 0, fills cut interiors on plane caps,
 * and clears stencil state deterministically after each plane.
 */
export class CutawayManager {
  readonly enabledGroup = new THREE.Group();
  readonly capGroup = new THREE.Group();
  readonly entries: StencilEntry[] = [];
  private onePlaneArray: THREE.Plane[];
  private capMaterials: THREE.MeshPhysicalMaterial[] = [];
  private materialLibrary: MaterialLibrary;
  private modelRadius = 12;
  private activeSources: SectionSource[] = [];

  state: SectionState = {
    enabled: false,
    axis: 'y',
    position: 2.26,
    flipped: false,
    scope: 'shell',
  };

  constructor(scene: THREE.Scene, materialLibrary: MaterialLibrary) {
    this.materialLibrary = materialLibrary;
    this.enabledGroup.name = 'stencil-cutaway-volumes';
    this.capGroup.name = 'stencil-cutaway-caps';
    scene.add(this.enabledGroup, this.capGroup);

    for (let i = 0; i < 2; i++) {
      const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.26);
      const backMat = this.makeStencilMaterial(plane, THREE.BackSide, true);
      const frontMat = this.makeStencilMaterial(plane, THREE.FrontSide, false);

      const stencilRoot = new THREE.Group();
      stencilRoot.renderOrder = 0;
      this.enabledGroup.add(stencilRoot);

      const proto = materialLibrary.sectionCapPrototype();
      const capMat = proto.clone();
      capMat.map = null;
      capMat.color.set('#e67850');
      capMat.side = THREE.DoubleSide;
      capMat.roughness = 0.78;
      capMat.metalness = 0.04;
      capMat.clearcoat = 0;
      capMat.stencilWrite = true;
      capMat.stencilRef = 0;
      capMat.stencilFunc = THREE.NotEqualStencilFunc;
      capMat.stencilFail = THREE.ReplaceStencilOp;
      capMat.stencilZFail = THREE.ReplaceStencilOp;
      capMat.stencilZPass = THREE.ReplaceStencilOp;
      capMat.depthWrite = true;
      capMat.depthTest = true;
      capMat.clippingPlanes = [];
      this.capMaterials.push(capMat);

      const cap = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), capMat);
      cap.renderOrder = 10.5;
      cap.frustumCulled = false;
      cap.castShadow = false;
      cap.receiveShadow = false;
      cap.onAfterRender = (renderer) => renderer.clearStencil();
      this.capGroup.add(cap);

      this.entries.push({
        index: i,
        plane,
        baseRenderOrder: 10,
        stencilRoot,
        backMat,
        frontMat,
        capMat,
        cap,
        pairs: new Map(),
      });
    }

    this.onePlaneArray = [this.entries[0].plane];
    this.enabledGroup.renderOrder = 0;
    this.capGroup.renderOrder = 0;
    this.enabledGroup.visible = false;
    this.capGroup.visible = false;
  }

  /** Returns active clipping planes (reference stable for current count). */
  getClipArray(): THREE.Plane[] {
    return this.onePlaneArray;
  }

  setModelBounds(radius: number): void {
    this.modelRadius = Math.max(4, radius * 2.8);
    for (const entry of this.entries) {
      entry.cap.scale.set(this.modelRadius, this.modelRadius, 1);
      const tex = entry.capMat.map;
      if (tex) {
        tex.repeat.set(this.modelRadius / 2.4, this.modelRadius / 2.4);
        tex.needsUpdate = true;
      }
    }
  }

  updateConfig(next: Partial<SectionState>): SectionState {
    this.state = { ...this.state, ...next };
    this.enabledGroup.visible = this.state.enabled;
    this.capGroup.visible = this.state.enabled;
    this.updatePlanes();
    return { ...this.state };
  }

  updatePlanes(): void {
    const plane = computeSectionPlane(this.state.axis, this.state.position, this.state.flipped);
    this.entries[0].plane.copy(plane);

    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      const active = this.state.enabled && i === 0 && this.activeSources.length > 0;
      e.stencilRoot.visible = active;
      e.cap.visible = active;
    }
    // Coplanar placement for entry 0 cap; normal faces into kept side so DoubleSide cap faces camera cleanly.
    const e0 = this.entries[0];
    this.entries[0].plane.coplanarPoint(e0.cap.position);
    e0.cap.lookAt(
      e0.cap.position.x - this.entries[0].plane.normal.x,
      e0.cap.position.y - this.entries[0].plane.normal.y,
      e0.cap.position.z - this.entries[0].plane.normal.z,
    );
    e0.cap.updateMatrix();
  }

  setSources(sources: SectionSource[]): void {
    this.activeSources = sources.filter((s) => Boolean(s.mesh?.geometry));
    const entry = this.entries[0];
    const wanted = new Map(this.activeSources.map((s) => [s.mesh.uuid, s.mesh]));
    for (const [key, pair] of entry.pairs) {
      if (!wanted.has(key)) {
        entry.stencilRoot.remove(pair.back, pair.front);
        entry.pairs.delete(key);
      }
    }
    for (const [key, mesh] of wanted) {
      const existing = entry.pairs.get(key);
      if (!existing) {
        const back = new THREE.Mesh(mesh.geometry, entry.backMat);
        const front = new THREE.Mesh(mesh.geometry, entry.frontMat);
        for (const m of [back, front]) {
          m.matrixAutoUpdate = false;
          m.matrixWorldAutoUpdate = false;
          m.frustumCulled = false;
          m.castShadow = false;
          m.receiveShadow = false;
          m.renderOrder = entry.baseRenderOrder;
          entry.stencilRoot.add(m);
        }
        entry.pairs.set(key, { src: mesh, back, front });
      } else {
        existing.back.geometry = mesh.geometry;
        existing.front.geometry = mesh.geometry;
      }
    }
    for (let i = 1; i < this.entries.length; i++) {
      this.entries[i].stencilRoot.visible = false;
      this.entries[i].cap.visible = false;
    }
    this.updatePlanes();
  }

  /** Called after scene.updateMatrixWorld so stencil shells match exact moving transforms. */
  syncMatrices(): void {
    const enabled = this.state.enabled && this.activeSources.length > 0;
    this.enabledGroup.visible = enabled;
    this.capGroup.visible = enabled;
    const entry = this.entries[0];
    let drawnAny = false;
    for (const pair of entry.pairs.values()) {
      let vis = pair.src.visible;
      let p = pair.src.parent;
      while (p && vis) {
        if (!p.visible) vis = false;
        p = p.parent;
      }
      pair.back.geometry = pair.src.geometry;
      pair.front.geometry = pair.src.geometry;
      pair.back.matrix.copy(pair.src.matrixWorld);
      pair.front.matrix.copy(pair.src.matrixWorld);
      pair.back.matrixWorld.copy(pair.src.matrixWorld);
      pair.front.matrixWorld.copy(pair.src.matrixWorld);
      pair.back.visible = vis;
      pair.front.visible = vis;
      if (vis) drawnAny = true;
    }
    const showCaps = enabled && drawnAny;
    entry.stencilRoot.visible = showCaps;
    entry.cap.visible = showCaps;
    for (let i = 1; i < this.entries.length; i++) {
      this.entries[i].stencilRoot.visible = false;
      this.entries[i].cap.visible = false;
    }
  }

  /** True when point is on the removed side of any active plane. */
  isPointClipped(world: THREE.Vector3): boolean {
    if (!this.state.enabled) return false;
    return this.onePlaneArray.some((p) => p.distanceToPoint(world) < -0.02);
  }

  get clippingActive(): boolean {
    return this.state.enabled;
  }

  get materialClipArray(): THREE.Plane[] | null {
    return this.state.enabled ? this.getClipArray() : null;
  }

  applyClippingToPart(materials: THREE.Material[], sectionThisPart: boolean): void {
    const useClip = this.state.enabled && sectionThisPart;
    for (const mat of materials) {
      const m = mat as THREE.MeshStandardMaterial;
      const nextCount = useClip ? 1 : 0;
      const prev = (m.userData.clipCount as number | undefined) ?? 0;
      m.clippingPlanes = useClip ? this.onePlaneArray : null;
      m.clipShadows = useClip;
      m.shadowSide = THREE.DoubleSide;
      m.userData.clipCount = nextCount;
      if (nextCount !== prev) m.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const e of this.entries) {
      e.backMat.dispose();
      e.frontMat.dispose();
      e.cap.geometry.dispose();
    }
    for (const m of this.capMaterials) m.dispose();
    this.enabledGroup.parent?.remove(this.enabledGroup);
    this.capGroup.parent?.remove(this.capGroup);
    this.activeSources = [];
  }

  private makeStencilMaterial(plane: THREE.Plane, side: THREE.Side, increment: boolean): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      side,
    });
    mat.clippingPlanes = [plane];
    const op = increment ? THREE.IncrementWrapStencilOp : THREE.DecrementWrapStencilOp;
    mat.stencilFail = op;
    mat.stencilZFail = op;
    mat.stencilZPass = op;
    return mat;
  }
}
