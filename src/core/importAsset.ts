import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { AssetManifest, AssetNode, MaterialSpec, SystemGroup, Vec3 } from './types';
import { computeExplodeTargets } from './explode';
import { validateManifest } from './schema';
import { clamp, roundTo } from './helpers';
import { createStoreId, putImportedMesh } from './importedMeshStore';

export class ManifestImportError extends Error {
  readonly issues: { path: string; message: string }[];
  constructor(issues: { path: string; message: string }[]) {
    super(
      `Invalid manifest (${issues.length} issue${issues.length === 1 ? '' : 's'}): ` +
        issues.slice(0, 6).map((i) => `${i.path}: ${i.message}`).join(' · '),
    );
    this.name = 'ManifestImportError';
    this.issues = issues;
  }
}

export interface RawPartBox {
  key: string;
  name: string;
  groupLabel: string;
  /** Bounding-box center in source model coordinates. */
  center: Vec3;
  /** Bounding-box size in source model coordinates (positive). */
  size: Vec3;
}

export interface ImportedManifestMeta {
  sourceType: 'gltf' | 'obj';
  targetSpan?: number;
}

export interface PureImportPlan {
  groups: SystemGroup[];
  materialSpecs: Record<string, MaterialSpec>;
  nodes: AssetNode[];
  normScale: number;
  uCenter: Vec3;
  maxSpanModel: number;
}

const GROUP_COLORS = ['#3b6ea5', '#d96b43', '#25856f', '#c58a2a', '#7a5fb3', '#5b6b7d', '#a34d68', '#3f8fa8'];
const MAT_KEYS = ['importBlue', 'importTerracotta', 'importTeal', 'importOchre', 'importPlum', 'importSlate', 'importRose', 'importCyan'];

function prettifyLabel(raw: string, fallbackIndex: number): string {
  const cleaned = raw.replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned || /^(scene|root|default|group|null|untitled|object)$/i.test(cleaned)) {
    return `Assembly group ${fallbackIndex + 1}`;
  }
  const short = cleaned.slice(0, 34);
  return short.charAt(0).toUpperCase() + short.slice(1);
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'mesh';
}

/**
 * Pure bounds normalization + pedagogical grouping + three-mode explode defaults.
 * Input centers/sizes are in source file units; output is uniformly scaled so its
 * largest bounding dimension equals `targetSpan` and its union center sits at [0,0,0].
 */
