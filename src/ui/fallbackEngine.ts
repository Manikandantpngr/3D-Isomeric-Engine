import * as THREE from 'three';
import { EventEmitter } from '../core/EventEmitter';
import { LessonDirector } from '../core/LessonDirector';
import { TelemetryBridge } from '../core/TelemetryBridge';
import { computeExplodeTargets } from '../core/explode';
import { computeSectionPlane } from '../core/helpers';
import { makeAutoCalloutSpecs } from '../core/autoCurate';
import { generateAutoLesson } from '../core/autoCurate';
import { layoutCallouts } from '../core/calloutLayout';
import { calloutText, lessonText, nodeText, type Lang } from '../core/helpers';
import type {
  AssetManifest, BudgetSpec, CalloutSpec, LabelsMode, LessonStep, MacroPreset,
  MechanismState, PerformanceSnapshot, SectionState, ExplodeMode, Vec3,
} from '../core/types';
import { t } from './i18n';

/**
 * Labeled 2D SVG HDD schematic fallback used when WebGL is unavailable or `?forceNoWebGL=1`.
 * Implements the same imperative `EngineLike` surface + `LessonDirector` + `TelemetryBridge`
 * so tree visibility, isolation, explode slider, cutaway, callouts, lessons and EN/TA switching
 * all continue working in pure HTML/SVG with zero baked texture typography.
 */
export class FallbackEngine {
  readonly events = new EventEmitter<Record<string, unknown>>();
  readonly container: HTMLElement;
  readonly telemetry: TelemetryBridge;
  readonly lesson: LessonDirector;
  manifest: AssetManifest | null = null;
  lessonSteps: LessonStep[] = [];
  private lang: Lang = 'en';

  private explodeAmount = 0;
  private explodeTarget = 0;
  private explodeMode: ExplodeMode = 'hierarchical';
  private macroPreset: MacroPreset = 'assembled';
  private cutaway: SectionState = { enabled: false, axis: 'x', position: -0.3, flipped: true, scope: 'all' };
  private manualHidden = new Set<string>();
  private isolationIds: Set<string> | null = null;
  private selectedIds: string[] = [];
  private labelMode: LabelsMode = 'key';
  private mech: MechanismState = { running: false, targetRpm: 7200, rpm: 0, seekOffset: 0, seekAuto: false, parked: false };
  private azimuth = 45;
  private elevation = 35.26438968;
  private zoom = 1;
  private quality: 'high' | 'balanced' | 'low' = 'low';
  private reducedMotion = false;
  private gridVisible = true;

  private offsets = new Map<string, { offset: Vec3; rotation: Vec3 }>();
  private ticks = new Set<(dt: number, elapsed: number) => void>();
  private timer: ReturnType<typeof setInterval>;
  private lastTime = performance.now();
  private disposed = false;

  // Root DOM pieces:
  private root: HTMLDivElement;
  private svg: SVGSVGElement;
  private layerG: SVGGElement;
  private labelsLayer: HTMLDivElement;
  private labelSvg: SVGSVGElement;
  private calloutEls = new Map<string, { btn: HTMLButtonElement; g: SVGGElement; poly: SVGPolylineElement; circle: SVGCircleElement }>();
  private dragState: { x: number; y: number; az: number; el: number } | null = null;

  constructor(options: { container: HTMLElement; locale?: string }) {
    this.container = options.container;
    this.lang = options.locale === 'ta' ? 'ta' : 'en';
    this.telemetry = new TelemetryBridge({}, { hostWindow: typeof window !== 'undefined' ? window : undefined });

    this.root = document.createElement('div');
    this.root.className = 'fallback-schematic-stage';
    this.root.innerHTML = `<div class="fallback-ribbon">2D VECTOR SCHEMATIC · WEBGL UNAVAILABLE</div>`;
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'fallback-svg');
    this.svg.setAttribute('viewBox', '0 0 1000 700');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('aria-label', 'Isometric 2D labeled schematic of a 3.5-inch hard disk drive');
    this.layerG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    this.labelSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.labelSvg.setAttribute('class', 'fallback-label-svg');
    this.labelsLayer = document.createElement('div');
    this.labelsLayer.className = 'fallback-labels-layer';
    this.root.append(this.svg, this.labelSvg, this.labelsLayer);
    this.container.appendChild(this.root);

    this.lesson = new LessonDirector(this);

    // Pan/orbit by dragging the SVG schematic:
    this.svg.addEventListener('pointerdown', (e) => {
      this.dragState = { x: e.clientX, y: e.clientY, az: this.azimuth, el: this.elevation };
    });
    window.addEventListener('pointermove', this.onWindowMove);
    window.addEventListener('pointerup', this.onWindowUp);

