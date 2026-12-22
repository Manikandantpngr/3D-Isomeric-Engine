import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { ManifestImportError, importFileToManifest } from '../core/importAsset';
import { validateManifest } from '../core/schema';
import schemaStatic from '../assets/manifest.schema.json';
import schemaUrl from '../assets/manifest.schema.json?url';
import { icon } from './icons';
import { downloadBlob, downloadDataUrl, escapeText, tx, type UiContext } from './uiContext';
import { localizeCategory } from './hddGlossaryTa';

type ModalTab = 'overview' | 'json' | 'schema';

export class ManifestModal {
  private modal: HTMLElement;
  private paneOverview: HTMLElement;
  private paneJson: HTMLElement;
  private paneSchema: HTMLElement;
  private fileInput: HTMLInputElement;
  private activeTab: ModalTab = 'overview';
  private importErrors: { path: string; message: string }[] = [];
  private importWarnings: string[] = [];
  private importBusy = false;
  private lastSourceLabel = '';
  private schemaText = '';
  private offs: (() => void)[] = [];

  constructor(private ctx: UiContext) {
    this.modal = document.getElementById('manifest-modal')!;
    this.paneOverview = document.getElementById('manifest-pane-overview')!;
    this.paneJson = document.getElementById('manifest-pane-json')!;
    this.paneSchema = document.getElementById('manifest-pane-schema')!;
    this.fileInput = document.getElementById('manifest-file-input') as HTMLInputElement;

    this.modal.addEventListener('click', (e) => this.onModalClick(e));
    this.fileInput.addEventListener('change', () => {
      const f = this.fileInput.files?.[0];
      if (f) void this.importFile(f);
      this.fileInput.value = '';
    });

    // Global drag-drop onto modal backdrop as well:
    this.modal.addEventListener('dragover', (e) => {
      e.preventDefault();
      const dz = document.getElementById('manifest-dropzone');
      dz?.classList.add('dragover');
    });
    this.modal.addEventListener('drop', (e) => {
      e.preventDefault();
      document.getElementById('manifest-dropzone')?.classList.remove('dragover');
      const f = e.dataTransfer?.files?.[0];
      if (f) void this.importFile(f);
    });

    document.getElementById('btn-copy-manifest')?.addEventListener('click', () => void this.copyJson());

    this.offs.push(this.ctx.engine.events.on('manifest', () => {
      if (!this.modal.hidden) this.renderPanes();
    }));
    this.ctx.engine.events.on('lessonlistchange', () => {
      this.renderOverview();
      const count = document.getElementById('lesson-count-badge');
      if (count) count.textContent = String(this.ctx.engine.lessonSteps.length);
    });
    this.ctx.engine.events.on('languagechange', () => {
      if (!this.modal.hidden) this.renderPanes();
    });
    void this.loadSchemaText();
  }

  open(tab: ModalTab = 'overview'): void {
    this.modal.hidden = false;
    this.switchTab(tab);
    this.renderPanes();
    if (tab === 'overview') void this.loadSchemaText();
  }

  close(): void {
    this.modal.hidden = true;
  }

  get isOpen(): boolean {
    return !this.modal.hidden;
  }

