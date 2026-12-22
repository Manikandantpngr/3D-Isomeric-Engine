import * as THREE from 'three';
import { layoutCallouts } from './calloutLayout';
import type { CalloutSpec, LabelsMode } from './types';

export interface CalloutEnginePort {
  events: { on(event: string, fn: (payload?: unknown) => void): () => void };
  projectWorldPoint(world: THREE.Vector3): { x: number; y: number; visible: boolean };
  getCalloutWorldAnchor(callout: CalloutSpec): THREE.Vector3 | null;
  isNodeVisible(nodeId: string): boolean;
  isCalloutAnchorSectioned(callout: CalloutSpec, world: THREE.Vector3): boolean;
  isCalloutOccluded(callout: CalloutSpec): boolean;
  getSelectedIds(): string[];
  getViewportSize(): { width: number; height: number };
}

interface DomEntry {
  button: HTMLButtonElement;
  numberEl: HTMLSpanElement;
  textEl: HTMLSpanElement;
  g: SVGGElement;
  poly: SVGPolylineElement;
  circle: SVGCircleElement;
  label: string;
  measuredWidth: number;
}

/**
 * Text-free 3D + accessible HTML/SVG callouts. Typography lives entirely in DOM,
 * never baked into textures, and every pin is keyboard-focusable and translatable.
 */
export class CalloutOverlay {
  readonly element: HTMLDivElement;
  readonly svg: SVGSVGElement;
  private itemsLayer: HTMLDivElement;
  private entries = new Map<string, DomEntry>();
  private mode: LabelsMode = 'key';
  private filter: string[] | null = null;
  private labelResolver: (c: CalloutSpec) => string = (c) => c.label;
  private safeInsets = { top: 112, bottom: 118 };
  private callouts: CalloutSpec[] = [];
  private onSelect: ((targetId: string, calloutId: string) => void) | undefined;
  private offs: (() => void)[] = [];

  constructor(
    private mount: HTMLElement,
    private engine: CalloutEnginePort,
    opts: { onSelect?: (targetId: string, calloutId: string) => void } = {},
  ) {
    this.onSelect = opts.onSelect;
    this.element = document.createElement('div');
    this.element.className = 'isomer-callout-overlay';
    this.element.setAttribute('aria-live', 'off');

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'isomer-callout-svg');
    this.svg.setAttribute('aria-hidden', 'true');

    this.itemsLayer = document.createElement('div');
    this.itemsLayer.className = 'isomer-callout-items';

    this.element.append(this.svg, this.itemsLayer);
    this.mount.appendChild(this.element);

