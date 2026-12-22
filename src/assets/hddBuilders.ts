import * as THREE from 'three';
import { MeshBatch, annularSectorGeometry, applyPlanarUV, extrudeXZ, ringGeometry, roundedRectPath, roundedRectShape, roundedRingGeometry } from './geometryUtils';
import type { BuilderContext } from './geometryUtils';
import { ARM_ROWS, BASE_ACTUATOR_ANGLE, HDD, PARK_SEEK_OFFSET, SCREW_POINTS } from './hddConfig';

export type BuilderFn = (ctx: BuilderContext) => THREE.Group;

const seg = (a: number, b: number, t: number) => a + (b - a) * t;

function taperedPlate(
  batch: MeshBatch,
  mat: string,
  points: [number, number][],
  h: number,
  y: number,
): void {
  const shape = new THREE.Shape();
  points.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, z) : shape.lineTo(x, z)));
  shape.closePath();
  const g = extrudeXZ(shape, h, Math.min(0.012, h * 0.2), 8);
  batch.add(mat, g, { pos: [0, y, 0] });
  g.dispose();
}

function slopedBeam(
  batch: MeshBatch,
  mat: string,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  widthZ: number,
  thicknessY: number,
): void {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy, z1 - z0);
  const angleZ = Math.atan2(dy, dx);
  batch.box(mat, len, thicknessY, widthZ, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [0, 0, angleZ]);
}

function addSocketScrew(batch: MeshBatch, x: number, y: number, z: number, scale = 1): void {
  batch.cylinder('screwSteel', 0.17 * scale, 0.18 * scale, 0.1 * scale, [x, y, z], [0, 0, 0], 24);
  batch.cylinder('darkSteel', 0.072 * scale, 0.072 * scale, 0.025 * scale, [x, y + 0.052 * scale, z], [0, Math.PI / 6, 0], 6);
}

