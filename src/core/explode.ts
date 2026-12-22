import type { ExplodeMode, Vec3 } from './types';

export interface ExplodeNodeInput {
  id: string;
  /** World/model-space center of the assembled node bounding box. */
  center: Vec3;
  /** Bounding-box size used to scale separation. */
  size?: Vec3;
  /** Logical tree parent (not necessarily scene-graph parent). */
  parentId?: string;
  /** Group used when building a hierarchy from flat nodes. */
  group?: string;
  explodeWeight?: number;
  explicit?: {
    axial?: Vec3;
    radial?: Vec3;
    hierarchical?: Vec3;
    rotation?: Vec3;
  };
}

export interface ExplodeOptions {
  axis?: Vec3;
  origin?: Vec3;
  axisGap?: number;
  radialSpread?: number;
  hierarchyStep?: number;
}

export interface ExplodeTarget {
  offset: Vec3;
  rotation: Vec3;
}

const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 => {
  const l = len3(a);
  return l > 1e-8 ? [a[0] / l, a[1] / l, a[2] / l] : fallback;
};
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function clean(v: Vec3): Vec3 {
  return v.map((n) => (Number.isFinite(n) ? Math.round(n * 1e5) / 1e5 : 0)) as Vec3;
}

/**
 * Deterministic, data-driven explode solver. Pure and side-effect free so hosts and
 * automated QA can compute layouts before touching Three.js or WebGL.
 */
