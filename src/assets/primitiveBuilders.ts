import * as THREE from 'three';
import { MeshBatch, annularSectorGeometry, applyPlanarUV, extrudeXZ, roundedRingGeometry } from './geometryUtils';
import type { BuilderFn } from './hddBuilders';

const n = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * Generic JSON-composed builders for arbitrary textbook objects.
 * Any manifest can assemble an object without touching code.
 */
export const primitiveBuilders: Record<string, BuilderFn> = {
  'primitive/box': (ctx) => {
    const w = n(ctx.params.width, 2), h = n(ctx.params.height, 1), d = n(ctx.params.depth, 2);
    const r = n(ctx.params.radius, 0.12);
    const b = new MeshBatch(ctx);
    b.roundedBox('__primary', w, h, d, r, Math.min(0.04, h * 0.1), [0, 0, 0]);
    // Remap '__primary' bucket name by finishing with node primary material.
    return finishPrimary(ctx, b, w, d);
  },

  'primitive/cylinder': (ctx) => {
    const rt = n(ctx.params.radiusTop, n(ctx.params.radius, 1));
    const rb = n(ctx.params.radiusBottom, n(ctx.params.radius, 1));
    const h = n(ctx.params.height, 2);
    const seg = n(ctx.params.segments, 48);
    const geo = new THREE.CylinderGeometry(rt, rb, h, seg, 1, false);
    const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
    mesh.castShadow = mesh.receiveShadow = true;
    const group = new THREE.Group();
    group.add(mesh);
    return group;
  },

  'primitive/ring': (ctx) => {
    const outer = n(ctx.params.outer, 2), inner = n(ctx.params.inner, 1), h = n(ctx.params.height, 0.4);
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const geo = ringExtrude(shape, h, n(ctx.params.segments, 64));
    const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
    mesh.castShadow = mesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  },

  'primitive/sphere': (ctx) => {
    const geo = new THREE.SphereGeometry(n(ctx.params.radius, 1), n(ctx.params.segments, 40), 24);
    const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
    mesh.castShadow = mesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  },

  'primitive/torus': (ctx) => {
    const geo = new THREE.TorusGeometry(n(ctx.params.radius, 2), n(ctx.params.tube, 0.35), 20, 72);
    geo.rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
    mesh.castShadow = mesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  },

  'primitive/sector': (ctx) => {
    const outer = n(ctx.params.outer, 2), inner = n(ctx.params.inner, 1);
    const a0 = n(ctx.params.startAngle, 0), span = n(ctx.params.arcAngle, Math.PI / 2);
    const geo = annularSectorGeometry(outer, inner, a0, a0 + span, n(ctx.params.height, 0.5), 48);
    const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
    mesh.castShadow = mesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  },

  'primitive/gear': (ctx) => {
    const teeth = Math.max(4, Math.min(120, Math.round(n(ctx.params.teeth, 20))));
    const outer = n(ctx.params.outerRadius, 3);
    const root = n(ctx.params.rootRadius, outer * 0.82);
    const holeR = n(ctx.params.holeRadius, outer * 0.22);
    const h = n(ctx.params.height, 1);
    const internal = ctx.params.internal === true;

    const starPoints = (tipR: number, rootR: number): [number, number][] => {
      const pts: [number, number][] = [];
      const step = (Math.PI * 2) / teeth;
      for (let i = 0; i < teeth; i++) {
        const a = i * step;
        const samples: [number, number][] = [
          [a, rootR],
          [a + step * 0.16, rootR],
          [a + step * 0.3, tipR],
          [a + step * 0.62, tipR],
          [a + step * 0.76, rootR],
        ];
        for (const [ang, r] of samples) pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
      }
      return pts;
    };

    let shape: THREE.Shape;
    if (internal) {
      const bodyR = n(ctx.params.outerBody, root + 0.8);
      shape = new THREE.Shape();
      shape.absarc(0, 0, bodyR, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      const pts = starPoints(n(ctx.params.tipRadius, outer), root);
      pts.reverse().forEach(([x, y], idx) => (idx === 0 ? hole.moveTo(x, y) : hole.lineTo(x, y)));
      hole.closePath();
      shape.holes.push(hole);
    } else {
      shape = new THREE.Shape();
      const pts = starPoints(outer, root);
      pts.forEach(([x, y], idx) => (idx === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
      shape.closePath();
      if (holeR > 0) {
        const hole = new THREE.Path();
        hole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
        shape.holes.push(hole);
      }
    }
    const geo = extrudeXZ(shape, h, n(ctx.params.bevel, 0.03), 6);
    applyPlanarUV(geo, outer * 2.1);
    const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
    mesh.castShadow = mesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  },

  'primitive/repeater': (ctx) => {
    const count = Math.max(1, Math.min(80, Math.floor(n(ctx.params.count, 6))));
    const bw = n(ctx.params.width, 0.7), bh = n(ctx.params.height, 0.7), bd = n(ctx.params.depth, 2);
    const spacing = n(ctx.params.spacing, 1.5);
    const axis = String(ctx.params.layout ?? 'line');
    const group = new THREE.Group();
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(
        ctx.trackGeometry(new THREE.BoxGeometry(bw, bh, bd)),
        ctx.material(),
      );
      if (axis === 'ring') {
        const a = (i / count) * Math.PI * 2;
        const r = n(ctx.params.radius, 4);
        m.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        m.rotation.y = -a;
      } else {
        m.position.x = (i - (count - 1) / 2) * spacing;
      }
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    return group;
  },
};

function ringExtrude(shape: THREE.Shape, h: number, seg: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1, curveSegments: seg });
  geo.rotateX(Math.PI / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  geo.translate(0, -(bb.min.y + bb.max.y) / 2, 0);
  return geo;
}

function finishPrimary(ctx: Parameters<BuilderFn>[0], _b: unknown, w: number, d: number): THREE.Group {
  // Rounded box with planar UVs and optional accent corner trim.
  const shape = new THREE.Shape();
  const r = Math.min(n(ctx.params.radius, 0.16), w * 0.48, d * 0.48);
  const h = n(ctx.params.height, 1);
  const hw = w / 2, hd = d / 2;
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  const geo = ringExtrude(shape, h, 20);
  applyPlanarUV(geo, Math.max(w, d));
  const mesh = new THREE.Mesh(ctx.trackGeometry(geo), ctx.material());
  mesh.castShadow = mesh.receiveShadow = true;
  const g = new THREE.Group();
  g.add(mesh);
  void roundedRingGeometry;
  return g;
}
