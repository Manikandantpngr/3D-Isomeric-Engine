import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  IsomerEngine,
  TRUE_ISOMETRIC_AZIMUTH_DEG,
  TRUE_ISOMETRIC_ELEVATION_DEG,
  TRUE_ISOMETRIC_ELEVATION_RAD,
} from '../src/core/IsomerEngine';
import { validateManifest } from '../src/core/schema';
import { ManifestImportError, manifestFromJson, planImportedManifest } from '../src/core/importAsset';
import { hddManifest } from '../src/assets/hddManifest';
import { gearboxManifest } from '../src/assets/gearboxSample';

describe('True Isometric orthographic math', () => {
  it('locks azimuth to 45° and elevation to atan(1/sqrt(2)) ≈ 35.2643897°', () => {
    expect(TRUE_ISOMETRIC_AZIMUTH_DEG).toBe(45);
    expect(TRUE_ISOMETRIC_ELEVATION_RAD).toBeCloseTo(Math.atan(1 / Math.sqrt(2)), 12);
    expect(TRUE_ISOMETRIC_ELEVATION_DEG).toBeCloseTo(35.26438968, 6);
    expect(Math.sin(TRUE_ISOMETRIC_ELEVATION_RAD)).toBeCloseTo(1 / Math.sqrt(3), 10);
    expect(Math.cos(TRUE_ISOMETRIC_ELEVATION_RAD)).toBeCloseTo(Math.sqrt(2 / 3), 10);
    expect(IsomerEngine.TRUE_ISOMETRIC.elevationDeg).toBeCloseTo(35.26438968, 6);
  });

  it('OrthographicCamera projects parallel 3D edges to parallel 2D segments (zero perspective distortion)', () => {
    const halfH = 10, aspect = 1.6;
    const cam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.1, 200);
    const phi = Math.PI / 2 - TRUE_ISOMETRIC_ELEVATION_RAD;
    const theta = (TRUE_ISOMETRIC_AZIMUTH_DEG * Math.PI) / 180;
    cam.position.setFromSphericalCoords(50, phi, theta);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const seg = new THREE.Vector3(2, 3, -1);
    const dirs: THREE.Vector3[] = [];
    for (const origin of [new THREE.Vector3(0, 0, 0), new THREE.Vector3(20, -15, 30)]) {
      const a = origin.clone().project(cam);
      const b = origin.clone().add(seg).project(cam);
      dirs.push(b.sub(a).normalize());
    }
    expect(dirs[0].distanceTo(dirs[1])).toBeLessThan(1e-6);
    // Camera unit offset from target must be (1/sqrt3, 1/sqrt3, 1/sqrt3) up to az rotation:
    const dir = cam.position.clone().normalize();
    expect(dir.x).toBeCloseTo(dir.z, 8);
    expect(dir.y).toBeCloseTo(1 / Math.sqrt(3), 8);
  });
});

