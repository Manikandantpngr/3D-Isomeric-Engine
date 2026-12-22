export interface LabelLayoutInput {
  id: string;
  x: number; // projected anchor x (px)
  y: number; // projected anchor y (px)
  width?: number;
  height?: number;
  side?: 'left' | 'right' | 'auto';
  priority?: number;
}

export interface LabelLayoutBox {
  id: string;
  side: 'left' | 'right';
  boxX: number;
  boxY: number;
  width: number;
  height: number;
  points: string;
  anchorX: number;
  anchorY: number;
}

export interface LabelLayoutOptions {
  width: number;
  height: number;
  topSafe?: number;
  bottomSafe?: number;
  margin?: number;
  minGap?: number;
  laneOffset?: number;
}

/**
 * Places projected 3D callouts in clean left/right textbook lanes with collision-free
 * vertical relaxation and orthogonal leader lines. Pure and unit-tested.
 */
export function layoutCallouts(
  items: LabelLayoutInput[],
  opts: LabelLayoutOptions,
): LabelLayoutBox[] {
  if (!items.length || opts.width < 120 || opts.height < 120) return [];
  const margin = opts.margin ?? 16;
  const minGap = opts.minGap ?? 8;
  const top = opts.topSafe ?? 112;
  const bottom = Math.max(top + 40, opts.height - (opts.bottomSafe ?? 118));

  const lanes: Record<'left' | 'right', LabelLayoutInput[]> = { left: [], right: [] };
  for (const item of items) {
    let side: 'left' | 'right';
    if (item.side === 'left' || item.side === 'right') side = item.side;
    else side = item.x < opts.width * 0.5 ? 'left' : 'right';
    lanes[side].push({ ...item });
  }

  // Rebalance crowded lanes unless side was forced.
  while (lanes.left.length > lanes.right.length + 2 && lanes.left.some((i) => i.side !== 'left')) {
    const movable = lanes.left.filter((i) => i.side !== 'left').sort((a, b) => b.x - a.x)[0];
    lanes.left.splice(lanes.left.indexOf(movable), 1);
    lanes.right.push(movable);
  }
  while (lanes.right.length > lanes.left.length + 2 && lanes.right.some((i) => i.side !== 'right')) {
    const movable = lanes.right.filter((i) => i.side !== 'right').sort((a, b) => a.x - b.x)[0];
    lanes.right.splice(lanes.right.indexOf(movable), 1);
    lanes.left.push(movable);
  }

  const boxes: LabelLayoutBox[] = [];
  const usableHeight = Math.max(1, bottom - top);

  for (const side of ['left', 'right'] as const) {
    const list = lanes[side];
    list.sort((a, b) => a.y - b.y || (a.priority ?? 9) - (b.priority ?? 9) || a.id.localeCompare(b.id));

    const avgWidth = Math.min(opts.width * 0.34, 178);
    const heights = list.map((i) => Math.min(44, i.height ?? 32));
    const maxPossible = Math.floor(usableHeight / (Math.min(...heights, 32) + minGap));
    // On very short viewports, keep highest priority labels rather than overlapping.
    let active = list;
    if (list.length * (32 + minGap) > usableHeight) {
      active = [...list]
        .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9) || a.y - b.y)
        .slice(0, Math.max(1, maxPossible))
        .sort((a, b) => a.y - b.y);
    }

    const ys = active.map((i) => Math.min(bottom - 18, Math.max(top + 18, i.y)));
    const hs = active.map((i) => Math.min(44, i.height ?? 32));

    for (let pass = 0; pass < 8; pass++) {
      for (let i = 1; i < ys.length; i++) {
        const minCenter = ys[i - 1] + hs[i - 1] / 2 + minGap + hs[i] / 2;
        if (ys[i] < minCenter) ys[i] = minCenter;
      }
      const last = ys.length - 1;
      if (last >= 0 && ys[last] + hs[last] / 2 > bottom) {
        ys[last] = bottom - hs[last] / 2;
        for (let i = last - 1; i >= 0; i--) {
          const maxCenter = ys[i + 1] - hs[i + 1] / 2 - minGap - hs[i] / 2;
          if (ys[i] > maxCenter) ys[i] = maxCenter;
        }
      }
      for (let i = 0; i < ys.length; i++) {
        if (ys[i] - hs[i] / 2 < top) ys[i] = top + hs[i] / 2;
      }
    }

    active.forEach((item, idx) => {
      const w = item.width ?? avgWidth;
      const h = hs[idx];
      const ly = Math.min(bottom, Math.max(top, ys[idx]));
      const boxX = side === 'left' ? margin : opts.width - margin - w;
      const attachX = side === 'left' ? boxX + w : boxX;
      const dir = side === 'left' ? 1 : -1;
      const elbowX = attachX + dir * 22;
      const boxY = ly - h / 2;
      boxes.push({
        id: item.id,
        side,
        boxX,
        boxY,
        width: w,
        height: h,
        points: `${item.x.toFixed(1)},${item.y.toFixed(1)} ${elbowX.toFixed(1)},${ly.toFixed(1)} ${attachX.toFixed(1)},${ly.toFixed(1)}`,
        anchorX: item.x,
        anchorY: item.y,
      });
    });
  }

  return boxes;
}