  private switchTab(tab: ModalTab): void {
    this.activeTab = tab;
    document.querySelectorAll<HTMLButtonElement>('[data-manifest-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.manifestTab === tab);
    });
    this.paneOverview.hidden = tab !== 'overview';
    this.paneJson.hidden = tab !== 'json';
    this.paneSchema.hidden = tab !== 'schema';
    if (tab === 'json') this.renderJson();
    if (tab === 'schema') this.renderSchemaPane();
  }

  private onModalClick(e: MouseEvent): void {
    const el = e.target as HTMLElement;
    if (el === this.modal) { this.close(); return; }

    const tabBtn = el.closest<HTMLButtonElement>('[data-manifest-tab]');
    if (tabBtn) {
      this.switchTab(tabBtn.dataset.manifestTab as ModalTab);
      return;
    }
    if (el.closest('#manifest-dropzone') || el.closest('#btn-modal-choose')) {
      if (this.importBusy) return;
      this.fileInput.click();
      return;
    }
    if (el.closest('#btn-load-gearbox') || el.closest('#btn-load-gearbox-2')) {
      this.close();
      void this.ctx.loadGearboxDemo();
      return;
    }
    if (el.closest('#btn-reload-hdd')) {
      this.close();
      void this.ctx.reloadHdd();
      return;
    }
    if (el.closest('#btn-regen-callouts')) {
      const specs = this.ctx.engine.regenerateCallouts();
      this.renderOverview();
      this.ctx.toast(`${specs.length} callout pins derived from geometry`, 'success');
      return;
    }
    if (el.closest('#btn-regen-lesson')) {
      const steps = this.ctx.engine.regenerateLesson();
      this.renderOverview();
      this.renderJson();
      this.ctx.toast(`${steps.length} lesson steps generated`, 'success');
      return;
    }
    if (el.closest('#btn-modal-export-json')) {
      this.exportManifestJson();
      return;
    }
    if (el.closest('#btn-modal-export-png')) {
      this.exportPlate();
      return;
    }
    if (el.closest('#btn-modal-export-glb')) {
      void this.exportGlb();
    }
  }

  private async loadSchemaText(): Promise<void> {
    if (this.schemaText) return;
    try {
      const res = await fetch(schemaUrl);
      if (res.ok) {
        this.schemaText = JSON.stringify(await res.json(), null, 2);
        this.renderSchemaPane();
        return;
      }
    } catch {
      // Fallback to bundled static import below (offline-safe).
    }
    this.schemaText = JSON.stringify(schemaStatic, null, 2);
    this.renderSchemaPane();
  }

  private renderPanes(): void {
    this.renderOverview();
    this.renderJson();
    this.renderSchemaPane();
  }

  private renderOverview(): void {
    const m = this.ctx.engine.manifest;
    if (!m) { this.paneOverview.innerHTML = ''; return; }
    const lang = this.ctx.getLang();
    const valid = validateManifest(m);
    const title = lang === 'ta' ? (m.metadata?.taTitle || m.title) : m.title;
    const sourceText = this.lastSourceLabel || (m.id === 'hdd-3p5-rev-c' ? (lang === 'ta' ? 'கட்டுரையாளர் தொகுத்த HDD மாதிரி' : 'Built-in curated HDD sample') : (lang === 'ta' ? 'ஏற்றப்பட்ட அல்லது தானியங்கு மாதிரி' : 'Loaded manifest'));
    const triEst = this.ctx.engine.getPerformanceSnapshot().triangles;

    const errorBox = this.importErrors.length
      ? `<div class="import-error-box" id="import-error-box" role="alert" data-error-count="${this.importErrors.length}">
          <strong>${lang === 'ta' ? 'இறக்குமதி முடியவில்லை — கோப்பு சரிபார்ப்பு தோல்வி:' : 'Import rejected — nothing in your current model was lost:'}</strong>
          <ul style="margin:5px 0 0;padding-left:17px">
            ${this.importErrors.slice(0, 8).map((iss) => `<li><code>${escapeText(iss.path)}</code>: ${escapeText(iss.message)}</li>`).join('')}
          </ul>
          ${this.importErrors.length > 8 ? `<div style="margin-top:3px">… +${this.importErrors.length - 8} more issues</div>` : ''}
        </div>`
      : '';
    const warnBox = this.importWarnings.length
      ? `<div style="margin-top:8px;font-size:10.5px;color:#6b5b2d;background:#fffbeb;border:1px solid #fde68a;border-radius:7px;padding:7px 9px" id="import-warning-box">
          ${this.importWarnings.slice(0, 4).map((w) => `<div>• ${escapeText(w)}</div>`).join('')}
        </div>`
      : '';

    this.paneOverview.innerHTML = `<div lang="${lang}">
      <div class="validation-banner" id="manifest-valid-banner" style="${valid.valid ? '' : 'background:#fef2f2;color:#991b1b'}">
        ${icon(valid.valid ? 'checkCircle' : 'alert', 16)}
        <span>${valid.valid
          ? (lang === 'ta' ? `செல்லுபடியாகும் JSON திட்டம் · schemaVersion ${m.schemaVersion}` : `Schema-valid manifest · ${m.schemaVersion} · ${sourceText}`)
          : `${valid.errors.length} validation issue(s) found`}</span>
      </div>

      <div class="manifest-overview-grid">
        <div class="manifest-panel-box">
          <div style="font-family:var(--mono);font-size:9.5px;color:#7c8796;text-transform:uppercase;letter-spacing:0.06em">${escapeText(m.id)}</div>
          <h3 style="font-family:var(--serif);font-size:21px;margin-top:4px">${escapeText(title)}</h3>
          <p>${escapeText(localizeCategory(m.metadata?.category || '', lang))} · ${escapeText(m.revision || 'v1.0')}</p>
          <div class="manifest-stat-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:10px 0">
            ${miniStat(String(m.nodes.length), lang === 'ta' ? 'உறுப்பு அடுக்குகள்' : 'part layers')}
            ${miniStat(String(m.groups.length), lang === 'ta' ? 'அமைப்புகள்' : 'subsystems')}
            ${miniStat(String(m.callouts.length), lang === 'ta' ? 'குறிப்புகள்' : 'callout pins')}
            ${miniStat(String(this.ctx.engine.lessonSteps.length), lang === 'ta' ? 'பாட படிநிலைகள்' : 'lesson steps')}
          </div>
          <p style="margin-top:6px;margin-bottom:0">
            ${Object.keys(m.materials).length} PBR materials · ~${triEst.toLocaleString('en-US')} tris<br/>
            ${m.units?.name || 'model'} unit = ${m.units?.scaleToMillimeters ?? 10} mm · <code>${escapeText(sourceText)}</code>
          </p>

          <div class="plain-section-label" style="margin:12px 0 6px">${lang === 'ta' ? 'தரவு & ஏற்றுமதி' : 'EXPORT & AUTO-CURATION'}</div>
          <div class="autonomy-actions-row">
            <button type="button" class="secondary-btn" id="btn-modal-export-json">${icon('download', 13)} ${escapeText(tx(this.ctx, 'exportManifestBtn'))}</button>
            <button type="button" class="secondary-btn" id="btn-modal-export-png">${icon('camera', 13)} PNG</button>
            <button type="button" class="secondary-btn" id="btn-modal-export-glb">${icon('cube', 13)} ${escapeText(tx(this.ctx, 'exportGlbBtn'))}</button>
          </div>
          <div class="autonomy-actions-row">
            <button type="button" class="secondary-btn" id="btn-regen-callouts">${icon('sparkles', 13)} ${lang === 'ta' ? 'குறிப்புகளை மீண்டும் உருவாக்கு' : 'Regenerate callouts'}</button>
            <button type="button" class="secondary-btn" id="btn-regen-lesson">${icon('play', 13)} ${lang === 'ta' ? 'பாடத்தை மீண்டும் உருவாக்கு' : 'Regenerate lesson'}</button>
          </div>
        </div>

        <div class="manifest-panel-box">
          <h3>${escapeText(lang === 'ta' ? 'புதிய உருவகம் இறக்குமதி செய்யவும்' : 'Import an asset or manifest')}</h3>
          <p>${escapeText(tx(this.ctx, 'importDropSub'))}</p>
          <div class="dropzone" id="manifest-dropzone" role="button" tabindex="0" aria-label="Import manifest or model">
            <div class="dropzone-icon">${icon('upload', 20)}</div>
            <strong>${escapeText(tx(this.ctx, 'importDropTitle'))}</strong>
            <span>${lang === 'ta' ? 'அதிகபட்சம் 44 பெரிய துண்டுகள் உருவகமாக்கப்படும் · தரவு வெளியே அனுப்பப்படாது' : 'Up to 44 largest meshes auto-grouped · processed locally in your browser'}</span>
            <button type="button" class="secondary-btn" id="btn-modal-choose">${escapeText(tx(this.ctx, 'chooseFileBtn'))}</button>
          </div>
          ${this.importBusy ? `<div style="margin-top:9px;font-size:11px;color:#2b5aa0;font-weight:650">⏳ ${lang === 'ta' ? 'உருவகமாக்கி, குழுவாக்கி, குறிப்புகளும் பாடமும் உருவாக்குகிறது…' : 'Loading, normalizing bounds, auto-grouping, deriving callouts & lesson…'}</div>` : ''}
          ${errorBox}
          ${warnBox}
        </div>
      </div>

      <div class="autonomy-demo-banner">
        <div class="autonomy-demo-text">
          <div class="kicker">AUTONOMY DEMO · ${lang === 'ta' ? 'முழுமையாக தானியங்கு' : 'ZERO HAND-AUTHORED LABELS'}</div>
          <h4>${escapeText(tx(this.ctx, 'autonomyDemoTitle'))}</h4>
          <p>${escapeText(tx(this.ctx, 'autonomyDemoBody'))}</p>
        </div>
        <div class="demo-banner-buttons">
          <button type="button" class="lesson-start-btn" id="btn-load-gearbox" style="height:34px;font-size:11px">${icon('sparkles', 14)} ${escapeText(tx(this.ctx, 'loadGearboxBtn'))}</button>
          <button type="button" class="secondary-btn" id="btn-reload-hdd" style="background:rgba(255,255,255,0.94)">${escapeText(tx(this.ctx, 'reloadHddBtn'))}</button>
        </div>
      </div>
    </div>`;

    const dz = document.getElementById('manifest-dropzone')!;
    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.fileInput.click(); }
    });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  }

  private renderJson(): void {
    const pre = document.getElementById('manifest-json-pre');
    if (!pre) return;
    const code = pre.querySelector('code') || pre;
    const m = this.ctx.engine.manifest;
    const txt = m ? JSON.stringify(m, null, 2) : '{}';
    code.textContent = txt;
    const lines = txt.split('\n').length;
    const kb = (new Blob([txt]).size / 1024).toFixed(1);
    const count = document.getElementById('json-line-count');
    if (count) count.textContent = `manifest.json · ${lines.toLocaleString('en-US')} lines · ${kb} KB`;
  }

  private renderSchemaPane(): void {
    if (this.activeTab !== 'schema' && !this.schemaText) return;
    const pre = document.getElementById('manifest-schema-pre');
    if (!pre) return;
    const code = pre.querySelector('code') || pre;
    code.textContent = this.schemaText || JSON.stringify(schemaStatic, null, 2);
  }

  private async copyJson(): Promise<void> {
    const m = this.ctx.engine.manifest;
    if (!m) return;
    const txt = JSON.stringify(m, null, 2);
    let ok = false;
    try {
      await navigator.clipboard.writeText(txt);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    this.ctx.toast(ok ? (this.ctx.getLang() === 'ta' ? 'Manifest JSON நகலெடுக்கப்பட்டது' : 'Manifest JSON copied to clipboard') : 'Clipboard blocked — select the code view text manually', ok ? 'success' : 'error');
  }

  exportManifestJson(): void {
    const m = this.ctx.engine.manifest;
    if (!m) return;
    const clean = sanitizeManifestForExport(m as unknown as Record<string, unknown>);
    downloadBlob(`${clean.id || 'isomer-manifest'}-manifest.json`, new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json;charset=utf-8' }));
    this.ctx.toast('Manifest JSON downloaded', 'success');
  }

  exportPlate(): void {
    const dataUrl = this.ctx.engine.capturePlatePng();
    const isSvg = dataUrl.startsWith('data:image/svg');
    downloadDataUrl(`isomer-plate-${this.ctx.engine.manifest?.id || 'view'}.${isSvg ? 'svg' : 'png'}`, dataUrl);
    this.ctx.toast(this.ctx.getLang() === 'ta' ? '3D தோற்றப் படம் பதிவிறக்கப்பட்டது (எழுத்துகள் இல்லாமல்)' : 'Text-free plate exported (3D render only; HTML labels stay out)', 'success');
  }

  async exportGlb(): Promise<void> {
    const m = this.ctx.engine.manifest;
    const root = this.ctx.getModelRoot?.();
    const ctx = this.ctx;
    ctx.toast('Preparing assembled, unexploded .glb export…', 'info');
    try {
      let exportRoot: THREE.Object3D;
      let restore: () => void = () => {};

      if (root) {
        // Real WebGL engine: snapshot state, assemble cleanly, export, then restore exact state.
        const ex = ctx.engine.getExplodeState();
        const cut = ctx.engine.getCutaway();
        const sel = ctx.engine.getSelectedIds();
        const hidden = ctx.engine.getVisibilitySnapshot().hiddenIds;
        const visMap = new Map<string, boolean>();
        for (const n of m!.nodes) visMap.set(n.id, ctx.engine.isNodeVisible(n.id));
        const prevQuality = ctx.engine.getQuality();

        ctx.engine.lesson.stop();
        ctx.engine.select(null);
        ctx.engine.clearIsolation({ fit: false });
        ctx.engine.setExplodeMode('hierarchical');
        ctx.engine.setExplode(0, { immediate: true });
        ctx.engine.setCutaway({ enabled: false }, { silent: true });
        ctx.engine.setPartsVisible(m!.nodes.map((n) => n.id), true, { silent: true });
        root.updateMatrixWorld(true);

        restore = () => {
          ctx.engine.setCutaway(cut, { silent: true });
          for (const n of m!.nodes) ctx.engine.setPartVisible(n.id, visMap.get(n.id) ?? true);
          ctx.engine.setExplodeMode(ex.mode);
          ctx.engine.setExplode(ex.target, { immediate: true });
          ctx.engine.setPartsVisible(hidden, false, { silent: true });
          if (sel.length) ctx.engine.select(sel);
          void prevQuality;
          root.updateMatrixWorld(true);
        };
        exportRoot = root;
      } else {
        // Fallback engine: synthesize assembled boxes at node positions for GLB geometry.
        exportRoot = new THREE.Group();
        for (const n of m!.nodes) {
          const box = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.8, 1.8), new THREE.MeshStandardMaterial({ color: m!.materials[n.material]?.color || '#9aa5b1' }));
          box.position.set(...(n.position || [0, 0, 0]));
          box.name = n.id;
          exportRoot.add(box);
        }
        exportRoot.updateMatrixWorld(true);
      }

      const exporter = new GLTFExporter();
      let result: ArrayBuffer;
      try {
        result = await new Promise<ArrayBuffer>((resolve, reject) => {
          exporter.parse(
            exportRoot,
            (out) => {
              if (out instanceof ArrayBuffer) resolve(out);
              else resolve(new TextEncoder().encode(JSON.stringify(out)).buffer as ArrayBuffer);
            },
            (err) => reject(err instanceof Error ? err : new Error(String(err))),
            { binary: true, onlyVisible: true },
          );
        });
      } finally {
        restore();
      }
      if (!root) {
        exportRoot.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            (o as THREE.Mesh).geometry.dispose();
            ((o as THREE.Mesh).material as THREE.Material).dispose();
          }
        });
      }
      downloadBlob(`${m?.id || 'isomer-model'}-assembled.glb`, new Blob([result], { type: 'model/gltf-binary' }));
      ctx.toast(`Assembled .glb exported (${(result.byteLength / 1024).toFixed(0)} KB)`, 'success');
    } catch (err) {
      ctx.toast(`GLB export failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }

  async importFile(file: File): Promise<void> {
    if (this.importBusy) return;
    this.importBusy = true;
    this.importErrors = [];
    this.importWarnings = [];
    this.renderOverview();

    try {
      const res = await importFileToManifest(file, this.ctx.renderer ?? null);
      const ok = await this.ctx.loadManifestWithUi(res.manifest, file.name);
      if (ok) {
        this.importWarnings = res.warnings || [];
        this.importErrors = [];
        if (!this.modal.hidden) {
          this.switchTab('overview');
          this.renderOverview();
        }
      } else {
        this.importErrors = validateManifest(res.manifest).errors;
        if (!this.modal.hidden) this.renderOverview();
      }
    } catch (err) {
      if (err instanceof ManifestImportError) {
        this.importErrors = err.issues.map((i) => ({ path: i.path, message: i.message }));
      } else {
        this.importErrors = [{ path: '$', message: err instanceof Error ? err.message : String(err) }];
      }
      if (!this.modal.hidden) {
        this.switchTab('overview');
        this.renderOverview();
      }
      this.ctx.toast('Import failed — see Manifest Studio error list (your model is unchanged)', 'error');
    } finally {
      this.importBusy = false;
      if (!this.modal.hidden) this.renderOverview();
    }
  }
}

function miniStat(num: string, label: string): string {
  return `<div style="background:#f5f4ef;border-radius:8px;padding:7px 8px">
    <div style="font-family:var(--mono);font-size:16px;font-weight:700;color:#1b2a40">${escapeText(num)}</div>
    <div style="font-size:9.5px;color:#6d7888">${escapeText(label)}</div>
  </div>`;
}

function sanitizeManifestForExport(m: Record<string, unknown>): Record<string, unknown> {
  // JSON clone strips runtime references if any ever slip in:
  return JSON.parse(JSON.stringify(m)) as Record<string, unknown>;
}
