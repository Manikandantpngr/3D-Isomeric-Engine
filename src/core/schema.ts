import type { AssetManifest, AssetNode, ValidationIssue, ValidationResult } from './types';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

const isHexColor = (v: unknown): v is string =>
  typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v);

/**
 * Zero-dependency structural validator used both at load-time and in LMS authoring QA.
 * Returns every issue (never stops at the first one) so authors can fix files quickly.
 */
export function validateManifest(input: unknown): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: string[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });

  if (!isObj(input)) {
    return { valid: false, errors: [{ path: '$', message: 'Manifest must be a JSON object.' }], warnings };
  }

  if (input.schemaVersion !== '1.0') err('schemaVersion', 'Expected schemaVersion "1.0".');
  for (const field of ['id', 'title'] as const) {
    if (typeof input[field] !== 'string' || !(input[field] as string).trim()) {
      err(field, 'Must be a non-empty string.');
    }
  }

  if (!isObj(input.metadata)) {
    err('metadata', 'Metadata object is required.');
  } else {
    if (!Array.isArray(input.metadata.learningObjectives) || input.metadata.learningObjectives.length === 0) {
      warnings.push('metadata.learningObjectives is empty; accessibility reviewers expect at least one objective.');
    }
  }

  if (!isObj(input.units) || typeof input.units.name !== 'string') {
    err('units', 'Units { name, scaleToMillimeters } are required.');
  }

  if (!isObj(input.build) || !isVec3(input.build.axis)) {
    err('build.axis', 'Build axis must be a finite [x, y, z] vector.');
  } else if (Math.hypot(...input.build.axis) < 1e-6) {
    err('build.axis', 'Build axis cannot be the zero vector.');
  }

  const groupIds = new Set<string>();
  if (!Array.isArray(input.groups) || input.groups.length === 0) {
    err('groups', 'At least one system group is required.');
  } else {
    for (const [i, g] of (input.groups as unknown[]).entries()) {
      if (!isObj(g) || typeof g.id !== 'string' || typeof g.name !== 'string') {
        err(`groups[${i}]`, 'Group needs string id and name.');
        continue;
      }
      if (groupIds.has(g.id)) err(`groups[${i}].id`, `Duplicate group id "${g.id}".`);
      groupIds.add(g.id);
    }
  }

  const materialKeys = new Set<string>();
  if (!isObj(input.materials) || Object.keys(input.materials).length === 0) {
    err('materials', 'At least one procedural PBR material is required.');
  } else {
    for (const [key, spec] of Object.entries(input.materials)) {
      materialKeys.add(key);
      if (!isObj(spec) || !isHexColor(spec.color)) {
        err(`materials.${key}.color`, 'Material needs a hex color such as "#c8d0d8".');
      }
      if (isObj(spec)) {
        for (const f of ['metalness', 'roughness', 'clearcoat', 'iridescence'] as const) {
          const val = spec[f];
          if (val !== undefined && (typeof val !== 'number' || val < 0 || val > 1)) {
            err(`materials.${key}.${f}`, 'Must be a number from 0 to 1.');
          }
        }
      }
    }
  }

  const nodeIds = new Set<string>();
  const nodes: AssetNode[] = [];
  if (!Array.isArray(input.nodes) || input.nodes.length === 0) {
    err('nodes', 'At least one asset node is required.');
  } else {
    for (const [i, raw] of (input.nodes as unknown[]).entries()) {
      if (!isObj(raw)) {
        err(`nodes[${i}]`, 'Node must be an object.');
        continue;
      }
      const n = raw as unknown as AssetNode;
      nodes.push(n);
      if (typeof n.id !== 'string' || !n.id) err(`nodes[${i}].id`, 'Node id is required.');
      else if (nodeIds.has(n.id)) err(`nodes[${i}].id`, `Duplicate node id "${n.id}".`);
      else nodeIds.add(n.id);

      if (typeof n.name !== 'string' || !n.name) err(`nodes[${i}].name`, 'Human-readable name is required.');
      if (typeof n.summary !== 'string') err(`nodes[${i}].summary`, 'Educational summary is required (string).');
      if (typeof n.system !== 'string' || !groupIds.has(n.system)) {
        err(`nodes[${i}].system`, `Unknown system group "${String(n.system)}".`);
      }
      if (typeof n.builder !== 'string' || !n.builder) err(`nodes[${i}].builder`, 'Builder key is required.');
      if (typeof n.material !== 'string' || !materialKeys.has(n.material)) {
        err(`nodes[${i}].material`, `Material "${String(n.material)}" is not defined in manifest.materials.`);
      }
      for (const vKey of ['position', 'rotation', 'scale'] as const) {
        if (n[vKey] !== undefined && !isVec3(n[vKey])) err(`nodes[${i}].${vKey}`, 'Must be [x, y, z] numbers.');
      }
      if (n.explode) {
        for (const m of ['axial', 'radial', 'hierarchical', 'rotation'] as const) {
          const v = n.explode[m];
          if (v !== undefined && !isVec3(v)) err(`nodes[${i}].explode.${m}`, 'Must be a 3-number vector.');
        }
      }
      if (!isObj(n.i18n ?? {})) err(`nodes[${i}].i18n`, 'Localization dictionary must be an object.');
    }
  }

  // Parent existence + cycle detection on logical hierarchy.
  for (const [i, n] of nodes.entries()) {
    if (n.parentId && !nodeIds.has(n.parentId)) err(`nodes[${i}].parentId`, `Missing parent "${n.parentId}".`);
    if (n.parentId === n.id && n.id) err(`nodes[${i}].parentId`, 'A node cannot be its own parent.');
  }
  const byId = new Map(nodes.filter((n) => n.id).map((n) => [n.id, n]));
  for (const n of nodes) {
    const seen = new Set<string>();
    let cur: AssetNode | undefined = n;
    while (cur?.parentId && byId.has(cur.parentId)) {
      if (seen.has(cur.id)) {
        err(`nodes.${n.id}.parentId`, `Hierarchy cycle detected involving "${cur.id}".`);
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
    }
  }

  const calloutIds = new Set<string>();
  if (!Array.isArray(input.callouts)) {
    err('callouts', 'callouts array is required (can be empty).');
  } else {
    for (const [i, raw] of (input.callouts as unknown[]).entries()) {
      if (!isObj(raw)) {
        err(`callouts[${i}]`, 'Callout must be an object.');
        continue;
      }
      if (typeof raw.id !== 'string' || !raw.id) err(`callouts[${i}].id`, 'Callout id is required.');
      else if (calloutIds.has(raw.id)) err(`callouts[${i}].id`, `Duplicate callout id "${raw.id}".`);
      else calloutIds.add(raw.id);
      if (typeof raw.targetId !== 'string' || !nodeIds.has(raw.targetId)) {
        err(`callouts[${i}].targetId`, `Callout target "${String(raw.targetId)}" does not exist.`);
      }
      if (!isVec3(raw.anchor)) err(`callouts[${i}].anchor`, 'Anchor must be a finite [x, y, z] vector.');
      if (typeof raw.label !== 'string' || !raw.label) err(`callouts[${i}].label`, 'Callout label is required.');
    }
  }

  if (!Array.isArray(input.lesson)) {
    warnings.push('No lesson sequence supplied; manual exploration still works.');
  } else {
    const lessonIds = new Set<string>();
    for (const [i, raw] of (input.lesson as unknown[]).entries()) {
      if (!isObj(raw)) {
        err(`lesson[${i}]`, 'Lesson step must be an object.');
        continue;
      }
      if (typeof raw.id !== 'string' || !raw.id) err(`lesson[${i}].id`, 'Lesson step id is required.');
      else if (lessonIds.has(raw.id)) err(`lesson[${i}].id`, `Duplicate lesson id "${raw.id}".`);
      else lessonIds.add(raw.id);
      for (const f of ['title', 'kicker', 'narration', 'fact'] as const) {
        if (typeof raw[f] !== 'string' || !(raw[f] as string)) err(`lesson[${i}].${f}`, 'Required lesson text.');
      }
      if (typeof raw.durationSec !== 'number' || raw.durationSec < 2) err(`lesson[${i}].durationSec`, 'Must be >= 2 seconds.');
      if (!isObj(raw.view)) {
        err(`lesson[${i}].view`, 'Lesson view configuration is required.');
      } else {
        if (raw.view.explode !== undefined && (typeof raw.view.explode !== 'number' || raw.view.explode < 0 || raw.view.explode > 1)) {
          err(`lesson[${i}].view.explode`, 'Explode amount must be 0..1.');
        }
        if (raw.view.focusIds !== undefined) {
          if (!Array.isArray(raw.view.focusIds)) err(`lesson[${i}].view.focusIds`, 'Must be an array of node ids.');
          else for (const id of raw.view.focusIds) {
            if (!nodeIds.has(id)) err(`lesson[${i}].view.focusIds`, `Unknown node "${String(id)}".`);
          }
        }
        if (raw.view.calloutIds !== undefined && Array.isArray(raw.view.calloutIds)) {
          for (const id of raw.view.calloutIds) {
            if (!calloutIds.has(id)) err(`lesson[${i}].view.calloutIds`, `Unknown callout "${String(id)}".`);
          }
        }
      }
    }
  }

  if (isObj(input.section)) {
    if (!isObj(input.section.ranges)) err('section.ranges', 'Section ranges are required.');
    else {
      for (const axis of ['x', 'y', 'z', 'diagonal']) {
        const r = (input.section.ranges as Record<string, unknown>)[axis];
        if (!Array.isArray(r) || r.length !== 2 || r.some((n) => typeof n !== 'number')) {
          err(`section.ranges.${axis}`, 'Expected [min, max] numeric range.');
        }
      }
    }
  } else {
    err('section', 'Default cutaway configuration is required.');
  }

  if (input.budget !== undefined) {
    if (!isObj(input.budget)) err('budget', 'Budget must be an object.');
    else {
      for (const k of ['maxTriangles', 'maxDrawCalls', 'maxTextureMemoryMB', 'maxTextureSize'] as const) {
        if (typeof input.budget[k] !== 'number' || (input.budget[k] as number) <= 0) {
          err(`budget.${k}`, 'Budget values must be positive numbers.');
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function assertManifest(input: unknown): AssetManifest {
  const res = validateManifest(input);
  if (!res.valid) {
    const summary = res.errors.slice(0, 8).map((e) => `${e.path}: ${e.message}`).join('; ');
    throw new Error(`Invalid Asset Manifest (${res.errors.length} issue${res.errors.length === 1 ? '' : 's'}): ${summary}`);
  }
  return input as AssetManifest;
}