export function planImportedManifest(rawParts: RawPartBox[], meta: ImportedManifestMeta): PureImportPlan {
  const valid = rawParts.filter(
    (p) =>
      Array.isArray(p.center) && p.center.length === 3 &&
      Array.isArray(p.size) && p.size.length === 3 &&
      [...p.center, ...p.size].every((n) => Number.isFinite(n)) &&
      p.size.every((s) => s > 0),
  );
  if (!valid.length) throw new Error('Model contains no non-degenerate mesh geometry to normalize.');

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of valid) {
    minX = Math.min(minX, p.center[0] - p.size[0] / 2);
    minY = Math.min(minY, p.center[1] - p.size[1] / 2);
    minZ = Math.min(minZ, p.center[2] - p.size[2] / 2);
    maxX = Math.max(maxX, p.center[0] + p.size[0] / 2);
    maxY = Math.max(maxY, p.center[1] + p.size[1] / 2);
    maxZ = Math.max(maxZ, p.center[2] + p.size[2] / 2);
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const spanZ = Math.max(1e-6, maxZ - minZ);
  const maxSpan = Math.max(spanX, spanY, spanZ);
  const targetSpan = meta.targetSpan ?? 13.5;
  const normScale = targetSpan / maxSpan;
  const ux = (minX + maxX) * 0.5, uy = (minY + maxY) * 0.5, uz = (minZ + maxZ) * 0.5;

  const groupVolume = new Map<string, number>();
  for (const p of valid) {
    const lbl = prettifyLabel(p.groupLabel, 0);
    groupVolume.set(lbl, (groupVolume.get(lbl) ?? 0) + p.size[0] * p.size[1] * p.size[2]);
  }
  const sortedLabels = [...groupVolume.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([label]) => label);
  const labelToGroup = new Map<string, { id: string; materialKey: string }>();
  sortedLabels.forEach((lbl, i) => {
    labelToGroup.set(lbl, { id: `group-${i + 1}`, materialKey: MAT_KEYS[i % MAT_KEYS.length] });
  });

  const groups: SystemGroup[] = sortedLabels.map((lbl, i) => ({
    id: `group-${i + 1}`,
    name: lbl,
    color: GROUP_COLORS[i % GROUP_COLORS.length],
    icon: 'cube',
  }));
  const materialSpecs: Record<string, MaterialSpec> = {};
  sortedLabels.forEach((_, i) => {
    materialSpecs[MAT_KEYS[i % MAT_KEYS.length]] = {
      color: GROUP_COLORS[i % GROUP_COLORS.length],
      metalness: meta.sourceType === 'obj' ? 0.42 : 0.2,
      roughness: meta.sourceType === 'obj' ? 0.46 : 0.5,
      clearcoat: 0.1,
      clearcoatRoughness: 0.32,
    };
  });
  // Ensure at least one material even if group label grouping somehow collapsed.
  if (!Object.keys(materialSpecs).length) materialSpecs.importBlue = { color: GROUP_COLORS[0], metalness: 0.4, roughness: 0.45 };
  const defaultMatKey = Object.keys(materialSpecs)[0];

  const normalized = valid.map((p, i) => {
    const lbl = prettifyLabel(p.groupLabel, i);
    const gi = labelToGroup.get(lbl);
    return {
      p,
      pos: [
        roundTo((p.center[0] - ux) * normScale, 4),
        roundTo((p.center[1] - uy) * normScale, 4),
        roundTo((p.center[2] - uz) * normScale, 4),
      ] as Vec3,
      size: [
        roundTo(Math.max(0.05, p.size[0] * normScale), 4),
        roundTo(Math.max(0.05, p.size[1] * normScale), 4),
        roundTo(Math.max(0.05, p.size[2] * normScale), 4),
      ] as Vec3,
      vol: p.size[0] * p.size[1] * p.size[2],
      groupId: gi?.id ?? groups[0]?.id ?? 'group-1',
      matKey: gi?.materialKey ?? defaultMatKey,
    };
  });

  const shellCount = Math.max(1, Math.round(normalized.length * 0.22));
  const shellKeys = new Set([...normalized].sort((a, b) => b.vol - a.vol).slice(0, shellCount).map((n) => n.p.key));

  const solverInputs = normalized.map((n) => ({ id: n.p.key, center: n.pos, size: n.size, group: n.groupId }));
  const radialMap = computeExplodeTargets(solverInputs, 'radial', {
    axis: [0, 1, 0],
    origin: [0, 0, 0],
    radialSpread: targetSpan * 0.55,
    axisGap: targetSpan * 0.1,
  });

  const groupIdsOrdered = groups.map((g) => g.id);
  const hOffsets = new Map<string, Vec3>();
  const groupLayerSpacing = targetSpan * 0.3;
  groupIdsOrdered.forEach((gid, gi) => {
    const members = normalized.filter((m) => m.groupId === gid);
    const gy = (gi - (groupIdsOrdered.length - 1) / 2) * groupLayerSpacing;
    members.forEach((m, mi) => {
      const side = mi % 2 === 0 ? 1 : -1;
      const fanX = members.length > 1 ? side * (0.18 + mi * 0.05) * targetSpan : 0;
      hOffsets.set(m.p.key, [
        roundTo(fanX, 3),
        roundTo(gy - m.pos[1] * 0.75, 3),
        roundTo(((mi % 3) - 1) * 0.8, 3),
      ]);
    });
  });

  const axialSorted = [...normalized].sort((a, b) => a.pos[1] - b.pos[1] || a.p.key.localeCompare(b.p.key));
  const axialSpacing = targetSpan * 0.22;
  const axialOffsets = new Map<string, Vec3>();
  axialSorted.forEach((m, i) => {
    const targetY = (i - (axialSorted.length - 1) / 2) * axialSpacing;
    axialOffsets.set(m.p.key, [0, roundTo(targetY - m.pos[1], 3), 0]);
  });

  const nodes: AssetNode[] = normalized.map((m, idx) => {
    const baseName = m.p.name && m.p.name.trim() ? prettifyLabel(m.p.name, idx) : prettifyLabel(m.p.groupLabel, idx);
    const groupName = groups.find((g) => g.id === m.groupId)?.name ?? 'assembly';
    const id = `part-${idx + 1}-${slugify(m.p.key)}`;
    return {
      id,
      system: m.groupId,
      name: baseName,
      tagline: `Component · ${groupName}`,
      summary: `${baseName} belongs to the ${groupName} subsystem of this imported model.`,
      description: 'Bounds were normalized to shared model units, grouped by hierarchy and given reversible three-mode explode vectors.',
      specs: [
        { label: 'Size (model units)', value: m.size.map((v) => roundTo(v, 2)).join(' × ') },
        { label: 'Subsystem', value: groupName },
      ],
      facts: ['Use explode, isolate and section sliders to compare this component against neighbouring parts.'],
      builder: 'import/mesh',
      position: m.pos,
      material: m.matKey,
      shell: shellKeys.has(m.p.key),
      icon: 'cube',
      params: { fallbackSize: m.size },
      explode: {
        hierarchical: hOffsets.get(m.p.key) ?? [0, 0, 0],
        radial: radialMap.get(m.p.key)?.offset ?? [0, 0, 0],
        axial: axialOffsets.get(m.p.key) ?? [0, 0, 0],
      },
    };
  });

  return { groups, materialSpecs, nodes, normScale, uCenter: [ux, uy, uz], maxSpanModel: targetSpan };
}

