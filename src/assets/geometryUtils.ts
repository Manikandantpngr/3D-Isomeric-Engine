import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MaterialLibrary } from '../core/Materials';
import type { Vec3 } from '../core/types';

export interface BuilderContext {
  nodeId: string;
  materials: MaterialLibrary;
  material(key?: string): THREE.MeshPhysicalMaterial;
  geometry(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry;
  trackGeometry<T extends THREE.BufferGeometry>(geo: T): T;
  params: Record<string, unknown>;
}

interface TransformOpts {
  pos?: Vec3;
  rot?: Vec3;
  scale?: Vec3;
  matrix?: THREE.Matrix4;
}

/**
 * Batches closed solid sub-geometries by material into merged BufferGeometries.
 * Fewer draw calls and each disconnected island is still a closed stencil shell.
 */
export class MeshBatch {
  private buckets = new Map<string, THREE.BufferGeometry[]>();
  private group = new THREE.Group();

  constructor(private ctx: BuilderContext) {}

  add(matKey: string, geometry: THREE.BufferGeometry, opts: TransformOpts = {}): this {
    let g = geometry.clone();
    if (g.index) {
      const non = g.toNonIndexed();
      g.dispose();
      g = non;
    }
    for (const name of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(opts.rot ?? [0, 0, 0])));
    m.compose(
      new THREE.Vector3(...(opts.pos ?? [0, 0, 0])),
      q,
      new THREE.Vector3(...(opts.scale ?? [1, 1, 1])),
    );
    if (opts.matrix) m.premultiply(opts.matrix);
    g.applyMatrix4(m);

    const list = this.buckets.get(matKey) ?? [];
    list.push(g);
    this.buckets.set(matKey, list);
    return this;
  }

