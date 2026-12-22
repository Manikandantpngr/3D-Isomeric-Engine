import * as THREE from 'three';
import type { MaterialSpec } from './types';

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is required for procedural materials.');
  return { canvas, ctx };
}

/**
 * Procedural PBR material factory. Prototype materials own shared textures; each node
 * receives lightweight clones so clipping and highlight state never leak to neighbors.
 */
export class MaterialLibrary {
  private prototypes = new Map<string, THREE.MeshPhysicalMaterial>();
  private byNode = new Map<string, Map<string, THREE.MeshPhysicalMaterial>>();
  private textures = new Map<string, THREE.CanvasTexture>();
  private allMaterials = new Set<THREE.Material>();
  private specs: Record<string, MaterialSpec>;

  constructor(specs: Record<string, MaterialSpec>) {
    this.specs = { ...specs };
    for (const [key, spec] of Object.entries(specs)) {
      this.prototypes.set(key, this.createMaterial(key, spec));
    }
    // Guaranteed built-in material for solid section caps.
    if (!this.prototypes.has('__sectionCap')) {
      this.prototypes.set('__sectionCap', this.createSectionCapMaterial());
    }
  }

  getSpec(key: string): MaterialSpec | undefined {
    return this.specs[key];
  }

  prototype(key: string): THREE.MeshPhysicalMaterial {
    return this.prototypes.get(key) ?? this.prototypes.values().next().value!;
  }

  setAnisotropy(value: number): void {
    for (const tex of this.textures.values()) {
      tex.anisotropy = value;
      tex.needsUpdate = true;
    }
  }

  sectionCapPrototype(): THREE.MeshPhysicalMaterial {
    return this.prototypes.get('__sectionCap') as THREE.MeshPhysicalMaterial;
  }

  forNode(nodeId: string, key: string): THREE.MeshPhysicalMaterial {
    let map = this.byNode.get(nodeId);
    if (!map) {
      map = new Map();
      this.byNode.set(nodeId, map);
    }
    let mat = map.get(key);
    if (!mat) {
      const proto = this.prototypes.get(key) ?? [...this.prototypes.values()][0];
      mat = proto.clone();
      mat.name = `${nodeId}:${key}`;
      mat.userData = { ...proto.userData, materialKey: key, nodeId };
      mat.clipShadows = true;
      mat.shadowSide = THREE.DoubleSide;
      this.allMaterials.add(mat);
      map.set(key, mat);
    }
    return mat;
  }

  /**
   * Shared geometry builder use: merge geometries that share a material within a node.
   * The engine tags meshes with material keys so stencil & clipping stay per-node.
   */
  cloneForExternalMesh(nodeId: string, source: THREE.Material, fallbackKey: string): THREE.Material {
    // External glTF materials can carry textures. Clone per node so cutaway is still isolated,
    // while sharing texture objects across instances to conserve GPU memory.
    const cloned = source.clone() as THREE.Material & { clippingPlanes?: THREE.Plane[] | null };
    cloned.userData = { ...(source.userData ?? {}), materialKey: fallbackKey, nodeId, external: true };
    if ('shadowSide' in cloned) (cloned as THREE.MeshStandardMaterial).shadowSide = THREE.DoubleSide;
    this.allMaterials.add(cloned);
    return cloned;
  }

  setNodeClipping(nodeId: string, planes: THREE.Plane[] | null, enabled: boolean): void {
    const map = this.byNode.get(nodeId);
    if (!map) return;
    for (const mat of map.values()) {
      applyClip(mat, enabled ? planes : null);
    }
  }

  setExternalMaterialClipping(materials: Iterable<THREE.Material>, planes: THREE.Plane[] | null, enabled: boolean): void {
    for (const mat of materials) applyClip(mat, enabled ? planes : null);
  }

  getMaterialsForNode(nodeId: string): THREE.Material[] {
    return [...(this.byNode.get(nodeId)?.values() ?? [])];
  }

  trackExternalMaterial(mat: THREE.Material): void {
    this.allMaterials.add(mat);
  }

  estimateTextureMemoryMB(): number {
    const seen = new Set<THREE.Texture>();
    let bytes = 0;
    const visitMat = (mat: THREE.Material) => {
      const std = mat as THREE.MeshStandardMaterial;
      for (const slot of ['map', 'roughnessMap', 'metalnessMap', 'bumpMap', 'normalMap', 'aoMap', 'emissiveMap', 'clearcoatMap'] as const) {
        const tex = (std as unknown as Record<string, unknown>)[slot] as THREE.Texture | null | undefined;
        if (tex) seen.add(tex);
      }
    };
    for (const m of this.allMaterials) visitMat(m);
    for (const tex of this.textures.values()) seen.add(tex);
    for (const tex of seen) {
      const img = tex.image as { width?: number; height?: number } | undefined;
      const w = img?.width ?? 0;
      const h = img?.height ?? 0;
      if (!w || !h) continue;
      if (tex.userData?.gpuCompressedBpp) {
        bytes += w * h * Number(tex.userData.gpuCompressedBpp) / 8;
      } else {
        const mipFactor = tex.generateMipmaps === false ? 1 : 4 / 3;
        bytes += w * h * 4 * mipFactor;
      }
    }
    return bytes / (1024 * 1024);
  }

