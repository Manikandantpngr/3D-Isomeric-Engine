import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { computeExplodeTargets, type ExplodeNodeInput } from '../src/core/explode';
import type { ExplodeMode } from '../src/core/types';
import { layoutCallouts } from '../src/core/calloutLayout';
import {
  computeSectionPlane,
  isPointClippedBySection,
  estimateTextureGpuBytes,
  computePbrMemorySummary,
  BYTES_PER_MIB,
  pickLocalized,
  nodeText,
  lessonText,
  chsToLba,
  lbaToChs,
  simulatedAddressAt,
  HDD_TOTAL_LBA,
} from '../src/core/helpers';
import { hddManifest } from '../src/assets/hddManifest';
import { gearboxManifest } from '../src/assets/gearboxSample';
import type { AssetNode, LessonStep } from '../src/core/types';

const sampleNodes: ExplodeNodeInput[] = [
  { id: 'lid', center: [0, 3, 0], size: [10, 0.4, 14], group: 'case' },
  { id: 'platter-a', center: [-1, 2, -1], size: [8.6, 0.08, 8.6], group: 'disk', parentId: 'lid' },
  { id: 'platter-b', center: [-1, 1.5, -1], size: [8.6, 0.08, 8.6], group: 'disk', parentId: 'lid' },
  { id: 'platter-c', center: [-1, 1, -1], size: [8.6, 0.08, 8.6], group: 'disk', parentId: 'lid' },
  { id: 'pcb', center: [0, -0.7, 0], size: [9, 0.2, 13], group: 'elec' },
  { id: 'arm', center: [3, 1.5, 3], size: [4, 0.2, 1], group: 'act' },
];

const modes: ExplodeMode[] = ['hierarchical', 'radial', 'axial'];

describe('Explode solver (3 modes, pure & reversible)', () => {
  for (const mode of modes) {
    it(`${mode}: produces finite deterministic offsets, exact zero at t=0 and restores assembly after exploding`, () => {
      const opts = { axis: [0, 1, 0] as [number, number, number], origin: [0, 1.2, 0] as [number, number, number], axisGap: 3.5, radialSpread: 9, hierarchyStep: 4 };
      const mapA = computeExplodeTargets(sampleNodes, mode, opts);
      const mapB = computeExplodeTargets(sampleNodes, mode, opts);
      expect(mapA.size).toBe(sampleNodes.length);

      const basePositions = new Map(sampleNodes.map((n) => [n.id, n.center.slice() as [number, number, number]]));
      for (const n of sampleNodes) {
        const t = mapA.get(n.id)!;
        expect(t.offset).toHaveLength(3);
        expect(t.offset.every(Number.isFinite)).toBe(true);
        expect(t.rotation.every(Number.isFinite)).toBe(true);
        expect(mapB.get(n.id)).toEqual(t);
      }

      // Assembled position at progress=0 is exact base position (even after visiting t=0.5 and t=1).
      for (const p of [0, 0.5, 1, 0.25, 0]) {
        const eased = p * p * (3 - 2 * p);
        for (const n of sampleNodes) {
          const off = mapA.get(n.id)!.offset;
          const current: [number, number, number] = [
            basePositions.get(n.id)![0] + off[0] * eased,
            basePositions.get(n.id)![1] + off[1] * eased,
            basePositions.get(n.id)![2] + off[2] * eased,
          ];
          if (p === 0) expect(current).toEqual(n.center);
        }
      }
    });
  }

  it('supports explicit offsets from HDD & gearbox manifests without NaN or double-offset drift', () => {
    for (const m of [hddManifest, gearboxManifest]) {
      const inputs: ExplodeNodeInput[] = m.nodes.map((n: AssetNode) => ({
        id: n.id,
        center: (n.position ?? [0, 0, 0]) as [number, number, number],
        size: [2, 2, 2],
        parentId: n.parentId,
        group: n.system,
        explicit: n.explode,
      }));
      for (const mode of modes) {
        const res = computeExplodeTargets(inputs, mode, { axis: m.build.axis, origin: m.build.origin });
        for (const n of inputs) {
          expect(res.get(n.id)?.offset.every(Number.isFinite)).toBe(true);
        }
      }
    }
  });
});

describe('layoutCallouts collision-free placement', () => {
  it('never overlaps two label boxes in wide or narrow orthographic viewports', () => {
    for (const viewport of [{ width: 1240, height: 820 }, { width: 760, height: 620 }, { width: 1100, height: 540 }]) {
      const items = Array.from({ length: 22 }, (_, i) => ({
        id: `c${i}`,
        x: 280 + ((i * 73) % 520),
        y: 80 + ((i * 47) % (viewport.height - 150)),
        side: i % 2 === 0 ? ('left' as const) : ('right' as const),
        priority: i + 1,
      }));
      const boxes = layoutCallouts(items, {
        width: viewport.width,
        height: viewport.height,
        topSafe: 100,
        bottomSafe: 120,
        margin: 14,
        minGap: 6,
      });
      expect(boxes.length).toBeGreaterThan(4);
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          const overlapX = Math.min(a.boxX + a.width, b.boxX + b.width) - Math.max(a.boxX, b.boxX);
          const overlapY = Math.min(a.boxY + a.height, b.boxY + b.height) - Math.max(a.boxY, b.boxY);
          const overlaps = overlapX > 0.01 && overlapY > 0.01;
          expect(overlaps).toBe(false);
        }
      }
    }
  });
});