describe('Asset-as-Data manifest schema validation', () => {
  it('validates flagship HDD manifest cleanly', () => {
    const res = validateManifest(hddManifest);
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
    expect(hddManifest.nodes.length).toBe(19);
    expect(hddManifest.lesson.length).toBe(8);
    expect(hddManifest.callouts.length).toBeGreaterThanOrEqual(12);
  });

  it('validates autonomy gearbox manifest with intentionally empty callouts and lesson arrays', () => {
    const res = validateManifest(gearboxManifest);
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
    expect(gearboxManifest.callouts).toEqual([]);
    expect(gearboxManifest.lesson).toEqual([]);
  });

  it('rejects invalid manifests with actionable field-level paths and messages', () => {
    const base = () => JSON.parse(JSON.stringify(hddManifest)) as typeof hddManifest;

    const mutations: ((m: Record<string, unknown>) => void)[] = [
      (m) => { m.schemaVersion = '9.9'; },
      (m) => { (m.nodes as Record<string, unknown>[])[1].id = (m.nodes as Record<string, unknown>[])[0].id; },
      (m) => { (m.nodes as Record<string, unknown>[])[0].system = 'nonexistent-system'; },
      (m) => { (m.nodes as Record<string, unknown>[])[0].material = 'ghostMaterial'; },
      (m) => { (m.materials as Record<string, Record<string, unknown>>).coverMetal.color = 'shiny'; },
      (m) => { (m.materials as Record<string, Record<string, unknown>>).coverMetal.roughness = 4.5; },
      (m) => { ((m.nodes as Record<string, unknown>[])[0].explode as Record<string, unknown>).axial = [1, 2]; },
      (m) => { (m.callouts as Record<string, unknown>[])[0].targetId = 'missing-node'; },
      (m) => { (m.section as Record<string, unknown>).ranges = { x: [1] }; },
      (m) => {
        const nodes = m.nodes as Record<string, unknown>[];
        nodes[0].parentId = nodes[1].id;
        nodes[1].parentId = nodes[0].id;
      },
      (m) => { m.budget = { maxTriangles: -5, maxDrawCalls: 10, maxTextureMemoryMB: 10, maxTextureSize: 512 }; },
      (m) => { ((m.lesson as Record<string, unknown>[])[0].view as Record<string, unknown>).focusIds = ['not-a-node']; },
    ];

    for (const mutate of mutations) {
      const bad = base() as unknown as Record<string, unknown>;
      mutate(bad);
      const res = validateManifest(bad);
      expect(res.valid).toBe(false);
      expect(res.errors.length).toBeGreaterThan(0);
      for (const e of res.errors) {
        expect(typeof e.path).toBe('string');
        expect(e.path.length).toBeGreaterThan(0);
        expect(e.message.length).toBeGreaterThan(5);
      }
    }
  });

  it('manifestFromJson throws ManifestImportError carrying issue list and returns deep clone when valid', () => {
    expect(() => manifestFromJson({ hello: 'world' })).toThrow(ManifestImportError);
    try {
      manifestFromJson({ schemaVersion: '1.0' });
    } catch (err) {
      expect(err).toBeInstanceOf(ManifestImportError);
      expect((err as ManifestImportError).issues.length).toBeGreaterThan(3);
    }
    const { manifest } = manifestFromJson(hddManifest);
    expect(manifest).toEqual(hddManifest);
    expect(manifest).not.toBe(hddManifest);
  });

  it('planImportedManifest normalizes arbitrary model scales into shared units with valid groups and finite explode vectors', () => {
    const raw = [
      { key: 'a', name: 'Big housing', groupLabel: 'shell', center: [1000, 20, -40] as [number, number, number], size: [200, 120, 90] as [number, number, number] },
      { key: 'b', name: 'Rotor', groupLabel: 'rotor', center: [1010, 55, -40] as [number, number, number], size: [80, 80, 80] as [number, number, number] },
      { key: 'c', name: 'Cap', groupLabel: 'shell', center: [1005, 95, -40] as [number, number, number], size: [150, 20, 70] as [number, number, number] },
    ];
    const plan = planImportedManifest(raw, { sourceType: 'obj', targetSpan: 14 });
    expect(plan.nodes).toHaveLength(3);
    expect(plan.groups.length).toBe(2);
    const groupIds = new Set(plan.groups.map((g) => g.id));
    for (const n of plan.nodes) {
      expect(groupIds.has(n.system)).toBe(true);
      expect(plan.materialSpecs[n.material]).toBeDefined();
      expect(n.position!.some((v) => !Number.isFinite(v))).toBe(false);
      expect(n.explode?.axial?.every(Number.isFinite)).toBe(true);
      expect(n.explode?.radial?.every(Number.isFinite)).toBe(true);
      expect(n.explode?.hierarchical?.every(Number.isFinite)).toBe(true);
    }
    // Total span along largest original axis (X = 200) should now equal targetSpan ≈ 14.
    const posX = plan.nodes.map((n) => n.position![0]);
    const sizesX = plan.nodes.map((n) => (n.params?.fallbackSize as number[])[0]);
    const spanModelX = Math.max(...posX.map((p, i) => p + sizesX[i] / 2)) - Math.min(...posX.map((p, i) => p - sizesX[i] / 2));
    expect(spanModelX).toBeCloseTo(14, 3);
  });
});