    this.timer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.01, (now - this.lastTime) / 1000));
      this.lastTime = now;
      const diff = this.explodeTarget - this.explodeAmount;
      this.explodeAmount = this.reducedMotion || Math.abs(diff) < 0.004 ? this.explodeTarget : this.explodeAmount + diff * 0.18;
      const rpmTarget = this.mech.running ? this.mech.targetRpm : 0;
      this.mech.rpm += (rpmTarget - this.mech.rpm) * 0.18;
      this.render2D();
      for (const fn of this.ticks) fn(dt, now / 1000);
    }, 50);
  }

  private onWindowMove = (e: PointerEvent) => {
    if (!this.dragState) return;
    this.azimuth = this.dragState.az + (e.clientX - this.dragState.x) * 0.5;
    this.elevation = Math.max(-85, Math.min(89, this.dragState.el - (e.clientY - this.dragState.y) * 0.4));
    this.render2D();
  };
  private onWindowUp = () => { this.dragState = null; };

  setLanguage(lang: Lang): void {
    this.lang = lang;
    const rib = this.root.querySelector('.fallback-ribbon');
    if (rib) rib.textContent = this.lang === 'ta' ? '2D வெக்டர் வரைபடம் · WebGL இல்லை — முழு குறிப்புகளும் இயங்கும்' : '2D VECTOR SCHEMATIC · WebGL unavailable · full lessons & labels active';
    this.reconcileCalloutButtons();
    this.render2D();
  }

  getCalloutOverlay() {
    return {
      setMode: (m: LabelsMode) => this.setLabelsMode(m, { silentTelemetry: true }),
      getMode: () => this.labelMode,
      setFilter: (_ids: string[] | null) => this.render2D(),
      setSafeInsets: () => undefined,
      refresh: () => this.render2D(),
    };
  }

  async loadManifest(input: unknown): Promise<AssetManifest> {
    const m = structuredClone(input) as AssetManifest;
    this.manifest = m;
    this.lesson.stop();
    this.manualHidden.clear();
    this.isolationIds = null;
    this.selectedIds = [];
    this.explodeAmount = 0;
    this.explodeTarget = m.initialView?.explode ?? 0;
    this.explodeMode = m.initialView?.explodeMode ?? 'hierarchical';
    this.lessonSteps = m.lesson.length ? m.lesson : generateAutoLesson(m);
    this.lesson.setSteps(this.lessonSteps);
    this.applyMacroView(m.initialView?.macro ?? 'assembled', { immediate: true, silentTelemetry: true });
    this.reconcileCalloutButtons();
    this.recomputeOffsets();
    this.render2D();
    this.events.emit('manifest', { manifest: m });
    this.events.emit('ready', { manifest: m });
    return m;
  }

  private recomputeOffsets(): void {
    if (!this.manifest) return;
    const inputs = this.manifest.nodes.map((n, i) => ({
      id: n.id,
      center: n.position ?? [0, 0, 0],
      size: [2, 1, 2] as Vec3,
      parentId: n.parentId,
      group: n.system,
      explicit: n.explode,
      explodeWeight: n.explodeWeight ?? (i % 2 ? 1 : 1),
    }));
    this.offsets = computeExplodeTargets(inputs, this.explodeMode, {
      axis: this.manifest.build.axis,
      origin: this.manifest.build.origin,
      axisGap: this.manifest.build.axisGap,
      radialSpread: this.manifest.build.radialSpread,
      hierarchyStep: this.manifest.build.hierarchyStep,
    });
  }

  applyMacroView(macro: MacroPreset, _opts: { immediate?: boolean; silentTelemetry?: boolean } = {}): void {
    this.macroPreset = macro;
    this.lesson.stop();
    this.manualHidden.clear();
    this.isolationIds = null;
    this.setCutaway({ enabled: false }, { silent: true });
    if (macro === 'assembled') { this.setExplode(0); this.calloutOverlayModeSafe('key'); }
    else if (macro === 'cutaway') {
      if (this.manifest) {
        const sec = this.manifest.section;
        this.setCutaway({ enabled: true, axis: sec.defaultAxis, position: sec.defaultPosition, flipped: sec.defaultFlipped ?? false, scope: sec.defaultScope });
        if (sec.hidePartIds?.length) this.setPartsVisible(sec.hidePartIds, false, { silent: true });
      }
      this.setExplode(0);
    } else if (macro === 'exploded') {
      this.explodeMode = 'hierarchical';
      this.setExplode(1);
    } else {
      this.explodeMode = 'radial';
      this.setExplode(1);
    }
    this.events.emit('macrochange', { preset: macro });
    this.events.emit('visibilitychange', this.getVisibilitySnapshot());
    this.render2D();
  }

  private calloutOverlayModeSafe(mode: LabelsMode): void {
    this.setLabelsMode(mode, { silentTelemetry: true });
  }

  applyLessonView(view: LessonStep['view']): void {
    this.macroPreset = view.explode === 1 ? (view.explodeMode === 'radial' ? 'radial' : 'exploded') : view.explode === 0 && !view.cutaway?.enabled ? 'assembled' : 'cutaway';
    if (view.explodeMode) this.setExplodeMode(view.explodeMode);
    if (view.explode !== undefined) this.setExplode(view.explode);
    this.setCutaway(view.cutaway ? { axis: this.manifest?.section.defaultAxis ?? 'x', position: this.manifest?.section.defaultPosition ?? 0, scope: this.manifest?.section.defaultScope ?? 'all', flipped: false, ...view.cutaway, enabled: view.cutaway.enabled ?? true } : { enabled: false });
    this.select(view.focusIds && view.focusIds.length ? view.focusIds : null);
    if (view.labelsMode) this.setLabelsMode(view.labelsMode, { silentTelemetry: true });
    if (view.mechanism) {
      this.setMechanismState({
        ...view.mechanism,
        rpm: view.mechanism.running ? view.mechanism.rpm ?? 7200 : this.mech.rpm,
      });
      if (view.mechanism.seekOffset !== undefined) this.mech.seekOffset = view.mechanism.seekOffset;
    }
    this.events.emit('macrochange', { preset: this.macroPreset });
    if (view.camera?.azimuthDeg !== undefined) this.azimuth = view.camera.azimuthDeg;
    if (view.camera?.elevationDeg !== undefined) this.elevation = view.camera.elevationDeg;
    this.render2D();
  }

  setExplode(amount: number, _opts?: { immediate?: boolean }): void {
    this.explodeTarget = Math.max(0, Math.min(1, amount));
    if (_opts?.immediate || this.reducedMotion) this.explodeAmount = this.explodeTarget;
    this.events.emit('explodechange', this.getExplodeState());
    this.render2D();
  }

  getExplodeState() {
    return { amount: this.explodeAmount, target: this.explodeTarget, mode: this.explodeMode, macro: this.macroPreset };
  }

  setExplodeMode(mode: ExplodeMode, _opts?: { recomputeFit?: boolean }): void {
    this.explodeMode = mode;
    this.recomputeOffsets();
    this.events.emit('explodechange', this.getExplodeState());
    this.render2D();
  }

  setCutaway(options: Partial<SectionState>, opts?: { silent?: boolean }): void {
    this.cutaway = { ...this.cutaway, ...options };
    if (!opts?.silent) this.events.emit('cutawaychange', { ...this.cutaway });
    this.render2D();
  }
  getCutaway(): SectionState { return { ...this.cutaway }; }

  setPartsVisible(ids: string[], visible: boolean, opts?: { silent?: boolean }): void {
    for (const id of ids) {
      if (visible) this.manualHidden.delete(id); else this.manualHidden.add(id);
    }
    if (!opts?.silent) this.events.emit('visibilitychange', this.getVisibilitySnapshot());
    this.render2D();
  }
  setPartVisible(id: string, visible: boolean): void { this.setPartsVisible([id], visible); }
  isNodeVisible(id: string): boolean { return !this.manualHidden.has(id) && (!this.isolationIds || this.isolationIds.has(id)); }

  isolateParts(ids: string[]): void {
    this.isolationIds = ids.length ? new Set(ids) : null;
    for (const id of ids) this.manualHidden.delete(id);
    if (ids.length) this.select(ids);
    this.events.emit('visibilitychange', this.getVisibilitySnapshot());
    this.render2D();
  }
  clearIsolation(): void {
    this.isolationIds = null;
    this.events.emit('visibilitychange', this.getVisibilitySnapshot());
    this.render2D();
  }
  getVisibilitySnapshot() {
    return { hiddenIds: [...this.manualHidden], isolatedIds: this.isolationIds ? [...this.isolationIds] : null };
  }

  select(ids: string[] | string | null, opts: { primaryId?: string; emit?: boolean } = {}): void {
    const arr = ids === null ? [] : typeof ids === 'string' ? [ids] : ids;
    this.selectedIds = arr.filter((x) => !this.manifest || this.manifest.nodes.some((n) => n.id === x));
    if (opts.emit !== false) this.events.emit('selectionchange', { ids: [...this.selectedIds], primaryId: opts.primaryId ?? this.selectedIds[0] ?? null });
    this.render2D();
  }
  getSelectedIds(): string[] { return [...this.selectedIds]; }
  getNodeIds(): string[] { return this.manifest ? this.manifest.nodes.map((n) => n.id) : []; }
  getNodeRecordPublic(id: string) {
    const n = this.manifest?.nodes.find((x) => x.id === id);
    return n ? { node: n, visible: this.isNodeVisible(id) } : null;
  }

  setCameraPreset(name: string, _opts?: { immediate?: boolean; fit?: boolean }): void {
    if (name === 'top') { this.azimuth = 0; this.elevation = 89; }
    else if (name === 'front') { this.azimuth = 0; this.elevation = 2; }
    else if (name === 'right') { this.azimuth = 90; this.elevation = 2; }
    else { this.azimuth = 45; this.elevation = 35.26438968; }
    this.events.emit('camerachange', this.getCameraAngles());
    this.render2D();
  }
  fitToParts(_ids?: string[], _opts?: { margin?: number }): void { this.zoom = 1; this.render2D(); }
  getCameraAngles() {
    return { azimuthDeg: this.azimuth, elevationDeg: this.elevation, isTrueIsometric: Math.abs(this.elevation - 35.2644) < 0.6 };
  }
  orbitTo(opts: { azimuthDeg?: number; elevationDeg?: number }) {
    if (opts.azimuthDeg !== undefined) this.azimuth = opts.azimuthDeg;
    if (opts.elevationDeg !== undefined) this.elevation = opts.elevationDeg;
    this.events.emit('camerachange', this.getCameraAngles());
    this.render2D();
  }
  getCameraZoom(): number { return this.zoom; }
  setCameraZoom(z: number): void { this.zoom = Math.max(0.4, Math.min(3, z)); this.render2D(); }
  setGridVisible(v: boolean): void { this.gridVisible = v; this.render2D(); }
  getGridVisible(): boolean { return this.gridVisible; }

  regenerateCallouts(): CalloutSpec[] {
    if (!this.manifest) return [];
    const anchors = this.manifest.nodes.map((n) => ({ nodeId: n.id, local: [0, 0.5, 0] as [number, number, number] }));
    this.manifest.callouts = makeAutoCalloutSpecs(this.manifest, anchors);
    this.reconcileCalloutButtons();
    this.render2D();
    return this.manifest.callouts;
  }

  regenerateLesson(): LessonStep[] {
    if (!this.manifest) return [];
    this.lessonSteps = generateAutoLesson(this.manifest);
    this.lesson.setSteps(this.lessonSteps);
    this.events.emit('manifest', { manifest: this.manifest });
    this.render2D();
    return this.lessonSteps;
  }

  getLanguage(): 'en' | 'ta' { return this.lang; }

  getNodeLocalToWorld(nodeId: string, local: Vec3): THREE.Vector3 | null {
    const n = this.manifest?.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const [wx, wy, wz] = this.nodeWorld(n);
    return new THREE.Vector3(wx + local[0], wy + local[1], wz + local[2]);
  }
  getNodeGroupWorldPosition(nodeId: string): THREE.Vector3 | null {
    return this.getNodeLocalToWorld(nodeId, [0, 0, 0]);
  }

  setLabelsMode(mode: LabelsMode, _opts?: { silentTelemetry?: boolean }): void {
    this.labelMode = mode;
    this.events.emit('labelschange', { mode });
    this.render2D();
  }
  getLabelsMode(): LabelsMode { return this.labelMode; }

  getMechanismState(): MechanismState { return { ...this.mech, rpm: Math.round(this.mech.rpm) }; }
  setMechanismState(next: Partial<MechanismState>): void {
    this.mech = { ...this.mech, ...next };
    if (next.seekOffset !== undefined) this.mech.seekOffset = next.seekOffset;
    this.events.emit('mechanismchange', this.getMechanismState());
    this.render2D();
  }
  toggleSimulation(): void {
    this.setMechanismState({ running: !this.mech.running, targetRpm: this.mech.targetRpm || 7200 });
  }

  getPerformanceSnapshot(): PerformanceSnapshot {
    return { fps: 60, frameTimeMs: 16.7, triangles: 0, drawCalls: 0, geometries: 0, textureCount: 0, textureMemoryMB: 0, shadowMemoryMB: 0, budgetOk: true, pixelRatio: 1 };
  }
  getBudgets(): BudgetSpec {
    return this.manifest?.budget ?? { maxTriangles: 180000, maxDrawCalls: 420, maxTextureMemoryMB: 64, maxTextureSize: 1024 };
  }
  runDiagnostics() {
    return [
      { id: 'webgl', label: 'WebGL2 context', status: 'warn' as const, detail: 'WebGL unavailable — running labeled 2D SVG schematic fallback with full manifest data.' },
      { id: 'manifest', label: 'Manifest validation', status: 'pass' as const, detail: `${this.manifest?.nodes.length ?? 0} nodes and ${this.lessonSteps.length} lesson steps loaded.` },
      { id: 'labels', label: 'Accessible HTML callouts', status: 'pass' as const, detail: 'Callouts render as keyboard-focusable HTML buttons with SVG leaders.' },
    ];
  }
  capturePlatePng(): string {
    const data = new XMLSerializer().serializeToString(this.svg);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
  }
  setQuality(mode: 'high' | 'balanced' | 'low'): void { this.quality = mode; this.events.emit('qualitychange', { mode }); }
  getQuality(): 'high' | 'balanced' | 'low' { return this.quality; }
  setReducedMotion(enabled: boolean): void { this.reducedMotion = enabled; }
  getReducedMotion(): boolean { return this.reducedMotion; }
  resize(): void { this.render2D(); }
  getViewportSize(): { width: number; height: number } {
    const r = this.container.getBoundingClientRect();
    return { width: r.width || 900, height: r.height || 650 };
  }
  addTick(fn: (dt: number, elapsed: number) => void): () => void {
    this.ticks.add(fn);
    return () => this.ticks.delete(fn);
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.lesson.dispose();
    this.telemetry.dispose();
    window.removeEventListener('pointermove', this.onWindowMove);
    window.removeEventListener('pointerup', this.onWindowUp);
    this.root.remove();
    this.events.removeAllListeners();
  }

  // -------------------------------------------------------------------------
  // 2D schematic rendering (text-free SVG shapes + accessible HTML buttons)
  // -------------------------------------------------------------------------

  private iso = (x: number, y: number, z: number): { x: number; y: number; depth: number } => {
    const az = (this.azimuth * Math.PI) / 180;
    const el = (this.elevation * Math.PI) / 180;
    const u = x * Math.cos(az) - z * Math.sin(az);
    const v = -x * Math.sin(az) * Math.sin(el) + y * Math.cos(el) - z * Math.cos(az) * Math.sin(el);
    const depth = x * Math.sin(az) + y * Math.sin(el) * 0.2 + z * Math.cos(az);
    return { x: 500 + u * 21 * this.zoom, y: 385 - v * 21 * this.zoom, depth };
  };

  private nodeWorld(n: { id: string; position?: Vec3 }): Vec3 {
    const p = n.position ?? [0, 0, 0];
    const off = this.offsets.get(n.id)?.offset ?? [0, 0, 0];
    return [p[0] + off[0] * this.explodeAmount, p[1] + off[1] * this.explodeAmount, p[2] + off[2] * this.explodeAmount];
  }

  private nodeCenter2D(n: { id: string; position?: Vec3; builder: string }): { x: number; y: number } {
    const [wx, wy, wz] = this.nodeWorld(n);
    // Offset center by approximate local half-height for flat parts:
    let cy = wy;
    if (n.builder === 'hdd/platter') cy = wy;
    const p = this.iso(wx, cy, wz);
    return { x: p.x, y: p.y };
  }

  private isSelected(id: string): boolean { return this.selectedIds.includes(id); }

  private render2D(): void {
    if (this.disposed || !this.manifest) return;
    const m = this.manifest;
    const ns = 'http://www.w3.org/2000/svg';
    const defs = `<defs>
      <linearGradient id="fbrAlu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c7d0db"/><stop offset="1" stop-color="#8c98a7"/></linearGradient>
      <linearGradient id="fbrWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a5b0be"/><stop offset="1" stop-color="#7d8896"/></linearGradient>
      <radialGradient id="fbrPlat" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ffffff"/><stop offset="0.45" stop-color="#d9e4f2"/><stop offset="0.8" stop-color="#aebfd5"/><stop offset="1" stop-color="#eef4fc"/></radialGradient>
    </defs>`;

    const drawItems: { depth: number; html: string }[] = [];
    const baseNodes = m.nodes;
    // Group box centers per system to give generic models boxes too.
    for (const n of baseNodes) {
      if (!this.isNodeVisible(n.id)) continue;
      const [wx, wy, wz] = this.nodeWorld(n);
      const sel = this.isSelected(n.id);
      const stroke = sel ? '#e8623a' : '#334155';
      const sw = sel ? 2.8 : 1.1;
      let shapes = '';

      const isoPoly = (w: number, h: number, d: number, ox: number, oy: number, oz: number, topFill: string, leftFill: string, rightFill: string): string => {
        // oy is center Y of solid; h thickness; returns visible faces sorted by depth.
        const hw = w / 2, hd = d / 2, yTop = oy + h / 2, yBot = oy - h / 2;
        const c = (ix: number, iy: number, iz: number) =>
          this.iso(ox + (ix ? hw : -hw), iy ? yTop : yBot, oz + (iz ? hd : -hd));
        const poly = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const dirAz = (this.azimuth * Math.PI) / 180, dirEl = (this.elevation * Math.PI) / 180;
        const camDir = new THREE.Vector3(Math.sin(dirAz) * Math.cos(dirEl), Math.sin(dirEl), Math.cos(dirAz) * Math.cos(dirEl));
        const faces: { normal: THREE.Vector3; pts: { x: number; y: number }[]; fill: string }[] = [
          { normal: new THREE.Vector3(0, 1, 0), pts: [c(0,1,0), c(1,1,0), c(1,1,1), c(0,1,1)], fill: topFill },
          { normal: new THREE.Vector3(1, 0, 0), pts: [c(1,1,0), c(1,1,1), c(1,0,1), c(1,0,0)], fill: rightFill },
          { normal: new THREE.Vector3(-1, 0, 0), pts: [c(0,1,1), c(0,1,0), c(0,0,0), c(0,0,1)], fill: leftFill },
          { normal: new THREE.Vector3(0, 0, 1), pts: [c(0,1,1), c(1,1,1), c(1,0,1), c(0,0,1)], fill: rightFill },
          { normal: new THREE.Vector3(0, 0, -1), pts: [c(1,1,0), c(0,1,0), c(0,0,0), c(1,0,0)], fill: leftFill },
        ];
        return faces
          .filter((f) => f.normal.dot(camDir) > 0.001)
          .map((f) => `<polygon points="${poly(f.pts)}" fill="${f.fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`)
          .join('');
      };

      if (n.builder === 'hdd/platter') {
        const p = this.iso(wx, wy, wz);
        const elSin = Math.sin((this.elevation * Math.PI) / 180);
        const elCos = Math.cos((this.elevation * Math.PI) / 180);
        const rrx = 4.3 * 21 * Math.sqrt(elCos * elCos + elSin * elSin * 0.5) * this.zoom;
        const ry = Math.max(7, 4.3 * 21 * Math.max(0.14, elSin) * this.zoom);
        shapes = `<ellipse cx="${p.x.toFixed(1)}" cy="${(p.y + 2).toFixed(1)}" rx="${(rrx * 0.96).toFixed(1)}" ry="${ry.toFixed(1)}" fill="#9aa9bd" stroke="${stroke}" stroke-width="${sw}"/>
          <ellipse cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${(rrx * 0.96).toFixed(1)}" ry="${ry.toFixed(1)}" fill="url(#fbrPlat)" stroke="${stroke}" stroke-width="${sw}"/>
          <ellipse cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${(rrx * 0.72).toFixed(1)}" ry="${(ry * 0.72).toFixed(1)}" fill="none" stroke="#b6c4d8" stroke-width="1" opacity="0.8"/>
          <ellipse cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${(rrx * 0.52).toFixed(1)}" ry="${(ry * 0.52).toFixed(1)}" fill="none" stroke="#b6c4d8" stroke-width="1" opacity="0.7"/>
          <ellipse cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${(rrx * 0.26).toFixed(1)}" ry="${(ry * 0.26).toFixed(1)}" fill="#d6dee9" stroke="${stroke}" stroke-width="1.2"/>`;
      } else if (n.builder === 'hdd/topCover') {
        const [gx, gy, gz] = this.nodeWorld(n);
        shapes = isoPoly(10.1, 0.3, 14.6, gx, gy + 0.2, gz, 'rgba(214, 223, 234, 0.32)', 'rgba(150, 163, 180, 0.28)', 'rgba(140, 153, 170, 0.28)');
      } else if (n.builder === 'hdd/baseCasting') {
        const pCenter = this.iso(wx, wy + 0.2, wz);
        void pCenter;
        shapes = isoPoly(10.16, 2.3, 14.7, wx, wy + 1.2, wz, 'rgba(148, 163, 184, 0.2)', 'url(#fbrWall)', 'url(#fbrAlu)');
      } else if (n.builder === 'hdd/actuatorArms') {
        // Project local arm along base angle + seekOffset from group origin:
        const baseAng = m.simulation?.baseSeekAngle ?? 2.158;
        const theta = baseAng + (this.mech.seekOffset ?? 0);
        const lx = 3.46 * Math.cos(theta);
        const lz = -3.46 * Math.sin(theta);
        const tipX = wx + lx, tipZ = wz + lz;
        const pivot = this.iso(wx, wy + 1.5, wz);
        const tip = this.iso(tipX, wy + 1.6, tipZ);
        const dx = tip.x - pivot.x, dy = tip.y - pivot.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len * 15, ny = dx / len * 15;
        shapes = `<polygon points="${pivot.x + nx},${pivot.y + ny} ${tip.x + nx * 0.35},${tip.y + ny * 0.35} ${tip.x - nx * 0.35},${tip.y - ny * 0.35} ${pivot.x - nx},${pivot.y - ny}" fill="#dde5ef" stroke="${stroke}" stroke-width="${sw}"/>
          <rect x="${tip.x - 8}" y="${tip.y - 5}" width="16" height="10" rx="2" fill="#222b38" stroke="${stroke}"/>`;
      } else if (n.builder === 'hdd/voiceCoil' || n.builder === 'hdd/magnetYoke' || n.builder === 'hdd/upperMagnet') {
        const baseAng = m.simulation?.baseSeekAngle ?? 2.158;
        const theta = baseAng + (n.builder === 'hdd/voiceCoil' ? this.mech.seekOffset : 0);
        const lx = -1.48 * Math.cos(theta), lz = 1.48 * Math.sin(theta);
        const c = this.iso(wx + lx, wy + 1.4, wz + lz);
        const color = n.builder === 'hdd/voiceCoil' ? '#dc7b38' : '#475569';
        shapes = `<ellipse cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" rx="34" ry="22" fill="${color}" stroke="${stroke}" stroke-width="${sw}" opacity="0.92"/>
          <ellipse cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" rx="16" ry="10" fill="#f5f2eb" stroke="${stroke}" stroke-width="1"/>`;
      } else if (n.builder === 'hdd/logicPcb') {
        shapes = isoPoly(9.4, 0.18, 12.8, wx, wy, wz + 0.45, '#13745d', '#0b4a3d', '#0f5c4b') +
          `<rect x="${this.iso(wx + 1.2, wy + 0.2, wz + 1.2).x - 16}" y="${this.iso(wx + 1.2, wy + 0.2, wz + 1.2).y - 10}" width="32" height="20" rx="3" fill="#232b38" stroke="${stroke}"/>`;
      } else {
        const p = this.iso(wx, wy, wz);
        const col = m.materials[n.material]?.color || '#b7793e';
        shapes = `<rect x="${(p.x - 30).toFixed(1)}" y="${(p.y - 16).toFixed(1)}" width="60" height="32" rx="8" fill="${col}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      drawItems.push({ depth: this.iso(wx, wy, wz).depth, html: `<g class="fallback-part ${sel ? 'is-selected' : ''}" data-node-id="${n.id}" style="cursor:pointer">${shapes}</g>` });
    }

    // Sort by camera depth (farther first = negative to positive depth relative to camera direction).
    drawItems.sort((a, b) => a.depth - b.depth);

    // Cutaway clip polygon (kept half of bounding box clipped by section plane).
    let defsExtra = '';
    if (this.cutaway.enabled) {
      const plane = computeSectionPlane(this.cutaway.axis, this.cutaway.position, this.cutaway.flipped);
      // Build half-box polygon on the KEPT side of plane (distance >= 0) by intersecting big cube box.
      const keptPoly = convexHull2D(clipPointsByHalfSpace(plane, (x, y, z) => this.iso(x, y, z)));
      if (keptPoly.length >= 3) {
        const ptStr = keptPoly.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        defsExtra = `<clipPath id="fbrClip"><polygon points="${ptStr}"/></clipPath>`;
      }
      // Draw faint hatched outline line of plane across screen:
      const p1 = this.iso(-30, this.cutaway.position, -30);
      void p1;
    }
    const itemsMarkup = this.cutaway.enabled ? `<g clip-path="url(#fbrClip)">${drawItems.map((i) => i.html).join('')}</g>` : drawItems.map((i) => i.html).join('');

    const orientLabel = this.getCameraAngles().isTrueIsometric ? 'TRUE ISOMETRIC · 2D' : '2D PROJECTION';
    this.svg.innerHTML = `${defs}${defsExtra}<g transform="translate(0,6)"><ellipse cx="500" cy="490" rx="230" ry="54" fill="rgba(40,55,75,0.09)"/>${itemsMarkup}</g>`;
    this.svg.dataset.orient = orientLabel;

    this.renderCallouts();
    this.renderSectionHint();
  }

  private renderSectionHint(): void {
    let line = this.svg.querySelector('#fbrSectionLine') as SVGLineElement | null;
    if (!this.cutaway.enabled) { line?.remove(); return; }
    if (!line) {
      line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('id', 'fbrSectionLine');
      line.setAttribute('stroke', '#e8623a');
      line.setAttribute('stroke-dasharray', '6 5');
      line.setAttribute('stroke-width', '2');
      this.svg.appendChild(line);
    }
    const pos = this.cutaway.position;
    const a = this.cutaway.axis;
    const pA = a === 'x' ? this.iso(pos, 0.4, -7) : a === 'z' ? this.iso(0, 0.4, pos) : this.iso(pos * 0.7, 0.4, pos * 0.7);
    const pB = a === 'x' ? this.iso(pos, 4.2, 7) : a === 'z' ? this.iso(0, 4.2, pos) : this.iso(-pos * 0.7, 4.2, -pos * 0.7);
    line.setAttribute('x1', String(pA.x)); line.setAttribute('y1', String(pA.y));
    line.setAttribute('x2', String(pB.x)); line.setAttribute('y2', String(pB.y));
  }

  private reconcileCalloutButtons(): void {
    if (!this.manifest) return;
    const want = new Set(this.manifest.callouts.map((c) => c.id));
    for (const [id, rec] of this.calloutEls) {
      if (!want.has(id)) { rec.btn.remove(); rec.g.remove(); this.calloutEls.delete(id); }
    }
    for (const c of this.manifest.callouts) {
      if (this.calloutEls.has(c.id)) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'isomer-callout';
      btn.dataset.calloutId = c.id;
      btn.dataset.targetId = c.targetId;
      btn.innerHTML = `<span class="isomer-callout-num"></span><span class="isomer-callout-text"></span>`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.select(c.targetId, { primaryId: c.targetId });
        this.events.emit('calloutselect', { targetId: c.targetId, calloutId: c.id });
      });
      this.labelsLayer.appendChild(btn);
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'isomer-callout-leader');
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('r', '3.4');
      g.append(poly, circle);
      this.labelSvg.appendChild(g);
      this.calloutEls.set(c.id, { btn, g, poly, circle });
    }
    // Event delegation for clicking schematic vector parts too:
    if (!this.svg.dataset.delegated) {
      this.svg.dataset.delegated = '1';
      this.svg.addEventListener('click', (ev) => {
        const el = (ev.target as Element).closest?.('[data-node-id]') as SVGGElement | null;
        if (el?.dataset.nodeId) this.select(el.dataset.nodeId);
      });
    }
  }

  private renderCallouts(): void {
    if (!this.manifest) return;
    this.reconcileCalloutButtons();
    const { width, height } = this.getViewportSize();
    const scale = Math.min(width / 1000, height / 700);
    const ox = (width - 1000 * scale) * 0.5;
    const oy = (height - 700 * scale) * 0.5;
    this.labelSvg.setAttribute('viewBox', `0 0 ${Math.max(1, width)} ${Math.max(1, height)}`);
    this.labelSvg.setAttribute('width', String(Math.max(1, width)));
    this.labelSvg.setAttribute('height', String(Math.max(1, height)));

    const cands: { spec: CalloutSpec; x: number; y: number; rec: { btn: HTMLButtonElement; g: SVGGElement } }[] = [];
    for (const c of this.manifest.callouts) {
      const rec = this.calloutEls.get(c.id)!;
      const modeVis = this.labelMode === 'all' || c.key !== false;
      if (this.labelMode === 'off' || !modeVis || !this.isNodeVisible(c.targetId)) {
        rec.btn.style.display = 'none'; rec.g.style.display = 'none'; continue;
      }
      const node = this.manifest.nodes.find((n) => n.id === c.targetId);
      if (!node) { rec.btn.style.display = 'none'; rec.g.style.display = 'none'; continue; }
      const nw = this.nodeWorld(node);
      const ax = nw[0] + c.anchor[0] * 0.35;
      const ay = nw[1] + c.anchor[1] * 0.6 + (node.builder === 'hdd/platter' ? 0 : 0.5);
      const az = nw[2] + c.anchor[2] * 0.35;
      const p = this.iso(ax, ay, az);
      const px = p.x * scale + ox, py = p.y * scale + oy;
      if (px < -30 || px > width + 30 || py < -30 || py > height + 30) {
        rec.btn.style.display = 'none'; rec.g.style.display = 'none'; continue;
      }
      const label = calloutText(c, this.lang);
      (rec.btn.querySelector('.isomer-callout-num') as HTMLElement).textContent = String(c.priority ?? 1).padStart(2, '0').slice(-2);
      (rec.btn.querySelector('.isomer-callout-text') as HTMLElement).textContent = label;
      rec.btn.setAttribute('aria-label', label);
      rec.btn.lang = this.lang === 'ta' ? 'ta' : 'en';
      rec.btn.style.width = '';
      rec.btn.style.display = '';
      rec.g.style.display = '';
      cands.push({ spec: c, x: px, y: py, rec });
    }

    const widths = new Map<string, number>();
    for (const c of cands) widths.set(c.spec.id, Math.max(86, Math.min(228, c.rec.btn.offsetWidth || 120)));

    const boxes = layoutCallouts(cands.map((c) => ({
      id: c.spec.id,
      x: c.x,
      y: c.y,
      width: widths.get(c.spec.id)!,
      height: 28,
      side: c.spec.side ?? 'auto',
      priority: c.spec.priority ?? 5,
    })), { width, height, topSafe: 118, bottomSafe: 130, margin: width < 560 ? 10 : 16, minGap: 8 });

    const placed = new Set(boxes.map((b) => b.id));
    for (const c of cands) {
      if (!placed.has(c.spec.id)) { c.rec.btn.style.display = 'none'; c.rec.g.style.display = 'none'; }
    }
    for (const b of boxes) {
      const spec = cands.find((c) => c.spec.id === b.id)!.spec;
      const rec = this.calloutEls.get(b.id)!;
      const sel = this.isSelected(spec.targetId);
      rec.btn.style.width = `${(widths.get(b.id) ?? b.width).toFixed(1)}px`;
      rec.btn.style.transform = `translate3d(${b.boxX.toFixed(1)}px, ${b.boxY.toFixed(1)}px, 0)`;
      rec.btn.classList.toggle('is-active', sel);
      rec.g.classList.toggle('is-active', sel);
      rec.poly.setAttribute('points', b.points);
      rec.circle.setAttribute('cx', b.anchorX.toFixed(1));
      rec.circle.setAttribute('cy', b.anchorY.toFixed(1));
    }
    void lessonText; void nodeText; void t;
  }
}

function clipPointsByHalfSpace(plane: THREE.Plane, project: (x: number, y: number, z: number) => { x: number; y: number }): { x: number; y: number }[] {
  const boxMin = [-24, -5, -24], boxMax = [24, 9, 24];
  const corners: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    corners.push(new THREE.Vector3(i & 1 ? boxMax[0] : boxMin[0], i & 2 ? boxMax[1] : boxMin[1], i & 4 ? boxMax[2] : boxMin[2]));
  }
  const kept = corners.filter((c) => plane.distanceToPoint(c) >= 0);
  for (let i = 0; i < 8; i++) {
    for (let j = i + 1; j < 8; j++) {
      let diff = 0;
      for (let b = 0; b < 3; b++) if ((i >> b & 1) !== (j >> b & 1)) diff++;
      if (diff !== 1) continue;
      const a = corners[i], b = corners[j];
      const da = plane.distanceToPoint(a), db = plane.distanceToPoint(b);
      if ((da > 0 && db < 0) || (da < 0 && db > 0)) kept.push(a.clone().lerp(b, da / (da - db)));
    }
  }
  return kept.map((p) => project(p.x, p.y, p.z));
}

function convexHull2D(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const sorted = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: { x: number; y: number }[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return [...lower, ...upper];
}