export const hddBuilders: Record<string, BuilderFn> = {
  'hdd/topCover': (ctx) => {
    const b = new MeshBatch(ctx);
    // Bent stainless skirt (entirely above default 2.26 Y section plane so cover lifts off cleanly).
    b.add('coverEdge', roundedRingGeometry(10.12, 14.66, 9.28, 13.82, 0.36, 0.64, 0.42, 0.015), {
      pos: [0, -0.06, 0],
    });
    const plate = extrudeXZ(roundedRectShape(10.1, 14.64, 0.62), 0.14, 0.028, 28);
    applyPlanarUV(plate, 12);
    b.add('coverMetal', plate, { pos: [0, 0.19, 0] });
    plate.dispose();

    // Shallow stamped reinforcing frame around the platter cavity (no printed text).
    b.add('coverEdge', roundedRingGeometry(7.6, 11.3, 7.12, 10.82, 0.045, 0.9, 0.75, 0.012), {
      pos: [-0.3, 0.285, -1.35],
    });
    b.roundedBox('coverInner', 7.05, 0.04, 10.75, 0.72, 0.012, [-0.3, 0.275, -1.35]);

    // Circular draw around the spindle boss and long pressed stiffening beads.
    b.ring('coverBright', 2.72, 2.5, 0.05, [HDD.platterX, 0.31, HDD.platterZ], 96, 0.012);
    b.cylinder('coverInner', 2.48, 2.48, 0.03, [HDD.platterX, 0.295, HDD.platterZ], [0, 0, 0], 96);
    b.roundedBox('coverBright', 0.34, 0.06, 8.2, 0.16, 0.015, [4.36, 0.29, -0.4]);
    b.roundedBox('coverBright', 0.28, 0.055, 6.4, 0.13, 0.012, [-4.56, 0.285, -0.6]);

    // Geometric pull tab and corner emboss pads.
    b.cylinder('tabFoil', 0.48, 0.48, 0.025, [1.4, 0.285, 6.05], [0, 0, 0], 40);
    for (const [x, z] of [[-4.2, -6.2], [4.2, -6.2], [-4.2, 6.2], [4.2, 6.2]]) {
      b.cylinder('coverBright', 0.28, 0.28, 0.05, [x, 0.29, z], [0, 0, 0], 24);
    }
    return b.finish();
  },

  'hdd/baseCasting': (ctx) => {
    const b = new MeshBatch(ctx);
    const floor = extrudeXZ(roundedRectShape(HDD.outerW, HDD.outerL, 0.65), 0.36, 0.025, 32);
    b.add('castAluminum', floor, { pos: [0, 0.18, 0] });
    floor.dispose();

    b.roundedBox('machinedFloor', HDD.innerW - 0.05, 0.035, HDD.innerL - 0.05, 0.42, 0.008, [0, 0.375, 0]);
    b.add('castAluminum', roundedRingGeometry(HDD.outerW, HDD.outerL, HDD.innerW, HDD.innerL, 2.18, 0.65, 0.42, 0.015), {
      pos: [0, 1.43, 0], // y = 0.34 .. 2.52
    });
    b.add('machinedLip', roundedRingGeometry(10.48, 15.02, 10.05, 14.59, 0.14, 0.74, 0.58, 0.012), {
      pos: [0, 0.14, 0],
    });

    // Machined perimeter screw bosses with dark thread bores.
    for (const [x, z] of SCREW_POINTS) {
      b.ring('machinedBoss', 0.29, 0.11, 2.02, [x, 1.38, z], 28, 0.008);
      b.cylinder('darkSteel', 0.105, 0.105, 0.03, [x, 2.39, z], [0, 0, 0], 16);
    }

    // Cast ribs and machined pockets outside the platter circle.
    b.roundedBox('machinedBoss', 0.22, 0.28, 4.2, 0.08, 0.02, [-4.38, 0.51, 3.1]);
    b.roundedBox('machinedBoss', 0.22, 0.28, 4.2, 0.08, 0.02, [4.38, 0.51, -3.4]);
    b.ring('castAluminum', 1.72, 1.4, 0.14, [HDD.platterX, 0.45, HDD.platterZ], 72, 0.012);

    // Exterior underside stiffening ribs (visible when PCB separates below).
    for (let z = -5.6; z <= 5.6; z += 1.6) {
      b.roundedBox('castAluminum', 8.6, 0.1, 0.16, 0.04, 0.015, [0, -0.05, z]);
    }
    return b.finish();
  },

  'hdd/sealGasket': (ctx) => {
    const b = new MeshBatch(ctx);
    b.add('gasketRubber', roundedRingGeometry(9.98, 14.52, 9.5, 14.04, 0.055, 0.56, 0.38, 0.006), {
      pos: [0, 0, 0],
    });
    return b.finish();
  },

  'hdd/perimeterScrews': (ctx) => {
    const b = new MeshBatch(ctx);
    for (const [x, z] of SCREW_POINTS) {
      batchScrewWithStem(b, x, 0.02, z);
    }
    return b.finish();
  },

  'hdd/filters': (ctx) => {
    const b = new MeshBatch(ctx);
    // Recirculation charcoal filter cartridge in back-left channel.
    b.roundedBox('filterFrame', 2.6, 0.66, 0.78, 0.1, 0.02, [-2.75, 0.74, -6.25]);
    for (let i = 0; i < 13; i++) {
      const x = -3.85 + i * 0.18;
      b.box('filterMedia', 0.055, 0.48, 0.64, [x, 0.75, -6.25], [0, 0, i % 2 ? 0.16 : -0.16]);
    }
    // Circular breather membrane assembly on lower-left casting floor.
    b.ring('filterFrame', 0.64, 0.43, 0.12, [-4.12, 0.46, 4.92], 48, 0.008);
    b.ring('breatherMedia', 0.44, 0.09, 0.07, [-4.12, 0.49, 4.92], 48, 0.005);
    b.ring('coverBright', 0.16, 0.06, 0.06, [-4.12, 0.52, 4.92], 32, 0.005);
    return b.finish();
  },

  'hdd/platter': (ctx) => {
    const b = new MeshBatch(ctx);
    const r = Number(ctx.params.radius ?? HDD.platterRadius);
    const ri = Number(ctx.params.holeRadius ?? HDD.platterHole);
    const th = Number(ctx.params.thickness ?? HDD.platterThickness);
    const cacheKey = `hdd:platter:${r}:${ri}:${th}`;
    const geo = ctx.geometry(cacheKey, () => {
      const shape = new THREE.Shape();
      shape.absarc(0, 0, r, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, ri, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      const g = extrudeXZ(shape, th, 0.016, 112);
      applyPlanarUV(g, r * 2.08, 0, 0);
      return g;
    });
    b.add('platterMirror', geo);

    // Machined bevel collar and razor-thin chrome outer rim catch the studio lights.
    b.ring('platterRim', r - 0.008, r - 0.035, th * 0.92, [0, 0, 0], 112, 0.006);
    b.ring('hubCollar', ri + 0.19, ri + 0.004, th + 0.025, [0, 0, 0], 72, 0.008);
    return b.finish();
  },

  'hdd/spindleHub': (ctx) => {
    const b = new MeshBatch(ctx);
    b.ring('chrome', 1.09, 0.66, 1.64, [0, 0, 0], 72, 0.014);
    b.ring('machinedAluminum', 1.44, 0.72, 0.17, [0, -0.75, 0], 72, 0.015);
    b.ring('hubDark', 1.33, 1.12, 0.07, [0, -0.66, 0], 72, 0.005);
    // Rotor return-magnet ring inside the hub shell.
    b.ring('magnetDark', 0.92, 0.78, 0.72, [0, -0.3, 0], 64, 0.01);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      b.roundedBox('machinedAluminum', 0.12, 0.15, 0.12, 0.03, 0.01, [Math.cos(a) * 1.37, -0.75, Math.sin(a) * 1.37], [0, -a, 0]);
    }
    return b.finish();
  },

  'hdd/clampRing': (ctx) => {
    const b = new MeshBatch(ctx);
    b.ring('machinedAluminum', 1.5, 0.64, 0.11, [0, 0, 0], 72, 0.016);
    b.torus('chrome', 1.42, 0.025, [0, 0.05, 0], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.2;
      addSocketScrew(b, Math.cos(a) * 1.06, 0.075, Math.sin(a) * 1.06, 0.76);
    }
    // Single brass balance pin makes spindle rotation legible without printed markings.
    b.cylinder('copperCoil', 0.065, 0.065, 0.06, [0.84, 0.08, 0.28], [0, 0, 0], 16);
    return b.finish();
  },

  'hdd/motorStator': (ctx) => {
    const b = new MeshBatch(ctx);
    b.ring('darkSteel', 1.68, 0.78, 0.13, [0, 0, 0], 72, 0.012);
    b.ring('statorCore', 0.88, 0.62, 0.46, [0, 0.24, 0], 64, 0.01);

    // 12 radial stator teeth and stacked wound copper coils (flat brushless motor topology).
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x = Math.cos(a) * 1.24;
      const z = Math.sin(a) * 1.24;
      b.box('statorCore', 0.52, 0.08, 0.26, [Math.cos(a) * 1.0, 0.08, Math.sin(a) * 1.0], [0, -a, 0]);
      b.cylinder('statorCore', 0.14, 0.14, 0.2, [x, 0.16, z], [0, 0, 0], 20);
      b.torus('copperCoil', 0.235, 0.072, [x, 0.13, z], [Math.PI / 2, 0, 0], [1.06, 1, 1], 24);
      b.torus('copperBright', 0.235, 0.052, [x, 0.205, z], [Math.PI / 2, 0, 0], [1.04, 1, 1], 24);
    }
    b.ring('copperTrace', 1.62, 1.55, 0.035, [0, 0.09, 0], 72, 0.004);
    return b.finish();
  },

  'hdd/pivotBearing': (ctx) => {
    const b = new MeshBatch(ctx);
    b.cylinder('chrome', 0.49, 0.5, 2.18, [0, 1.45, 0], [0, 0, 0], 48);
    b.ring('machinedAluminum', 1.14, 0.5, 0.16, [0, 0.46, 0], 64, 0.012);
    b.ring('bearingRace', 0.98, 0.5, 0.18, [0, 0.59, 0], 64, 0.012);
    b.ring('bearingRace', 0.96, 0.5, 0.15, [0, 2.33, 0], 64, 0.01);
    b.cylinder('darkSteel', 0.44, 0.44, 0.08, [0, 2.43, 0], [0, 0, 0], 6);
    b.cylinder('screwSteel', 0.58, 0.58, 0.05, [0, 2.38, 0], [0, 0, 0], 48);
    return b.finish();
  },

  'hdd/actuatorArms': (ctx) => {
    const b = new MeshBatch(ctx);
    // Pivot hub sleeve shared by all four head-stack arms (local coordinates, origin on pivot axis).
    b.ring('armAluminum', 0.94, 0.62, 1.7, [0, 1.46, 0], 64, 0.018);
    b.torus('machinedAluminum', 0.91, 0.045, [0, 2.3, 0], [Math.PI / 2, 0, 0]);
    b.ring('hubDark', 0.66, 0.61, 0.1, [0, 2.28, 0], 48, 0.006);

    ARM_ROWS.forEach((row, armIdx) => {
      const w0 = 0.5 - armIdx * 0.015;
      taperedPlate(
        b,
        'armAluminum',
        [
          [0.56, -w0], [1.72, -0.29], [2.48, -0.16], [2.56, 0], [2.48, 0.16], [1.72, 0.29], [0.56, w0],
        ],
        0.078,
        row.beamY,
      );
      // Raised stiffening rib and machined weight-reduction pocket insert.
      taperedPlate(
        b,
        'machinedAluminum',
        [[0.82, -0.2], [2.18, -0.1], [2.18, 0.1], [0.82, 0.2]],
        0.035,
        row.beamY + 0.055,
      );

      for (const tipY of row.tips) {
        const sign = tipY >= row.beamY ? 1 : -1;
        // Stainless load beam gently stepping to flying height above/below platter.
        slopedBeam(b, 'springSteel', 2.26, row.beamY, 0, 3.28, seg(row.beamY, tipY, 0.76), 0, 0.24, 0.022);
        slopedBeam(b, 'springSteel', 3.18, seg(row.beamY, tipY, 0.74), 0, 3.44, tipY - sign * 0.022, 0, 0.13, 0.016);
        // Polyimide flexure tail with copper signal traces along the arm.
        slopedBeam(b, 'flexAmber', 0.98, row.beamY + 0.072, 0.2, 2.55, row.beamY + 0.072, 0.12, 0.085, 0.018);
        slopedBeam(b, 'copperTrace', 1.05, row.beamY + 0.086, 0.22, 2.56, row.beamY + 0.086, 0.13, 0.022, 0.01);
        slopedBeam(b, 'copperTrace', 1.05, row.beamY + 0.086, 0.18, 2.56, row.beamY + 0.086, 0.09, 0.022, 0.01);

        // Ceramic nanometre-flying head slider (0.2 x 1.2 x 1.6 mm in model scale, slightly emphasized).
        b.roundedBox('headCeramic', 0.19, 0.046, 0.25, 0.025, 0.006, [3.46, tipY, 0]);
        b.box('transducerGold', 0.055, 0.012, 0.16, [3.49, tipY - sign * 0.026, 0]);
      }
    });

    // Preamplifier board mounted at pivot side of head stack.
    b.roundedBox('preampBoard', 0.82, 0.09, 0.48, 0.06, 0.012, [0.98, 1.47, -0.86], [0, 0.45, 0]);
    b.roundedBox('siliconChip', 0.42, 0.06, 0.28, 0.04, 0.008, [0.98, 1.54, -0.86], [0, 0.45, 0]);
    return b.finish();
  },

  'hdd/voiceCoil': (ctx) => {
    const b = new MeshBatch(ctx);
    // Flat trapezoidal pancake coil in local -X side of pivot (between magnet gap planes).
    const outer = roundedRectShape(1.4, 1.06, 0.26, -1.48, 0);
    outer.holes.push(roundedRectPath(new THREE.Path(), 0.78, 0.48, 0.16, -1.48, 0));
    const coilGeo = extrudeXZ(outer, 0.105, 0.012, 28);

    // Winding layers for visible copper bundle detail.
    b.add('copperCoil', coilGeo, { pos: [0, 1.39, 0] });
    const innerLayer = roundedRectShape(1.3, 0.96, 0.23, -1.48, 0);
    innerLayer.holes.push(roundedRectPath(new THREE.Path(), 0.86, 0.56, 0.18, -1.48, 0));
    const g2 = extrudeXZ(innerLayer, 0.035, 0.006, 24);
    b.add('copperBright', g2, { pos: [0, 1.456, 0] });
    b.add('copperBright', g2, { pos: [0, 1.324, 0] });
    g2.dispose();
    coilGeo.dispose();

    // Coil bobbin bridge back to rotating hub.
    b.roundedBox('hubDark', 0.55, 0.12, 0.52, 0.06, 0.015, [-0.72, 1.39, 0]);
    b.roundedBox('armAluminum', 0.42, 0.08, 0.4, 0.05, 0.01, [-0.88, 1.39, 0]);
    return b.finish();
  },

  'hdd/magnetYoke': (ctx) => {
    const b = new MeshBatch(ctx);
    // Lower steel return plate fixed to base, arc centered on pivot axis along local -X.
    b.add('yokeSteel', annularSectorGeometry(2.14, 0.98, Math.PI - 0.38, Math.PI + 0.38, 0.2, 56), {
      pos: [0, 0.98, 0],
    });
    // Lower neodymium magnet with polished nickel plating and dark flux separator.
    b.add('magnetMetal', annularSectorGeometry(1.98, 1.06, Math.PI - 0.32, Math.PI + 0.32, 0.105, 56), {
      pos: [0, 1.145, 0],
    });
    // Mounting feet to casting floor.
    for (const a of [Math.PI - 0.42, Math.PI + 0.42]) {
      const x = Math.cos(a) * 1.95;
      const z = Math.sin(a) * 1.95;
      b.box('yokeSteel', 0.3, 0.62, 0.3, [x, 0.62, z]);
    }
    return b.finish();
  },

  'hdd/upperMagnet': (ctx) => {
    const b = new MeshBatch(ctx);
    // Upper magnet & return yoke sit ABOVE the voice coil plane (y = 1.39).
    b.add('yokeSteel', annularSectorGeometry(2.2, 1.02, Math.PI - 0.37, Math.PI + 0.37, 0.19, 56), {
      pos: [0, 1.92, 0],
    });
    b.add('magnetMetal', annularSectorGeometry(2.0, 1.1, Math.PI - 0.31, Math.PI + 0.31, 0.095, 56), {
      pos: [0, 1.78, 0],
    });
    // Dark magnetic-pole coating strip on inner edge.
    b.add('magnetDark', annularSectorGeometry(2.01, 1.92, Math.PI - 0.3, Math.PI + 0.3, 0.04, 48), {
      pos: [0, 1.725, 0],
    });
    // Non-magnetic standoff tabs outside coil swing envelope.
    for (const [lx, lz] of [[-2.2, -1.15], [-1.2, -1.18]]) {
      b.roundedBox('yokeSteel', 0.24, 1.35, 0.24, 0.04, 0.01, [lx, 1.08, lz]);
    }
    return b.finish();
  },

  'hdd/parkingRamp': (ctx) => {
    const b = new MeshBatch(ctx);
    // Compute exact parked slider XZ in world space from seek kinematics, then place shelves directly underneath.
    const thetaPark = BASE_ACTUATOR_ANGLE + PARK_SEEK_OFFSET;
    const sliderWx = HDD.pivotX + 3.46 * Math.cos(thetaPark);
    const sliderWz = HDD.pivotZ - 3.46 * Math.sin(thetaPark);
    const lx = sliderWx - HDD.parkX;
    const lz = sliderWz - HDD.parkZ;
    const allTips = ARM_ROWS.flatMap((r) => [...r.tips]).sort((a, c) => a - c);

    // Base mounting foot on casting floor and vertical outboard spine (world x ~4.27, clear of inner wall 4.62).
    b.roundedBox('rampBase', 0.96, 0.24, 1.72, 0.1, 0.03, [0.2, 0.5, 0]);
    b.roundedBox('polymerCream', 0.3, 1.58, 0.56, 0.07, 0.02, [lx + 0.34, 1.3, lz]);

    for (const tipY of allTips) {
      // Shelf top sits 0.004 units below ceramic bottom (tipY - 0.023), no intersection with slider or platter.
      const shelfCenterY = tipY - 0.023 - 0.004 - 0.016;
      b.roundedBox('polymerCream', 0.56, 0.032, 0.56, 0.012, 0.004, [lx - 0.04, shelfCenterY, lz]);
      b.box('polymerHighlight', 0.42, 0.006, 0.46, [lx - 0.08, shelfCenterY + 0.017, lz]);
    }
    return b.finish();
  },

  'hdd/flexCable': (ctx) => {
    const b = new MeshBatch(ctx);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.3, -0.56, 5.8),
      new THREE.Vector3(1.4, -0.3, 5.25),
      new THREE.Vector3(1.85, 0.42, 4.75),
      new THREE.Vector3(2.15, 0.92, 4.35),
      new THREE.Vector3(2.52, 1.3, 3.95),
      new THREE.Vector3(2.62, 1.39, 3.35),
    ], false, 'centripetal');

    const steps = 30;
    const pts = curve.getPoints(steps);
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], c = pts[i + 1];
      const mid = a.clone().add(c).multiplyScalar(0.5);
      const dir = c.clone().sub(a);
      const len = dir.length() + 0.04;
      dir.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      const side = new THREE.Vector3().crossVectors(up, dir).normalize();
      const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
      const rib = new THREE.BoxGeometry(0.5, 0.032, len);
      b.add('flexAmber', rib, { matrix: m });
      rib.dispose();

      for (const offset of [-0.17, -0.06, 0.06, 0.17]) {
        const trace = new THREE.BoxGeometry(0.018, 0.01, len * 1.01);
        const tm = new THREE.Matrix4().compose(mid.clone().addScaledVector(side, offset).add(new THREE.Vector3(0, 0.021, 0)), q, new THREE.Vector3(1, 1, 1));
        b.add('copperTrace', trace, { matrix: tm });
        trace.dispose();
      }
    }
    // Stiffener plates at ends of ribbon.
    b.roundedBox('flexStiffener', 0.68, 0.05, 0.56, 0.05, 0.01, [1.3, -0.53, 5.82]);
    return b.finish();
  },

  'hdd/logicPcb': (ctx) => {
    const b = new MeshBatch(ctx);
    const holeX = HDD.platterX; // group origin is [0,-0.68,0], so local x = world x
    const holeZ = HDD.platterZ;
    const boardW = 9.36, boardL = 12.9, boardOffsetZ = 0.45;

    const boardShape = roundedRectShape(boardW, boardL, 0.5, 0, boardOffsetZ);
    const hole = new THREE.Path();
    hole.absarc(holeX, holeZ, 1.24, 0, Math.PI * 2, true);
    boardShape.holes.push(hole);

    const boardGeo = extrudeXZ(boardShape, 0.11, 0.018, 48);
    applyPlanarUV(boardGeo, 12.4, 0, boardOffsetZ);
    b.add('pcbGreen', boardGeo, { pos: [0, 0, 0] });
    boardGeo.dispose();

    // Mounting holes and gold edge bushings.
    for (const [x, z] of [[-4.1, -4.95], [4.1, -4.95], [-4.1, 5.7], [4.1, 5.7]]) {
      b.ring('goldPin', 0.26, 0.12, 0.03, [x, 0.072, z], 28, 0.004);
    }

    const exclusions: { x: number; z: number; hw: number; hd: number }[] = [];
    const chipPackage = (x: number, z: number, w: number, d: number, h = 0.18, lid = false) => {
      exclusions.push({ x, z, hw: w / 2 + 0.28, hd: d / 2 + 0.28 });
      b.roundedBox('siliconChip', w, h, d, 0.09, 0.016, [x, 0.055 + h / 2, z]);
      if (lid) {
        b.roundedBox('chipLid', w * 0.62, 0.035, d * 0.62, 0.06, 0.006, [x, 0.07 + h, z]);
      }
      // Four sides of soldered gull-wing leads.
      const nx = Math.max(4, Math.floor(w / 0.16));
      const nz = Math.max(4, Math.floor(d / 0.16));
      for (let i = 0; i < nx; i++) {
        const px = x - w / 2 + 0.12 + (i / (nx - 1)) * (w - 0.24);
        b.box('solderMetal', 0.065, 0.035, 0.14, [px, 0.075, z - d / 2 - 0.055]);
        b.box('solderMetal', 0.065, 0.035, 0.14, [px, 0.075, z + d / 2 + 0.055]);
      }
      for (let i = 0; i < nz; i++) {
        const pz = z - d / 2 + 0.12 + (i / (nz - 1)) * (d - 0.24);
        b.box('solderMetal', 0.14, 0.035, 0.065, [x - w / 2 - 0.055, 0.075, pz]);
        b.box('solderMetal', 0.14, 0.035, 0.065, [x + w / 2 + 0.055, 0.075, pz]);
      }
    };

    // Main HDD controller SoC + heat spreader, DRAM cache, motor driver and NAND flash.
    chipPackage(1.25, 1.15, 2.15, 2.15, 0.22, true);
    chipPackage(-2.45, 2.35, 2.65, 1.25, 0.16, false);
    chipPackage(-2.45, 4.15, 2.65, 1.25, 0.16, false);
    chipPackage(2.35, -2.65, 1.55, 1.55, 0.17, false);
    chipPackage(-0.95, -4.65, 1.8, 0.92, 0.15, false);

    // Crystal oscillator and real-time servo timing clock can.
    b.roundedBox('chrome', 0.92, 0.22, 0.56, 0.18, 0.04, [3.48, 0.18, -0.35]);
    b.roundedBox('solderMetal', 1.08, 0.04, 0.68, 0.1, 0.01, [3.48, 0.08, -0.35]);
    exclusions.push({ x: 3.48, z: -0.35, hw: 0.75, hd: 0.55 });

    // Deterministic field of SMD capacitors & resistors (batched into 3 draw calls total).
    let seed = 1717;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const isFree = (x: number, z: number) => {
      if (x < -4.3 || x > 4.3 || z < -5.45 || z > 5.95) return false;
      if (Math.hypot(x - holeX, z - holeZ) < 1.65) return false;
      if (z > 5.55 && x > -1.8 && x < 3.4) return false;
      return !exclusions.some((e) => Math.abs(x - e.x) < e.hw && Math.abs(z - e.z) < e.hd);
    };

    for (let gx = -4.05; gx <= 4.05; gx += 0.44) {
      for (let gz = -5.2; gz <= 5.4; gz += 0.52) {
        if (rnd() > 0.38 || !isFree(gx + (rnd() - 0.5) * 0.1, gz)) continue;
        const rotY = rnd() > 0.5 ? 0 : Math.PI / 2;
        b.box('smdCeramic', 0.22, 0.12, 0.13, [gx, 0.115, gz], [0, rotY, 0]);
        b.box('solderMetal', 0.055, 0.125, 0.135, [gx + Math.cos(rotY) * 0.1, 0.115, gz - Math.sin(rotY) * 0.1], [0, rotY, 0]);
        b.box('solderMetal', 0.055, 0.125, 0.135, [gx - Math.cos(rotY) * 0.1, 0.115, gz + Math.sin(rotY) * 0.1], [0, rotY, 0]);
      }
    }

    // Polymer solid capacitors with aluminum tops.
    for (const [x, z] of [[3.55, 2.95], [3.55, 3.65], [3.55, 4.35], [-0.6, 3.35], [-0.6, 4.15], [-3.45, -2.8], [-3.45, -3.55], [0.65, -3.2]]) {
      if (isFree(x, z)) {
        b.cylinder('capBody', 0.2, 0.2, 0.31, [x, 0.21, z], [0, 0, 0], 24);
        b.cylinder('chrome', 0.175, 0.175, 0.025, [x, 0.38, z], [0, 0, 0], 24);
      }
    }

    // SATA data (7-pin) + power (15-pin) connector assembly with L-shaped key gap and gold blades.
    const conX = 0.55, conZ = 6.38;
    b.roundedBox('sataHousing', 3.65, 0.42, 0.66, 0.07, 0.015, [conX, 0.27, conZ]);
    b.box('sataCavity', 3.38, 0.28, 0.08, [conX, 0.28, conZ + 0.31]);
    // Key divider block creates recognizable SATA L-notch gap.
    b.box('sataHousing', 0.26, 0.34, 0.16, [conX - 0.86, 0.28, conZ + 0.27]);
    for (let i = 0; i < 15; i++) {
      b.box('goldPin', 0.072, 0.19, 0.025, [conX - 1.55 + i * 0.047 * 1.55, 0.27, conZ + 0.355]);
    }
    for (let i = 0; i < 7; i++) {
      b.box('goldPin', 0.07, 0.19, 0.025, [conX - 0.54 + i * 0.105, 0.27, conZ + 0.355]);
    }

    // Motor solder pads around spindle clearance hole.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      b.roundedBox('goldPin', 0.24, 0.025, 0.13, 0.02, 0.004, [holeX + Math.cos(a) * 1.43, 0.072, holeZ + Math.sin(a) * 1.43], [0, -a, 0]);
    }

    // Flex-to-PCB ZIF connector block.
    b.roundedBox('sataHousing', 0.9, 0.26, 0.68, 0.05, 0.012, [1.3, 0.18, 5.52], [0, 0.35, 0]);
    return b.finish();
  },
};

function batchScrewWithStem(b: MeshBatch, x: number, y: number, z: number): void {
  b.cylinder('screwSteel', 0.1, 0.1, 0.62, [x, y - 0.28, z], [0, 0, 0], 16);
  b.cylinder('screwSteel', 0.205, 0.2, 0.11, [x, y + 0.06, z], [0, 0, 0], 28);
  b.cylinder('darkSteel', 0.082, 0.082, 0.025, [x, y + 0.12, z], [0, 0, 0], 6);
}

// Unused parameter guard kept pure.
void seg;
void ringGeometry;