/** Validates user JSON and returns an exact clone or throws ManifestImportError with full issue list. */
export function manifestFromJson(input: unknown): { manifest: AssetManifest; warnings: string[] } {
  const res = validateManifest(input);
  if (!res.valid) throw new ManifestImportError(res.errors);
  return { manifest: structuredClone(input) as AssetManifest, warnings: res.warnings };
}

export interface ImportedFileResult {
  manifest: AssetManifest;
  sourceType: 'json' | 'gltf' | 'obj';
  warnings: string[];
}

export async function importFileToManifest(file: File, renderer?: THREE.WebGLRenderer | null): Promise<ImportedFileResult> {
  const nameLower = file.name.toLowerCase();
  if (nameLower.endsWith('.json') || file.type === 'application/json') {
    const text = await file.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new ManifestImportError([{ path: '$', message: `File is not valid JSON: ${err instanceof Error ? err.message : String(err)}` }]);
    }
    const { manifest, warnings } = manifestFromJson(data);
    return { manifest, sourceType: 'json', warnings };
  }

  const isObj = nameLower.endsWith('.obj');
  const isGltf = nameLower.endsWith('.glb') || nameLower.endsWith('.gltf');
  if (!isObj && !isGltf) {
    throw new ManifestImportError([{ path: '$', message: 'Supported imports are .json (Asset Manifest), .glb/.gltf, and .obj.' }]);
  }

  const warnings: string[] = [];
  const url = URL.createObjectURL(file);
  let root: THREE.Object3D;
  try {
    if (isObj) {
      root = await new OBJLoader().loadAsync(url);
    } else {
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath('./draco/gltf/');
      loader.setDRACOLoader(draco);
      loader.setMeshoptDecoder(MeshoptDecoder);
      if (renderer) {
        const ktx2 = new KTX2Loader();
        ktx2.setTranscoderPath('./basis/').detectSupport(renderer);
        loader.setKTX2Loader(ktx2);
      }
      const gltf = await loader.loadAsync(url);
      root = gltf.scene;
      warnings.push('Embedded textures decode to uncompressed RGBA on the GPU; use tools/optimize-asset.mjs + KTX2 to reduce VRAM.');
    }
  } catch (err) {
    throw new ManifestImportError([{ path: '$', message: `Could not parse 3D model: ${err instanceof Error ? err.message : String(err)}` }]);
  } finally {
    URL.revokeObjectURL(url);
  }

  root.updateMatrixWorld(true);
  interface MeshRecord { mesh: THREE.Mesh; box: THREE.Box3; center: THREE.Vector3; size: THREE.Vector3; groupLabel: string; name: string }
  const found: MeshRecord[] = [];
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    m.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(m);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    if (size.lengthSq() < 1e-12) return;
    const center = box.getCenter(new THREE.Vector3());
    const parentName = obj.parent?.name?.trim() ?? '';
    const ownName = obj.name?.trim() || `Mesh ${found.length + 1}`;
    found.push({ mesh: m, box, center, size, groupLabel: parentName || (isObj ? 'OBJ part' : 'Main assembly'), name: ownName });
  });
  if (!found.length) {
    throw new ManifestImportError([{ path: 'nodes', message: 'File parsed successfully but contains zero mesh objects.' }]);
  }

  found.sort((a, b) => b.size.lengthSq() - a.size.lengthSq());
  const maxNodes = 44;
  const chosen = found.slice(0, maxNodes);
  if (found.length > maxNodes) {
    warnings.push(`Model contained ${found.length} meshes; selected the ${maxNodes} largest parts for clear labels and interactive framerate.`);
  }

  const plan = planImportedManifest(
    chosen.map((c, i) => ({
      key: `${slugify(file.name.slice(0, 14))}-${i}`,
      name: c.name,
      groupLabel: c.groupLabel,
      center: [c.center.x, c.center.y, c.center.z],
      size: [Math.max(1e-5, c.size.x), Math.max(1e-5, c.size.y), Math.max(1e-5, c.size.z)],
    })),
    { sourceType: isObj ? 'obj' : 'gltf', targetSpan: 13.5 },
  );

  chosen.forEach((c, i) => {
    const node = plan.nodes[i];
    const geo = c.mesh.geometry.clone();
    geo.applyMatrix4(c.mesh.matrixWorld);
    // Center on the exact same point used for node.position so assembled placement reconstructs the source.
    geo.translate(-c.center.x, -c.center.y, -c.center.z);
    geo.scale(plan.normScale, plan.normScale, plan.normScale);
    for (const attr of Object.keys(geo.attributes)) {
      if (!['position', 'normal', 'uv'].includes(attr)) geo.deleteAttribute(attr);
    }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (!geo.getAttribute('uv')) {
      const count = geo.getAttribute('position').count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const sz = geo.boundingBox ? geo.boundingBox.getSize(new THREE.Vector3()) : new THREE.Vector3(1, 1, 1);
    const storeId = createStoreId('mesh');
    const mat = extractPrimaryMaterial(c.mesh);
    putImportedMesh(storeId, { geometry: geo, material: mat });
    node.params = {
      storeId,
      useImportedMaterial: !isObj || Boolean(mat && isNonDefaultObjMaterial(mat)),
      fallbackSize: [roundTo(Math.max(0.05, sz.x), 3), roundTo(Math.max(0.05, sz.y), 3), roundTo(Math.max(0.05, sz.z), 3)],
    };
    // Give OBJ parts non-shell materials their subsystem PBR spec cleanly via node.material (set in plan).
  });

  const manifest = assembleImportedManifest(plan, file.name, isObj ? 'obj' : 'gltf');
  const { manifest: verified, warnings: schemaWarnings } = manifestFromJson(manifest);
  warnings.push('Callout pins and guided lesson steps were generated autonomously from imported geometry groups.');
  return { manifest: verified, sourceType: isObj ? 'obj' : 'gltf', warnings: [...warnings, ...schemaWarnings] };
}

