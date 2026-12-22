import { IsomerEngine } from '../core/IsomerEngine';
import { FallbackEngine } from '../ui/fallbackEngine';
import type { AssetManifest, MacroPreset } from '../core/types';
import type { Lang } from '../core/helpers';

const CE_STYLES = `
isomer-viewer {
  display: block;
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 420px;
  overflow: hidden;
  border-radius: 14px;
  background: #f3f2ee;
  contain: layout style;
}
isomer-viewer .isomer-ce-mount {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
isomer-viewer .isomer-ce-status {
  position: absolute;
  left: 14px;
  bottom: 14px;
  padding: 6px 10px;
  font: 500 12px/1.4 system-ui, -apple-system, sans-serif;
  color: #3b4a60;
  background: rgba(255,255,255,0.88);
  border: 1px solid rgba(30,45,70,0.12);
  border-radius: 8px;
  pointer-events: none;
  z-index: 5;
}
isomer-viewer .isomer-ce-status:empty { display: none; }

isomer-viewer .isomer-callout-overlay { position: absolute; inset: 0; pointer-events: none; }
isomer-viewer .isomer-callout-svg { position: absolute; inset: 0; pointer-events: none; overflow: visible; }
isomer-viewer .isomer-callout-leader polyline { fill: none; stroke: rgba(45, 61, 82, 0.52); stroke-width: 1.2px; stroke-linejoin: round; stroke-linecap: round; filter: drop-shadow(0 0 1.5px rgba(255,255,255,0.95)); }
isomer-viewer .isomer-callout-leader circle { fill: #fff; stroke: #f0643b; stroke-width: 2px; }
isomer-viewer .isomer-callout-leader.is-active polyline { stroke: #e85d35; stroke-width: 1.8px; }
isomer-viewer .isomer-callout-leader.is-active circle { fill: #e85d35; stroke: #fff; }
isomer-viewer .isomer-callout {
  position: absolute; top: 0; left: 0; pointer-events: auto; display: flex; align-items: center; gap: 6px;
  height: 28px; padding: 0 10px 0 5px; border-radius: 8px; border: 1px solid rgba(26,40,60,0.15);
  background: rgba(255,255,255,0.95); box-shadow: 0 3px 11px rgba(19,34,56,0.11); color: #1d2b3f;
  font-family: 'Manrope', 'Noto Sans Tamil', system-ui, -apple-system, sans-serif; font-size: 11px; font-weight: 650; white-space: nowrap; cursor: pointer;
}
isomer-viewer .isomer-callout:hover { border-color: #ef845f; background: #fff; }
isomer-viewer .isomer-callout.is-active { background: #14253b; border-color: #14253b; color: #fff; }
isomer-viewer .isomer-callout-num { display: inline-flex; align-items: center; justify-content: center; height: 18px; min-width: 23px; padding: 0 4px; border-radius: 5px; background: #f3efe9; color: #d6532e; font-size: 9px; font-weight: 700; }
isomer-viewer .isomer-callout.is-active .isomer-callout-num { background: #f0643b; color: #fff; }
`;

/**
 * `<isomer-viewer>` — embeddable, framework-free custom element.
 * Light DOM (renders into its own child container inside the element), exposes:
 * - `.manifest` property (object or JSON string)
 * - `src` attribute (fetches manifest JSON from URL; aborts cleanly on disconnect)
 * - `setMacro('assembled' | 'cutaway' | 'exploded' | 'radial')`, `setLanguage('en'|'ta')`
 * - Events: `isomer-ready`, `isomer-error`, `isomer-selection`, `isomer-lesson`
 * Full cleanup on `disconnectedCallback` so repeated mounting never leaks WebGL contexts.
 */
export class IsomerViewerElement extends HTMLElement {
  static readonly observedAttributes = ['src', 'lang'];

  private styleEl: HTMLStyleElement | null = null;
  private mount: HTMLDivElement;
  private status: HTMLDivElement;
  private engineInstance: IsomerEngine | FallbackEngine | null = null;
  private manifestProp: unknown = null;
  private booted = false;
  private loading = false;
  private pendingManifest: AssetManifest | null = null;
  private abortControllers: AbortController[] = [];
  private resizeObs: ResizeObserver | null = null;
  private eventUnsubs: (() => void)[] = [];
  private langValue: Lang = 'en';
  private pendingMacro: MacroPreset | null = null;

  constructor() {
    super();
    this.mount = document.createElement('div');
    this.mount.className = 'isomer-ce-mount';
    this.status = document.createElement('div');
    this.status.className = 'isomer-ce-status';
  }

  connectedCallback(): void {
    this.langValue = this.getAttribute('lang') === 'ta' ? 'ta' : 'en';
    if (!this.styleEl) {
      this.styleEl = document.createElement('style');
      this.styleEl.textContent = CE_STYLES;
    }
    if (!this.styleEl.parentNode) this.insertBefore(this.styleEl, this.firstChild);
    if (!this.mount.parentNode) {
      this.append(this.mount, this.status);
    }
    this.ensureBooted().catch((err) => this.reportError(err));
  }

  disconnectedCallback(): void {
    for (const c of this.abortControllers) c.abort();
    this.abortControllers = [];
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    for (const u of this.eventUnsubs) u();
    this.eventUnsubs = [];
    if (this.engineInstance) {
      try { this.engineInstance.dispose(); } catch { /* already torn down */ }
      this.engineInstance = null;
    }
    this.mount.replaceChildren();
    this.booted = false;
    this.loading = false;
  }