    this.offs.push(
      this.engine.events.on('manifest', () => {
        this.callouts = [];
        this.refresh();
      }),
    );
  }

  setCallouts(callouts: CalloutSpec[]): void {
    this.callouts = callouts;
    this.reconcile();
    this.update();
  }

  setLabelResolver(fn: (c: CalloutSpec) => string): void {
    this.labelResolver = fn;
    for (const [id, e] of this.entries) {
      const spec = this.callouts.find((c) => c.id === id);
      if (spec) {
        e.label = fn(spec);
        e.textEl.textContent = e.label;
        e.measuredWidth = Math.max(86, e.button.offsetWidth || estimateWidth(e.label));
      }
    }
    this.update();
  }

  setMode(mode: LabelsMode): void {
    this.mode = mode;
    this.element.style.display = mode === 'off' ? 'none' : '';
    this.update();
  }

  getMode(): LabelsMode {
    return this.mode;
  }

  setFilter(ids: string[] | null): void {
    this.filter = ids;
    this.update();
  }

  setSafeInsets(insets: Partial<{ top: number; bottom: number }>): void {
    this.safeInsets = { ...this.safeInsets, ...insets };
  }

  refresh(): void {
    this.reconcile();
    this.update();
  }

  update(): void {
    if (this.mode === 'off') {
      this.svg.style.display = 'none';
      this.itemsLayer.style.display = 'none';
      return;
    }
    this.svg.style.display = '';
    this.itemsLayer.style.display = '';
    const { width, height } = this.engine.getViewportSize();
    this.svg.setAttribute('viewBox', `0 0 ${Math.max(1, width)} ${Math.max(1, height)}`);
    this.svg.setAttribute('width', String(Math.max(1, width)));
    this.svg.setAttribute('height', String(Math.max(1, height)));

    const selected = new Set(this.engine.getSelectedIds());
    const allowed = this.filter ? new Set(this.filter) : null;
    const candidates: { spec: CalloutSpec; x: number; y: number }[] = [];

    // Pass 1: visibility + text + position on model (no DOM layout reads yet):
    for (const spec of this.callouts) {
      const entry = this.entries.get(spec.id);
      if (!entry) continue;
      const modeVisible = this.mode === 'all' || (spec.key !== false && (spec.priority ?? 1) <= 6) || spec.key === true;
      const keep = modeVisible && (!allowed || allowed.has(spec.id)) && this.engine.isNodeVisible(spec.targetId);
      const world = keep ? this.engine.getCalloutWorldAnchor(spec) : null;
      if (!world || this.engine.isCalloutAnchorSectioned(spec, world) || this.engine.isCalloutOccluded(spec)) {
        entry.button.style.display = 'none';
        entry.g.style.display = 'none';
        continue;
      }
      const p = this.engine.projectWorldPoint(world);
      const inBounds = p.visible && p.x > -40 && p.x < width + 40 && p.y > -40 && p.y < height + 40;
      if (!inBounds) {
        entry.button.style.display = 'none';
        entry.g.style.display = 'none';
        continue;
      }
      const txt = this.labelResolver(spec);
      if (entry.label !== txt) {
        entry.label = txt;
        entry.textEl.textContent = txt;
        entry.button.setAttribute('aria-label', txt);
      }
      entry.button.style.width = '';
      entry.button.style.display = '';
      entry.g.style.display = '';
      candidates.push({ spec, x: p.x, y: p.y });
    }

    // Pass 2: read natural shrink-to-fit button widths once (accurate for Tamil & variable fonts):
    const widths = new Map<string, number>();
    for (const c of candidates) {
      const e = this.entries.get(c.spec.id)!;
      const w = e.button.offsetWidth || estimateWidth(c.x ? this.labelResolver(c.spec) : '');
      widths.set(c.spec.id, Math.max(84, Math.min(228, w)));
    }

    const boxes = layoutCallouts(
      candidates.map(({ spec, x, y }) => ({
        id: spec.id,
        x,
        y,
        width: widths.get(spec.id) ?? 120,
        height: 28,
        side: spec.side,
        priority: spec.priority,
      })),
      {
        width,
        height,
        topSafe: this.safeInsets.top,
        bottomSafe: this.safeInsets.bottom,
        margin: width < 560 ? 10 : 16,
        minGap: 8,
      },
    );

    const placed = new Set(boxes.map((b) => b.id));
    for (const cand of candidates) {
      if (!placed.has(cand.spec.id)) {
        const entry = this.entries.get(cand.spec.id);
        if (entry) { entry.button.style.display = 'none'; entry.g.style.display = 'none'; }
      }
    }

    for (const box of boxes) {
      const e = this.entries.get(box.id)!;
      e.button.style.width = `${(widths.get(box.id) ?? box.width).toFixed(1)}px`;
      e.button.style.transform = `translate3d(${box.boxX.toFixed(1)}px, ${box.boxY.toFixed(1)}px, 0)`;
      const isActive = selected.has(candidates.find((c) => c.spec.id === box.id)?.spec.targetId ?? '');
      e.g.classList.toggle('is-active', isActive);
      e.button.classList.toggle('is-active', isActive);
      e.poly.setAttribute('points', box.points);
      e.circle.setAttribute('cx', box.anchorX.toFixed(1));
      e.circle.setAttribute('cy', box.anchorY.toFixed(1));
    }
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.element.remove();
    this.entries.clear();
  }

  private reconcile(): void {
    const wanted = new Set(this.callouts.map((c) => c.id));
    for (const [id, e] of this.entries) {
      if (!wanted.has(id)) {
        e.button.remove();
        e.g.remove();
        this.entries.delete(id);
      }
    }
    const sorted = [...this.callouts].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
    sorted.forEach((spec, idx) => {
      if (this.entries.has(spec.id)) return;
      const num = String(idx + 1).padStart(2, '0');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'isomer-callout';
      button.dataset.calloutId = spec.id;
      button.dataset.targetId = spec.targetId;
      const numberEl = document.createElement('span');
      numberEl.className = 'isomer-callout-num';
      numberEl.textContent = num;
      const textEl = document.createElement('span');
      textEl.className = 'isomer-callout-text';
      const label = this.labelResolver(spec);
      textEl.textContent = label;
      button.append(numberEl, textEl);
      button.setAttribute('aria-label', `${num}. ${label}`);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.onSelect?.(spec.targetId, spec.id);
      });
      this.itemsLayer.appendChild(button);

      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'isomer-callout-leader');
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('r', '3.4');
      g.append(poly, circle);
      this.svg.appendChild(g);

      const measuredWidth = Math.max(86, Math.min(195, button.offsetWidth || estimateWidth(label)));
      this.entries.set(spec.id, { button, numberEl, textEl, g, poly, circle, label, measuredWidth });
    });
  }
}

function estimateWidth(text: string): number {
  return Math.min(190, 48 + text.length * 6.4);
}