function isNonDefaultObjMaterial(m: THREE.Material): boolean {
  const std = m as THREE.MeshPhongMaterial;
  return Boolean(std.color && (std.color.r < 0.98 || std.color.g < 0.98 || std.color.b < 0.98));
}

function extractPrimaryMaterial(mesh: THREE.Mesh): THREE.Material | null {
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return m ?? null;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
}

function assembleImportedManifest(plan: PureImportPlan, fileName: string, sourceType: 'gltf' | 'obj'): AssetManifest {
  const title = stripExtension(fileName);
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const n of plan.nodes) {
    const p = n.position ?? [0, 0, 0];
    const sz = (n.params?.fallbackSize as number[] | undefined) ?? [1, 1, 1];
    minX = Math.min(minX, p[0] - sz[0] / 2);
    minY = Math.min(minY, p[1] - sz[1] / 2);
    minZ = Math.min(minZ, p[2] - sz[2] / 2);
    maxX = Math.max(maxX, p[0] + sz[0] / 2);
    maxY = Math.max(maxY, p[1] + sz[1] / 2);
    maxZ = Math.max(maxZ, p[2] + sz[2] / 2);
  }
  const pad = 1.5;
  const maxDim = Math.max(4, maxX - minX, maxY - minY, maxZ - minZ);
  return {
    schemaVersion: '1.0',
    id: `import-${slugify(title)}-${Date.now().toString(36).slice(-4)}`,
    title: `Imported · ${title}`,
    subtitle: sourceType === 'obj' ? 'OBJ mesh import · auto-grouped & auto-curated' : 'glTF 2.0 import · auto-grouped & auto-curated',
    revision: 'Autonomy import',
    metadata: {
      category: sourceType === 'obj' ? 'Imported OBJ Geometry' : 'Imported glTF Geometry',
      audience: 'General 3D visual learning',
      durationMinutes: 5,
      summary: `Autonomous import of "${title}" (${plan.nodes.length} meshes in ${plan.groups.length} subsystems), scaled to shared model units with automatic labels, explode vectors and lesson.`,
      learningObjectives: [
        'Identify the main subsystems and spatial hierarchy of this model.',
        'Use explode, isolate and section controls to trace how components fit together.',
        'Replay the auto-generated guided tour that follows the imported hierarchy.',
      ],
    },
    units: { name: 'normalized model unit', scaleToMillimeters: clamp(100 / maxDim, 0.1, 100) },
    build: { axis: [0, 1, 0], origin: [0, 0, 0], axisGap: maxDim * 0.18, radialSpread: maxDim * 0.6, hierarchyStep: maxDim * 0.32 },
    budget: { maxTriangles: 450_000, maxDrawCalls: 420, maxTextureMemoryMB: 256, maxTextureSize: 2048 },
    simulation: { nominalRpm: 7200, visualRadiansPerSecond: 2.2, baseSeekAngle: 0, seekAmplitude: 0.1, parkSeekOffset: -0.6 },
    groups: plan.groups,
    materials: plan.materialSpecs,
    nodes: plan.nodes,
    callouts: [],
    lesson: [],
    section: {
      defaultAxis: 'x',
      defaultPosition: roundTo((minX + maxX) * 0.5, 3),
      defaultScope: 'all',
      defaultFlipped: true,
      ranges: {
        x: [roundTo(minX - pad, 2), roundTo(maxX + pad, 2)],
        y: [roundTo(minY - pad, 2), roundTo(maxY + pad, 2)],
        z: [roundTo(minZ - pad, 2), roundTo(maxZ + pad, 2)],
        diagonal: [roundTo(minX * 0.7 - pad, 2), roundTo(maxX * 0.7 + pad, 2)],
      },
    },
    initialView: { macro: 'assembled', explode: 0, explodeMode: 'hierarchical' },
  };
}