  dispose(): void {
    for (const m of this.allMaterials) m.dispose();
    for (const m of this.prototypes.values()) m.dispose();
    for (const t of this.textures.values()) t.dispose();
    this.allMaterials.clear();
    this.prototypes.clear();
    this.byNode.clear();
    this.textures.clear();
  }

  private createMaterial(key: string, spec: MaterialSpec): THREE.MeshPhysicalMaterial {
    const params: THREE.MeshPhysicalMaterialParameters = {
      color: new THREE.Color(spec.color),
      metalness: spec.metalness ?? 0,
      roughness: spec.roughness ?? 0.5,
      clearcoat: spec.clearcoat ?? 0,
      clearcoatRoughness: spec.clearcoatRoughness ?? 0.2,
      iridescence: spec.iridescence ?? 0,
      iridescenceIOR: spec.iridescenceIOR ?? 1.3,
      transparent: spec.transparent ?? false,
      opacity: spec.opacity ?? 1,
      emissive: new THREE.Color(spec.emissive ?? '#000000'),
      emissiveIntensity: spec.emissiveIntensity ?? 0,
      envMapIntensity: spec.envMapIntensity ?? 1.0,
    };
    const mat = new THREE.MeshPhysicalMaterial(params);
    mat.name = key;
    mat.clipShadows = true;
    mat.shadowSide = THREE.DoubleSide;
    if (spec.sheen) {
      mat.sheen = spec.sheen;
      mat.sheenColor = new THREE.Color(spec.sheenColor ?? '#ffffff');
    }
    if (spec.anisotropy) mat.anisotropy = spec.anisotropy;

    if (spec.mapKind && spec.mapKind !== 'none') {
      if (spec.mapKind === 'brushed') {
        const tex = this.getOrCreateTexture('brushedBump', () => buildBrushedTexture());
        mat.bumpMap = tex;
        mat.bumpScale = spec.bumpScale ?? 0.008;
        mat.roughnessMap = tex;
      } else if (spec.mapKind === 'radialTracks') {
        const tex = this.getOrCreateTexture('radialTracks', () => buildRadialTrackTexture());
        mat.bumpMap = tex;
        mat.bumpScale = spec.bumpScale ?? 0.006;
        mat.roughnessMap = tex;
      } else if (spec.mapKind === 'pcbTraces') {
        const tex = this.getOrCreateTexture('pcbTraces', () => buildPcbTexture());
        mat.map = tex;
        mat.bumpMap = tex;
        mat.bumpScale = spec.bumpScale ?? 0.004;
      } else if (spec.mapKind === 'castGrain') {
        const tex = this.getOrCreateTexture('castGrain', () => buildGrainTexture());
        mat.bumpMap = tex;
        mat.bumpScale = spec.bumpScale ?? 0.018;
      } else if (spec.mapKind === 'sectionHatch') {
        const tex = this.getOrCreateTexture('sectionHatch', () => buildHatchTexture());
        mat.map = tex;
      }
    }

    mat.userData = {
      baseOpacity: mat.opacity,
      baseTransparent: mat.transparent,
      baseColor: spec.color,
      containsText: false,
      proceduralMapKind: spec.mapKind ?? 'none',
    };
    this.allMaterials.add(mat);
    return mat;
  }

  private createSectionCapMaterial(): THREE.MeshPhysicalMaterial {
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#e67850'),
      map: null,
      metalness: 0.04,
      roughness: 0.78,
      clearcoat: 0.1,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    mat.name = 'sectionCap';
    mat.userData = { containsText: false, baseOpacity: 1, baseTransparent: false };
    return mat;
  }

  private getOrCreateTexture(key: string, make: () => THREE.CanvasTexture): THREE.CanvasTexture {
    let t = this.textures.get(key);
    if (!t) {
      t = make();
      t.userData = { containsText: false, procedural: true };
      this.textures.set(key, t);
    }
    return t;
  }
}

function applyClip(mat: THREE.Material, planes: THREE.Plane[] | null): void {
  const m = mat as THREE.MeshStandardMaterial;
  const nextCount = planes ? planes.length : 0;
  const prevCount = (m.userData.clipCount as number | undefined) ?? 0;
  m.clippingPlanes = nextCount > 0 ? planes : null;
  m.clipShadows = nextCount > 0;
  m.userData.clipCount = nextCount;
  if (nextCount !== prevCount) m.needsUpdate = true;
}

function finalizeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, srgb = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildBrushedTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(256);
  ctx.fillStyle = 'rgb(205,205,205)';
  ctx.fillRect(0, 0, 256, 256);
  // Deterministic PRNG so QA screenshots never jitter.
  let seed = 741;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 1600; i++) {
    const y = rnd() * 256;
    const x = rnd() * 256;
    const len = 18 + rnd() * 95;
    const v = 165 + Math.floor(rnd() * 80);
    ctx.strokeStyle = `rgba(${v},${v},${v},0.42)`;
    ctx.lineWidth = rnd() > 0.9 ? 1.2 : 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.stroke();
  }
  return finalizeTexture(canvas, 3, 3, false);
}

function buildRadialTrackTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512);
  ctx.fillStyle = 'rgb(210,210,210)';
  ctx.fillRect(0, 0, 512, 512);
  const cx = 256, cy = 256;
  // Hundreds of data tracks + subtle servo bands. Pure geometry, zero typography.
  for (let r = 62; r < 253; r += 1.18) {
    const idx = Math.floor(r);
    const v = idx % 7 === 0 ? 176 : 200 + ((idx * 13) % 26);
    ctx.strokeStyle = `rgba(${v},${v},${v},0.75)`;
    ctx.lineWidth = idx % 19 === 0 ? 1.15 : 0.55;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(165,165,165,0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 64, cy + Math.sin(a) * 64);
    ctx.lineTo(cx + Math.cos(a) * 252, cy + Math.sin(a) * 252);
    ctx.stroke();
  }
  return finalizeTexture(canvas, 1, 1, false);
}

function buildPcbTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512);
  // Full-color solder mask plate so multiplication does not darken PCB material twice.
  ctx.fillStyle = '#f2fbf6';
  ctx.fillRect(0, 0, 512, 512);
  let seed = 90210;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;

  // Pale etched copper bus lines on a near-white mask factor (multiplied by material green).
  ctx.strokeStyle = 'rgba(145,195,158,0.85)';
  ctx.lineWidth = 2.2;
  for (let bus = 0; bus < 42; bus++) {
    const x = 20 + (bus % 21) * 23;
    const yStart = 18 + (bus % 4) * 12;
    const dir = bus < 21 ? 1 : -1;
    const len = 70 + rnd() * 180;
    ctx.beginPath();
    ctx.moveTo(x, yStart);
    ctx.lineTo(x, yStart + len * 0.4);
    ctx.lineTo(x + dir * 26, yStart + len * 0.4 + 26);
    ctx.lineTo(x + dir * 26, Math.min(494, yStart + len));
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(188,212,150,0.72)';
  ctx.lineWidth = 1.5;
  for (let bus = 0; bus < 32; bus++) {
    const y = 26 + bus * 14.5;
    const x0 = rnd() * 190;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x0 + 70, y);
    ctx.lineTo(x0 + 92, y + 18);
    ctx.lineTo(x0 + 170 + rnd() * 80, y + 18);
    ctx.stroke();
  }
  // Solder pads & vias (circles and tiny rings, not letters).
  for (let i = 0; i < 180; i++) {
    const x = 12 + rnd() * 488;
    const y = 12 + rnd() * 488;
    ctx.fillStyle = 'rgba(225,218,175,0.85)';
    ctx.beginPath();
    ctx.arc(x, y, 2.2 + rnd() * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(125,150,135,0.85)';
    ctx.beginPath();
    ctx.arc(x, y, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  // Component courtyard rectangles.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 16; i++) {
    const x = 18 + rnd() * 430;
    const y = 18 + rnd() * 430;
    ctx.strokeRect(x, y, 22 + rnd() * 38, 14 + rnd() * 26);
  }
  return finalizeTexture(canvas, 1, 1, true);
}

function buildGrainTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128);
  const image = ctx.createImageData(128, 128);
  let seed = 129;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < image.data.length; i += 4) {
    const v = 165 + Math.floor(rnd() * 80);
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return finalizeTexture(canvas, 4, 4, false);
}

function buildHatchTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(64);
  ctx.fillStyle = '#ef7448';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#b84122';
  ctx.lineWidth = 2.4;
  for (let k = -64; k <= 128; k += 16) {
    ctx.beginPath();
    ctx.moveTo(k, 64);
    ctx.lineTo(k + 64, 0);
    ctx.stroke();
  }
  // Hairline highlight so cross-section reads like an engineering plate.
  ctx.strokeStyle = 'rgba(255,220,195,0.55)';
  ctx.lineWidth = 1;
  for (let k = -64; k <= 128; k += 16) {
    ctx.beginPath();
    ctx.moveTo(k + 3, 64);
    ctx.lineTo(k + 67, 0);
    ctx.stroke();
  }
  return finalizeTexture(canvas, 10, 10, true);
}