  attributeChangedCallback(name: string, oldVal: string | null, newVal: string | null): void {
    if (oldVal === newVal) return;
    if (name === 'lang') {
      this.setLanguage(newVal === 'ta' ? 'ta' : 'en');
    } else if (name === 'src' && this.isConnected) {
      void this.loadFromSrc(newVal || '');
    }
  }

  get manifest(): unknown {
    return this.manifestProp ?? this.engineInstance?.manifest ?? null;
  }

  set manifest(value: unknown) {
    this.manifestProp = value;
    this.pendingManifest = this.parseManifestInput(value);
    if (this.isConnected) {
      void this.loadData(this.pendingManifest ?? this.manifestProp);
    }
  }

  get engine(): IsomerEngine | FallbackEngine | null {
    return this.engineInstance;
  }

  private parseManifestInput(val: unknown): AssetManifest | null {
    if (!val) return null;
    if (typeof val === 'string') {
      const s = val.trim();
      if (!s.startsWith('{')) return null; // could be URL string
      try { return JSON.parse(s) as AssetManifest; } catch { return null; }
    }
    if (typeof val === 'object') return val as AssetManifest;
    return null;
  }

  private async ensureBooted(): Promise<void> {
    if (this.booted && this.engineInstance) {
      await this.loadData(this.pendingManifest ?? this.manifestProp);
      if (!this.manifestProp && this.getAttribute('src')) await this.loadFromSrc(this.getAttribute('src')!);
      this.applyPendingPreferences();
      return;
    }
    this.status.textContent = 'Initializing Isomer viewer…';

    const mountStage = this.mount;
    const params = new URLSearchParams(location.search);
    const force2D = params.get('forceNoWebGL') === '1';

    let engine: IsomerEngine | FallbackEngine;
    if (force2D) {
      engine = new FallbackEngine({ container: mountStage, locale: this.langValue });
    } else {
      try {
        engine = new IsomerEngine({
          container: mountStage,
          backgroundColor: '#f3f2ee',
          locale: this.langValue,
        });
      } catch (err) {
        console.warn('[isomer-viewer] WebGL unavailable, using 2D schematic:', err);
        engine = new FallbackEngine({ container: mountStage, locale: this.langValue });
      }
    }

    this.engineInstance = engine;
    this.booted = true;
    this.status.textContent = '';
    this.resizeObs = new ResizeObserver(() => {
      if (this.isConnected) engine.resize();
    });
    this.resizeObs.observe(this);

    this.eventUnsubs.push(engine.events.on('selectionchange', (payload) => {
      this.dispatchEvent(new CustomEvent('isomer-selection', { detail: payload }));
    }));
    this.eventUnsubs.push(engine.events.on('lessonchange', (payload) => {
      this.dispatchEvent(new CustomEvent('isomer-lesson', { detail: payload }));
    }));

    // Apply anything assigned before connection or while booting:
    if (this.manifestProp != null || this.pendingManifest) {
      await this.loadData(this.pendingManifest ?? this.manifestProp);
    } else if (this.getAttribute('src')) {
      await this.loadFromSrc(this.getAttribute('src')!);
    } else {
      this.status.textContent = '';
    }
    this.applyPendingPreferences();
  }

  private async loadData(input: unknown): Promise<void> {
    if (!input || !this.engineInstance) return;
    let obj: unknown = input;
    if (typeof input === 'string') {
      const trimmed = input.trim();
      if (trimmed.startsWith('{')) obj = JSON.parse(trimmed);
      else { await this.loadFromSrc(trimmed); return; }
    }
    const eng = this.engineInstance;
    this.loading = true;
    try {
      const m = await eng.loadManifest(obj);
      if (this.engineInstance !== eng) return;
      eng.setLanguage(this.langValue);
      this.status.textContent = '';
      if (this.isConnected) {
        this.dispatchEvent(new CustomEvent('isomer-ready', { detail: { manifest: m } }));
      }
    } finally {
      if (this.engineInstance === eng) this.loading = false;
    }
  }

  private async loadFromSrc(url: string): Promise<void> {
    if (!this.engineInstance || !this.isConnected) return;
    const absUrl = new URL(url, document.baseURI).href;
    const controller = new AbortController();
    this.abortControllers.push(controller);
    this.status.textContent = 'Loading manifest…';
    try {
      const res = await fetch(absUrl, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} while fetching ${url}`);
      const json = await res.json();
      if (controller.signal.aborted || !this.engineInstance) return;
      await this.loadData(json);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.reportError(err);
    } finally {
      this.abortControllers = this.abortControllers.filter((c) => c !== controller);
    }
  }

  private reportError(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.status.textContent = message;
    this.dispatchEvent(new CustomEvent('isomer-error', { detail: { message } }));
  }

  private applyPendingPreferences(): void {
    if (!this.engineInstance) return;
    this.engineInstance.setLanguage(this.langValue);
    if (this.pendingMacro) {
      const pm = this.pendingMacro;
      this.pendingMacro = null;
      this.engineInstance.applyMacroView(pm, { immediate: true });
    }
  }

  setMacro(macro: MacroPreset): void {
    this.pendingMacro = macro;
    this.engineInstance?.applyMacroView(macro);
  }

  setLanguage(lang: Lang): void {
    const next: Lang = lang === 'ta' ? 'ta' : 'en';
    this.langValue = next;
    if (this.getAttribute('lang') !== next) this.setAttribute('lang', next);
    this.engineInstance?.setLanguage(next);
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('isomer-viewer')) {
  customElements.define('isomer-viewer', IsomerViewerElement);
}