  box(matKey: string, w: number, h: number, d: number, pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0]): this {
    return this.add(matKey, new THREE.BoxGeometry(w, h, d), { pos, rot });
  }

  roundedBox(
    matKey: string,
    w: number,
    h: number,
    d: number,
    radius = 0.12,
    bevel = 0.03,
    pos: Vec3 = [0, 0, 0],
    rot: Vec3 = [0, 0, 0],
  ): this {
    const shape = roundedRectShape(w, d, Math.min(radius, w * 0.48, d * 0.48));
    const g = extrudeXZ(shape, h, bevel, 20);
    this.add(matKey, g, { pos, rot });
    g.dispose();
    return this;
  }

  cylinder(matKey: string, rTop: number, rBottom: number, h: number, pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0], seg = 32): this {
    this.add(matKey, new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, false), { pos, rot });
    return this;
  }

  ring(matKey: string, outer: number, inner: number, h: number, pos: Vec3 = [0, 0, 0], seg = 72, bevel = 0.008): this {
    const g = ringGeometry(outer, inner, h, seg, bevel);
    this.add(matKey, g, { pos });
    g.dispose();
    return this;
  }

  torus(matKey: string, major: number, tube: number, pos: Vec3 = [0, 0, 0], rot: Vec3 = [Math.PI / 2, 0, 0], scale: Vec3 = [1, 1, 1], tubularSegments = 64): this {
    const g = new THREE.TorusGeometry(major, tube, 12, tubularSegments);
    this.add(matKey, g, { pos, rot, scale });
    g.dispose();
    return this;
  }

  /** Closed tube along points, good for wiring/coil loops (closed curve prevents open stencil ends). */
  closedLoopTube(matKey: string, points: Vec3[], radius: number, segments = 96): this {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), true, 'centripetal');
    const g = new THREE.TubeGeometry(curve, segments, radius, 10, true);
    this.add(matKey, g);
    g.dispose();
    return this;
  }

  finish(): THREE.Group {
    for (const [key, geos] of this.buckets.entries()) {
      if (!geos.length) continue;
      const merged = geos.length === 1 ? geos[0].clone() : mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) throw new Error(`Failed to merge geometry bucket "${key}" in ${this.ctx.nodeId}`);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      this.ctx.trackGeometry(merged);
      const material = this.ctx.material(key);
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${this.ctx.nodeId}:${key}`;
      mesh.userData.partId = this.ctx.nodeId;
      mesh.userData.materialKey = key;
      mesh.castShadow = material.opacity >= 0.99;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.buckets.clear();
    return this.group;
  }
}

export function roundedRectPath(path: THREE.Path, w: number, d: number, r: number, cx = 0, cz = 0): THREE.Path {
  const hw = w / 2;
  const hd = d / 2;
  const rr = Math.max(0.001, Math.min(r, hw - 0.001, hd - 0.001));
  path.moveTo(cx - hw + rr, cz - hd);
  path.lineTo(cx + hw - rr, cz - hd);
  path.quadraticCurveTo(cx + hw, cz - hd, cx + hw, cz - hd + rr);
  path.lineTo(cx + hw, cz + hd - rr);
  path.quadraticCurveTo(cx + hw, cz + hd, cx + hw - rr, cz + hd);
  path.lineTo(cx - hw + rr, cz + hd);
  path.quadraticCurveTo(cx - hw, cz + hd, cx - hw, cz + hd - rr);
  path.lineTo(cx - hw, cz - hd + rr);
  path.quadraticCurveTo(cx - hw, cz - hd, cx - hw + rr, cz - hd);
  path.closePath();
  return path;
}

export function roundedRectShape(w: number, d: number, r: number, cx = 0, cz = 0): THREE.Shape {
  return roundedRectPath(new THREE.Shape(), w, d, r, cx, cz) as THREE.Shape;
}

export function roundedRingGeometry(
  outerW: number,
  outerD: number,
  innerW: number,
  innerD: number,
  h: number,
  outerR = 0.5,
  innerR = 0.35,
  bevel = 0.01,
): THREE.BufferGeometry {
  const shape = roundedRectShape(outerW, outerD, outerR);
  shape.holes.push(roundedRectPath(new THREE.Path(), innerW, innerD, innerR));
  return extrudeXZ(shape, h, bevel, 16);
}

/**
 * Extrudes a 2D shape in (x, z) plane along +Y and centers the solid on Y=0.
 * Returned geometry has shape coordinates mapped to (x, z) directly.
 */
export function extrudeXZ(shape: THREE.Shape, height: number, bevel = 0.015, curveSegments = 48): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevel > 0 ? 2 : 0,
    curveSegments,
  });
  geo.rotateX(Math.PI / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  geo.translate(0, -(bb.min.y + bb.max.y) / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

export function ringGeometry(outer: number, inner: number, height: number, seg = 72, bevel = 0.008): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  if (inner > 0) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const g = extrudeXZ(shape, height, bevel, seg);
  return g;
}

export function annularSectorGeometry(
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
  height: number,
  seg = 48,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const span = endAngle - startAngle;
  for (let i = 0; i <= seg; i++) {
    const a = startAngle + (span * i) / seg;
    const x = Math.cos(a) * outerR;
    const y = Math.sin(a) * outerR;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = seg; i >= 0; i--) {
    const a = startAngle + (span * i) / seg;
    shape.lineTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
  }
  shape.closePath();
  return extrudeXZ(shape, height, 0.008, 12);
}

export function applyPlanarUV(geo: THREE.BufferGeometry, span: number, offsetX = 0, offsetZ = 0): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) - offsetX) / span + 0.5;
    uv[i * 2 + 1] = (pos.getZ(i) - offsetZ) / span + 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** Creates a compact SVG schematic icon for library items (text-free). */
export function iconDataSvg(kind: string, color: string): string {
  const paths: Record<string, string> = {
    disk: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.4"/><path d="M12 4v2M20 12h-2"/>',
    head: '<path d="M4 17L15 6l3 3L7 20H4z"/><path d="M15 6l3-3 3 3-3 3"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
    case: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><circle cx="9" cy="10" r="3.5"/><path d="M14 15l4-3"/>',
    coil: '<circle cx="12" cy="12" r="3"/><path d="M12 3a9 9 0 0 1 9 9M12 21a9 9 0 0 1-9-9"/><circle cx="12" cy="5" r="1.4"/><circle cx="19" cy="12" r="1.4"/><circle cx="5" cy="12" r="1.4"/>',
    screw: '<circle cx="12" cy="12" r="7"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/>',
    default: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  };
  const body = paths[kind] ?? paths.default;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}`;
}