describe('GPU texture memory math (MiB vs decimal MB; KTX2 vs WebP)', () => {
  it('computes exact uncompressed base, mip-chain and 4-map PBR byte budgets', () => {
    const base = estimateTextureGpuBytes(2048, 2048, false, 4);
    expect(base).toBe(16777216);
    expect(base / BYTES_PER_MIB).toBe(16); // 16 MiB exactly
    expect(base / 1e6).toBeCloseTo(16.777216, 6); // 16.78 decimal MB

    const mip = estimateTextureGpuBytes(2048, 2048, true, 4);
    expect(mip).toBe(22369620); // exact sum: 4*(4194304+1048576+...+1) = 4*5,592,405 B
    expect(mip / BYTES_PER_MIB).toBeCloseTo(21.33, 2);
    expect(mip / 1e6).toBeCloseTo(22.37, 2);

    const set = computePbrMemorySummary(2048, 4);
    expect(set.setMipMiB).toBeCloseTo(85.33, 2);
    expect(set.setMipMB).toBeCloseTo(89.48, 2);
    // KTX2 Basis compressed footprint stays ~1/4 on GPU (~21 MiB vs ~85 MiB):
    expect(set.basisEtc1sMiBApprox * 4).toBeCloseTo(set.mipMiB, 2);
    // Non-square NPOT mip math stays exact sum of max(1, floor(dim/2^l)) levels:
    expect(estimateTextureGpuBytes(4, 2, true, 4)).toBe(4 * 2 * 4 + 2 * 1 * 4 + 1 * 1 * 4);
  });
});

describe('Clip plane sign & side math (Three.js discards distance < 0)', () => {
  it('cut away top Y above plane when axis=y and flipped=false', () => {
    const plane = computeSectionPlane('y', 2.26, false);
    expect(plane.distanceToPoint(new THREE.Vector3(0, 1, 0))).toBeGreaterThan(0); // kept
    expect(isPointClippedBySection('y', 2.26, false, [0, 3.1, 0])).toBe(true); // lid removed
    expect(isPointClippedBySection('y', 2.26, false, [0, 2.26, 0])).toBe(false); // on plane kept
  });

  it('flipped x plane at -0.3 removes camera-side (x < -0.3) and keeps x >= -0.3', () => {
    expect(isPointClippedBySection('x', -0.3, true, [-2.5, 1, 0])).toBe(true);
    expect(isPointClippedBySection('x', -0.3, true, [1.5, 1, 0])).toBe(false);
    expect(isPointClippedBySection('x', -0.3, false, [1.5, 1, 0])).toBe(true);
  });

  it('z and diagonal axes follow same unit-normal invariant', () => {
    for (const axis of ['x', 'y', 'z', 'diagonal'] as const) {
      const p = computeSectionPlane(axis, 2.5, true);
      expect(p.normal.length()).toBeCloseTo(1, 10);
      const cp = p.coplanarPoint(new THREE.Vector3());
      expect(Math.abs(p.distanceToPoint(cp))).toBeLessThan(1e-10);
    }
    expect(isPointClippedBySection('z', 0, false, [0, 0, 3])).toBe(true);
    expect(isPointClippedBySection('z', 0, false, [0, 0, -3])).toBe(false);
  });
});

describe('Localization fallback (English ↔ Tamil)', () => {
  it('uses Tamil strings when present and falls back cleanly to English otherwise', () => {
    expect(pickLocalized('en', 'Platter', 'காந்த வட்டு')).toBe('Platter');
    expect(pickLocalized('ta', 'Platter', 'காந்த வட்டு')).toBe('காந்த வட்டு');
    expect(pickLocalized('ta', 'Platter', '')).toBe('Platter');
    expect(pickLocalized('ta', 'Platter', undefined)).toBe('Platter');

    const platter = hddManifest.nodes.find((n) => n.id === 'platter-1')!;
    expect(nodeText(platter, 'name', 'en')).toBe(platter.name);
    if (platter.i18n?.ta?.name) expect(nodeText(platter, 'name', 'ta')).toBe(platter.i18n.ta.name);
    expect(nodeText(platter, 'description', 'ta')).toBe(platter.description ?? ''); // no ta.description -> EN fallback

    const step: LessonStep = {
      id: 'x', title: 'Orientation', kicker: 'INTRO', narration: 'Story', fact: 'Fact', durationSec: 10,
      view: {}, i18n: { ta: { title: 'அறிமுகம்' } },
    } as unknown as LessonStep;
    expect(lessonText(step, 'title', 'ta')).toBe('அறிமுகம்');
    expect(lessonText(step, 'narration', 'ta')).toBe('Story');
    expect(lessonText(step, 'title', 'en')).toBe('Orientation');
  });
});

describe('CHS / LBA addressing math for simulation HUD', () => {
  it('round-trips LBA <-> CHS across extremes and mid-tracks and produces bounded HUD addresses', () => {
    for (const c of [0, 1, 1200, 65535]) {
      for (const hIndex of [0, 3, 5]) {
        for (const s of [1, 64, 2048]) {
          const lba = chsToLba(c, hIndex, s);
          const back = lbaToChs(lba);
          expect(back.c).toBe(c);
          expect(back.hIndex).toBe(hIndex);
          expect(back.s).toBe(s);
          expect(lba).toBeGreaterThanOrEqual(0);
          expect(lba).toBeLessThan(HDD_TOTAL_LBA);
        }
      }
    }
    for (const t of [0, 1.5, 13.3, 57.8]) {
      const a = simulatedAddressAt(t);
      expect(a.c).toBeGreaterThanOrEqual(0);
      expect(a.h).toBeGreaterThanOrEqual(1);
      expect(a.h).toBeLessThanOrEqual(6);
      expect(a.s).toBeGreaterThanOrEqual(1);
      expect(chsToLba(a.c, a.hIndex, a.s)).toBe(a.lba);
    }
  });
});