export function computeExplodeTargets(
  nodes: ExplodeNodeInput[],
  mode: ExplodeMode,
  options: ExplodeOptions = {},
): Map<string, ExplodeTarget> {
  const result = new Map<string, ExplodeTarget>();
  if (!nodes.length) return result;

  const axis = norm3(options.axis ?? [0, 1, 0]);
  const origin: Vec3 = options.origin ?? (() => {
    const sum = nodes.reduce<Vec3>((acc, n) => add3(acc, n.center), [0, 0, 0]);
    return mul3(sum, 1 / nodes.length);
  })();
  const helper = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const uAxis = norm3(cross3(axis, helper as Vec3));
  const vAxis = norm3(cross3(axis, uAxis));

  if (mode === 'axial') {
    const sorted = [...nodes].sort((a, b) => {
      const pa = dot3(sub3(a.center, origin), axis);
      const pb = dot3(sub3(b.center, origin), axis);
      return Math.abs(pa - pb) < 1e-5 ? a.id.localeCompare(b.id) : pa - pb;
    });
    const projections = sorted.map((n) => dot3(sub3(n.center, origin), axis));
    const minP = Math.min(...projections);
    const maxP = Math.max(...projections);
    const extent = maxP - minP;
    const maxThickness = Math.max(1, ...sorted.map((n) => {
      const s = n.size ?? [1, 1, 1];
      return Math.abs(s[0] * axis[0]) + Math.abs(s[1] * axis[1]) + Math.abs(s[2] * axis[2]);
    }));
    const spacing = Math.max(options.axisGap ?? maxThickness * 1.85, extent / Math.max(1, sorted.length) * 1.5);
    const midpointP = (minP + maxP) * 0.5;
    const stackSpan = spacing * (sorted.length - 1);

    sorted.forEach((n, i) => {
      const explicit = n.explicit?.axial;
      const weight = n.explodeWeight ?? 1;
      const rot = n.explicit?.rotation ?? [0, 0, 0];
      if (explicit) {
        result.set(n.id, { offset: clean(mul3(explicit as Vec3, weight)), rotation: clean(rot) });
        return;
      }
      const currentAlong = dot3(n.center, axis);
      const targetAlong = dot3(origin, axis) - stackSpan * 0.5 + i * spacing;
      const offset = mul3(axis, (targetAlong - currentAlong) * weight);
      result.set(n.id, { offset: clean(offset), rotation: clean(rot) });
    });
    return result;
  }

  if (mode === 'radial') {
    const spread = options.radialSpread ?? 7.5;
    const nearAxis = nodes.filter((n) => {
      const rel = sub3(n.center, origin);
      const perp = sub3(rel, mul3(axis, dot3(rel, axis)));
      return len3(perp) < 1.65;
    });
    let nearIdx = 0;

    nodes.forEach((n, globalIndex) => {
      const weight = n.explodeWeight ?? 1;
      const explicit = n.explicit?.radial;
      const rot = n.explicit?.rotation ?? [0, 0, 0];
      if (explicit) {
        result.set(n.id, { offset: clean(mul3(explicit as Vec3, weight)), rotation: clean(rot) });
        return;
      }
      const rel = sub3(n.center, origin);
      const axialPart = dot3(rel, axis);
      const perp = sub3(rel, mul3(axis, axialPart));
      let dir: Vec3;
      if (len3(perp) >= 1.65) {
        dir = norm3(perp, uAxis);
      } else {
        const slot = nearIdx++;
        // Golden-angle fan prevents coincident offsets for coaxial disks/hubs.
        const angle = slot * 2.399963 + 0.45;
        dir = norm3(add3(mul3(uAxis, Math.cos(angle)), mul3(vAxis, Math.sin(angle))));
      }
      const ring = 0.85 + (globalIndex % 4) * 0.16;
      const magnitude = spread * ring * weight;
      const axialLift = axisGapSafe(options.axisGap, magnitude) * (nearAxis.length > 1 && len3(perp) < 1.65 ? 0.55 : 0.2);
      const offset = add3(mul3(dir, magnitude), mul3(axis, axialLift * (globalIndex % 2 ? 1 : -1) * 0.45));
      result.set(n.id, { offset: clean(offset), rotation: clean(rot) });
    });
    return result;
  }

  // Hierarchical: tree branches move together while descendants fan away from parents.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, ExplodeNodeInput[]>();
  for (const n of nodes) {
    const key = n.parentId && byId.has(n.parentId) ? n.parentId : null;
    const list = children.get(key) ?? [];
    list.push(n);
    children.set(key, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.id.localeCompare(b.id));

  const step = options.hierarchyStep ?? 5;
  const depthOf = (n: ExplodeNodeInput): number => {
    let depth = 0;
    let cursor: ExplodeNodeInput | undefined = n;
    const seen = new Set<string>();
    while (cursor?.parentId && byId.has(cursor.parentId) && !seen.has(cursor.parentId)) {
      seen.add(cursor.parentId);
      depth += 1;
      cursor = byId.get(cursor.parentId);
    }
    return depth;
  };

  nodes.forEach((n, idx) => {
    const weight = n.explodeWeight ?? 1;
    const rot = n.explicit?.rotation ?? [0, 0, 0];
    if (n.explicit?.hierarchical) {
      result.set(n.id, { offset: clean(mul3(n.explicit.hierarchical, weight)), rotation: clean(rot) });
      return;
    }
    const depth = depthOf(n);
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    const siblingList = children.get(parent ? parent.id : null) ?? [n];
    const siblingIndex = siblingList.findIndex((s) => s.id === n.id);

    // Inherit parent branch displacement and fan siblings out from its branch direction.
    let offset: Vec3 = [0, 0, 0];
    if (parent) {
      const parentTarget = computeNodeHierarchyOffset(parent, byId, children, step, axis, origin, uAxis, vAxis);
      const branchDir = norm3(sub3(n.center, parent.center), axis);
      offset = add3(parentTarget, mul3(branchDir, step * (0.8 + depth * 0.28)));
    } else {
      offset = mul3(axis, (siblingIndex - (siblingList.length - 1) / 2) * step * 0.65);
    }

    // Siblings with identical/near-identical centers are separated tangentially.
    const nearSiblings = siblingList.filter((s) => len3(sub3(s.center, n.center)) < 1.2);
    if (nearSiblings.length > 1) {
      const slot = nearSiblings.findIndex((s) => s.id === n.id);
      const angle = (slot / nearSiblings.length) * Math.PI * 2 + idx * 0.11;
      const fan = add3(mul3(uAxis, Math.cos(angle)), mul3(vAxis, Math.sin(angle)));
      offset = add3(offset, mul3(fan, step * 0.72));
    }

    result.set(n.id, { offset: clean(mul3(offset, weight)), rotation: clean(rot) });
  });

  return result;
}

function axisGapSafe(axisGap: number | undefined, magnitude: number): number {
  return axisGap ?? Math.max(1.2, magnitude * 0.16);
}

function computeNodeHierarchyOffset(
  node: ExplodeNodeInput,
  byId: Map<string, ExplodeNodeInput>,
  children: Map<string | null, ExplodeNodeInput[]>,
  step: number,
  axis: Vec3,
  origin: Vec3,
  uAxis: Vec3,
  vAxis: Vec3,
  guard = new Set<string>(),
): Vec3 {
  if (guard.has(node.id)) return [0, 0, 0];
  guard.add(node.id);
  if (node.explicit?.hierarchical) return mul3(node.explicit.hierarchical, node.explodeWeight ?? 1);
  const parent = node.parentId ? byId.get(node.parentId) : undefined;
  const rel = sub3(node.center, parent ? parent.center : origin);
  const dir = len3(rel) > 0.8 ? norm3(rel, axis) : (() => {
    const list = children.get(parent ? parent.id : null) ?? [node];
    const slot = Math.max(0, list.findIndex((n) => n.id === node.id));
    const a = (slot / Math.max(1, list.length)) * Math.PI * 2;
    return norm3(add3(mul3(uAxis, Math.cos(a)), mul3(vAxis, Math.sin(a))), axis);
  })();
  const base = parent ? computeNodeHierarchyOffset(parent, byId, children, step, axis, origin, uAxis, vAxis, guard) : [0, 0, 0] as Vec3;
  return add3(base, mul3(dir, step * 0.85));
}
