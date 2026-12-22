import { computePbrMemorySummary } from '../core/helpers';
import type { LtiBridge } from '../core/lti';
import { icon } from './icons';
import { escapeText, downloadBlob, tx, type UiContext } from './uiContext';

export class QaPanel {
  private root: HTMLElement;
  private diagCache: { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail: string }[] = [];
  private diagDirty = true;
  private adaptiveEnabled = false;
  private lowStreak = 0;
  private lastAdaptStep = performance.now();
  private adaptiveNote = '';
  private offs: (() => void)[] = [];

  constructor(private ctx: UiContext, private lti?: LtiBridge) {
    this.root = document.getElementById('tab-qa')!;
    this.root.addEventListener('click', (e) => this.onClick(e));

    this.offs.push(this.ctx.engine.telemetry.onEnvelope(() => this.renderTelemetryOnly()));
    this.offs.push(this.ctx.engine.events.on('qualitychange', () => {
      this.diagDirty = true;
      this.render();
      this.renderMetricsOnly();
    }));
    this.offs.push(this.ctx.engine.events.on('manifest', () => {
      this.diagDirty = true;
      this.render();
    }));
    this.ctx.engine.events.on('languagechange', () => {
      this.diagDirty = true;
      this.render();
    });

    this.runDiagnosticsRefresh();
    this.render();
    setInterval(() => {
      const panel = document.getElementById('tab-qa');
      if (panel && !panel.hidden) {
        this.renderMetricsOnly();
        if (this.diagDirty) { this.runDiagnosticsRefresh(); this.renderDiagnosticsOnly(); }
      }
    }, 650);

    // Always-on adaptive quality monitor (cooldown 5s, requires sustained <35 FPS in 5 consecutive 1s windows).
    setInterval(() => {
      if (!this.adaptiveEnabled || this.ctx.isFallback) return;
      const now = performance.now();
      if (now - this.lastAdaptStep < 1200) return;
      const p = this.ctx.engine.getPerformanceSnapshot();
      this.lastAdaptStep = now;
      if (p.fps < 35) this.lowStreak++;
      else this.lowStreak = 0;

      const cooldownReady = now - (this as unknown as { lastQualityDropAt?: number }).lastQualityDropAt! > 5000 || !(this as unknown as { lastQualityDropAt?: number }).lastQualityDropAt;
      if (this.lowStreak >= 4 && cooldownReady) {
        const q = this.ctx.engine.getQuality();
        if (q === 'high') this.applyQuality('balanced', langNote(this.ctx.getLang(), 'Low FPS sustained (<35) → stepped down High → Balanced', 'FPS குறைந்தது → உயர் தரம் இருந்து சமச்சீர் தரம்'));
        else if (q === 'balanced') this.applyQuality('low', langNote(this.ctx.getLang(), 'Low FPS sustained (<35) → stepped down Balanced → Low (shadows off)', 'FPS குறைந்தது → சமச்சீர் தரம் இருந்து குறைந்த தரம்'));
        this.lowStreak = 0;
        (this as unknown as { lastQualityDropAt?: number }).lastQualityDropAt = now;
      }
    }, 1000);
  }

  private runDiagnosticsRefresh(): void {
    this.diagCache = this.ctx.engine.runDiagnostics();
    this.diagDirty = false;
  }

  private applyQuality(mode: 'high' | 'balanced' | 'low', note?: string): void {
    this.ctx.engine.setQuality(mode);
    if (note) {
      this.adaptiveNote = note;
      this.ctx.toast(note, 'info');
    }
    this.diagDirty = true;
    this.render();
    this.renderMetricsOnly();
  }

  private onClick(e: MouseEvent): void {
    const el = e.target as HTMLElement;
    const f = (s: string) => el.closest<HTMLElement>(s);

    const qBtn = f('[data-qa-quality]')?.dataset.qaQuality;
    if (qBtn === 'high' || qBtn === 'balanced' || qBtn === 'low') {
      this.applyQuality(qBtn);
      return;
    }
    if (f('#btn-qa-adaptive')) {
      this.adaptiveEnabled = !this.adaptiveEnabled;
      this.lowStreak = 0;
      this.render();
      return;
    }
    if (f('#btn-qa-reduced-motion')) {
      const next = !this.ctx.engine.getReducedMotion();
      this.ctx.engine.setReducedMotion(next);
      this.render();
      return;
    }
    if (f('#btn-qa-diag-rerun')) {
      this.runDiagnosticsRefresh();
      this.renderDiagnosticsOnly();
      this.ctx.toast(this.ctx.getLang() === 'ta' ? 'தர சோதனைகள் புதுப்பிக்கப்பட்டன' : 'Diagnostics re-measured from live WebGL context', 'success');
      return;
    }
    if (f('#btn-qa-lms-connect')) {
      this.ctx.engine.telemetry.handshake();
      this.ctx.engine.telemetry.scormTouch();
      this.renderLmsOnly();
      this.renderTelemetryOnly();
      const st = this.ctx.engine.telemetry.scormStatus();
      const embedded = window.parent !== window;
      this.ctx.toast(
        st.startsWith('SCORM')
          ? `Detected ${st} on host window.`
          : embedded
            ? `Standalone LTI bridge active (no LMS launch); handshake logged locally to ${ltiBadge(this.lti)}.`
            : 'Standalone mode — local learning log recorded. No LMS server connection claimed.',
        'info',
      );
      return;
    }
    if (f('#btn-qa-export-jsonl')) {
      this.exportJsonl();
    }
  }

  exportJsonl(): void {
    const statements = this.ctx.engine.telemetry.getRecentStatements();
    const lines = statements.length
      ? statements.map((s) => JSON.stringify(s)).join('\n') + '\n'
      : JSON.stringify({ note: 'No xAPI statements yet — interact with parts or lessons first', at: new Date().toISOString() }) + '\n';
    downloadBlob(`isomer-telemetry-${new Date().toISOString().slice(0, 10)}.jsonl`, new Blob([lines], { type: 'application/x-ndjson;charset=utf-8' }));
    this.ctx.toast(`${statements.length} xAPI statement(s) exported as .jsonl`, 'success');
  }

  render(): void {
    const lang = this.ctx.getLang();
    const m = this.ctx.engine.manifest;
    const budget = this.ctx.engine.getBudgets();
    const qual = this.ctx.engine.getQuality();
    const rm = this.ctx.engine.getReducedMotion();
    const sum = computePbrMemorySummary(2048, 4);

    this.root.innerHTML = `<div id="qa-panel-inner" lang="${lang}">
      <div class="qa-metric-grid" id="qa-metric-grid"></div>
      <div class="qa-budget-card" id="qa-budget-card">
        <div style="font-family:var(--mono);font-size:9px;color:#7b8695;margin-bottom:7px">${escapeText(tx(this.ctx, 'budgetBudget'))}</div>
        <div id="qa-budget-bars"></div>
      </div>

      <div class="plain-section-label">${escapeText(tx(this.ctx, 'budgetQuality'))}</div>
      <div class="segmented-mode-row" style="grid-template-columns:repeat(3,1fr);display:grid;gap:5px">
        <button type="button" class="exp-mode-btn ${qual === 'high' ? 'active' : ''}" data-qa-quality="high">${escapeText(tx(this.ctx, 'qualityHigh'))}</button>
        <button type="button" class="exp-mode-btn ${qual === 'balanced' ? 'active' : ''}" data-qa-quality="balanced">${escapeText(tx(this.ctx, 'qualityBalanced'))}</button>
        <button type="button" class="exp-mode-btn ${qual === 'low' ? 'active' : ''}" data-qa-quality="low">${escapeText(tx(this.ctx, 'qualityLow'))}</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:7px">
        <button type="button" class="secondary-btn small-btn ${this.adaptiveEnabled ? 'is-active' : ''}" id="btn-qa-adaptive">${escapeText(tx(this.ctx, 'adaptiveQuality'))}: ${this.adaptiveEnabled ? 'ON' : 'OFF'}</button>
        <button type="button" class="secondary-btn small-btn ${rm ? 'is-active' : ''}" id="btn-qa-reduced-motion">${lang === 'ta' ? 'இயக்கம் குறை' : 'Reduced motion'}: ${rm ? 'ON' : 'OFF'}</button>
      </div>
      ${this.adaptiveNote ? `<p style="font-size:10px;color:#4f6076;margin:6px 0 0;line-height:1.4">${escapeText(this.adaptiveNote)}</p>` : ''}
      <p style="font-size:9.5px;color:#8b95a3;margin:6px 0 0;line-height:1.42">
        ${lang === 'ta'
          ? 'உயர்: DPR 2 + 2048² நிழல் · சமச்சீர்: DPR 1.5 + 1024² நிழல் · குறைந்த: DPR 1 + நிழல் அணைத்தல்.'
          : 'High: DPR ≤2 + 2048² shadows · Balanced: DPR ≤1.5 + 1024² shadows · Low: DPR 1, shadows off. Adaptive steps down when FPS <35 (5 s cooldown).'}
      </p>

      <div class="vram-note" style="margin-top:12px" id="vram-exact-note">
        <strong>${escapeText(tx(this.ctx, 'vramTitle'))} · 2048² RGBA</strong>
        <div><b>Base level:</b> 2,048 × 2,048 × 4 B = <code>${sum.baseBytes.toLocaleString('en-US')} B</code> = <b>${sum.baseMiB} MiB</b> = <b>${sum.baseMB.toFixed(2)} MB</b>.</div>
        <div style="margin-top:4px"><b>Full mip chain (×1.333):</b> <code>${sum.mipBytes.toLocaleString('en-US')} B</code> = <b>${sum.mipMiB.toFixed(2)} MiB</b> = <b>${sum.mipMB.toFixed(2)} MB</b>.</div>
        <div style="margin-top:4px"><b>4 PBR maps + mips (albedo, normal, metal/rough, AO):</b> <b>${sum.setMipMiB.toFixed(2)} MiB</b> = <b>${sum.setMipMB.toFixed(2)} MB</b>.</div>
        <div style="margin-top:6px;border-top:1px solid rgba(74,134,200,0.22);padding-top:5px">
          <b>KTX2 / Basis Universal (ETC1S):</b> ${lang === 'ta' ? 'GPU நினைவகத்திலேயே அழுத்தமாக இருக்கும் (சுமார் ~¼ பங்கு — ஏற்றப்படும் வடிவத்தைப் பொறுத்தது).' : 'stays block-compressed in GPU texture memory (approx. ~¼ footprint — depends on transcode target and format, ~5.33 MiB per map in ETC1S here ≈ 21.33 MiB per 4-map set).' }<br/>
          <b>WebP / PNG:</b> ${lang === 'ta' ? 'பதிவிறக்க அளவு சிறியது மட்டும்; GPU-வில் முழு RGBA (16 MiB + mips) ஆகும்.' : 'smaller download size, but decodes back to full uncompressed RGBA in VRAM (~21.33 MiB with mips per map).'}
        </div>
      </div>

      <div class="diag-head-row">
        <span class="plain-section-label" style="margin:0">${escapeText(tx(this.ctx, 'diagnosticsTitle'))}</span>
        <button type="button" class="secondary-btn small-btn" id="btn-qa-diag-rerun">${icon('spin', 12)} ${escapeText(tx(this.ctx, 'runChecksBtn'))}</button>
      </div>
      <div class="diag-list" id="qa-diag-list"></div>

      <div class="plain-section-label" style="margin-top:15px">${escapeText(tx(this.ctx, 'lmsTitle'))}</div>
      <div id="qa-lms-box"></div>
      <div class="telemetry-console" id="qa-telemetry-console" aria-label="Telemetry log"></div>
      <p style="font-size:9.5px;color:#7c8796;margin:6px 0 0">${escapeText(tx(this.ctx, 'ltiPlaceholderInfo'))}</p>
      ${m ? `<p style="font-size:9.5px;color:#8c96a3;margin:4px 0 0">manifest.budget: ${budget.maxTriangles.toLocaleString('en-US')} tris · ${budget.maxDrawCalls} draws</p>` : ''}
    </div>`;

    this.renderMetricsOnly();
    this.renderDiagnosticsOnly();
    this.renderLmsOnly();
    this.renderTelemetryOnly();
  }

  private renderMetricsOnly(): void {
    const grid = document.getElementById('qa-metric-grid');
    const bars = document.getElementById('qa-budget-bars');
    if (!grid || !bars) return;
    const p = this.ctx.engine.getPerformanceSnapshot();
    const b = this.ctx.engine.getBudgets();
    const lang = this.ctx.getLang();

    const triMiB = (p.textureMemoryMB * 1.048576).toFixed(1);
    grid.innerHTML = `
      <div class="qa-metric-card"><strong id="qa-live-fps">${p.fps}</strong><span>${escapeText(tx(this.ctx, 'fpsLabel'))}</span></div>
      <div class="qa-metric-card"><strong>${p.frameTimeMs}</strong><span>${escapeText(tx(this.ctx, 'frameMsLabel'))}</span></div>
      <div class="qa-metric-card"><strong>${p.drawCalls}</strong><span>${escapeText(tx(this.ctx, 'callsLabel'))}</span></div>
      <div class="qa-metric-card"><strong>${p.triangles >= 1000 ? (p.triangles / 1000).toFixed(1) + 'k' : p.triangles}</strong><span>${escapeText(tx(this.ctx, 'triCountLabel'))}</span></div>
      <div class="qa-metric-card"><strong>${p.textureCount}</strong><span>${escapeText(tx(this.ctx, 'texCountLabel'))}</span></div>
      <div class="qa-metric-card"><strong>${p.textureMemoryMB.toFixed(1)}</strong><span>MiB · ${triMiB} MB</span></div>`;

    const triPct = Math.min(100, (p.triangles / Math.max(1, b.maxTriangles)) * 100);
    const dcPct = Math.min(100, (p.drawCalls / Math.max(1, b.maxDrawCalls)) * 100);
    const texPct = Math.min(100, (p.textureMemoryMB / Math.max(1, b.maxTextureMemoryMB)) * 100);
    bars.innerHTML = `
      ${barRow('Triangles', `${p.triangles.toLocaleString('en-US')} / ${b.maxTriangles.toLocaleString('en-US')}`, triPct)}
      ${barRow('Draw calls (incl. section pass)', `${p.drawCalls} / ${b.maxDrawCalls}`, dcPct)}
      ${barRow('Texture VRAM (MiB)', `${p.textureMemoryMB.toFixed(2)} / ${b.maxTextureMemoryMB} MiB`, texPct)}
      ${barRow(lang === 'ta' ? 'நிழல் நினைவகம் (MiB)' : 'Shadow map memory (MiB)', `${p.shadowMemoryMB.toFixed(1)} MiB (${(p.shadowMemoryMB * 1.048576).toFixed(2)} MB) · DPR ${p.pixelRatio.toFixed(2)}`, Math.min(100, p.shadowMemoryMB / 16 * 50))}
    `;
  }

  private renderDiagnosticsOnly(): void {
    const list = document.getElementById('qa-diag-list');
    if (!list) return;
    const sym = { pass: '✓', warn: '!', fail: '×' } as const;
    list.innerHTML = this.diagCache.map((d) => `<div class="diag-item ${d.status}">
      <span class="diag-icon">${sym[d.status]}</span>
      <div style="min-width:0"><strong>${escapeText(d.label)}</strong><p>${escapeText(d.detail)}</p></div>
    </div>`).join('');
  }

  private renderLmsOnly(): void {
    const box = document.getElementById('qa-lms-box');
    if (!box) return;
    const tb = this.ctx.engine.telemetry;
    const lang = this.ctx.getLang();
    const scorm = tb.scormStatus();
    const hasScorm = scorm.startsWith('SCORM ');
    const xapi = Boolean(tb.config.endpoint);
    const lti = ltiBadge(this.lti);
    box.innerHTML = `
      <div class="lms-status-chips">
        <span class="lms-chip ${hasScorm ? 'ok' : ''}" id="lms-chip-scorm">${escapeText(hasScorm ? `Detected: ${scorm}` : scorm)}</span>
        <span class="lms-chip ${xapi ? 'ok' : ''}" id="lms-chip-xapi">${escapeText(xapi ? (lang === 'ta' ? 'xAPI LRS இணைக்கப்பட்டது' : 'xAPI LRS endpoint configured') : (lang === 'ta' ? 'தனித்த அலகு — உள்ளூர் பதிவு' : 'Standalone — local log (xAPI LRS not set)'))}</span>
      </div>
      <div style="font-size:10px;color:#566275;margin-top:6px;line-height:1.45">
        <b>LTI 1.3 / postMessage:</b> <span id="lms-lti-badge">${escapeText(lti)}</span>.<br/>
        ${lang === 'ta'
          ? 'LMS API கிடைக்கவில்லை எனில் SCORM/xAPI இணைப்பு உள்ளதாகக் கூறப்படாது; விளக்கவுரைகள் உள்ளூர் நினைவகத்திலும் கீழே உள்ள பதிவிலும் சேமிக்கப்படும்.'
          : 'No LMS connection is claimed or simulated. When opened from a real SCORM 1.2/2004 or LTI host with allowlisted origins, real APIs and origin-checked messages are used automatically.'}
      </div>
      <div class="lms-actions-row">
        <button type="button" class="secondary-btn" id="btn-qa-lms-connect">${icon('external', 12)} ${escapeText(tx(this.ctx, 'lmsConnectBtn'))}</button>
        <button type="button" class="secondary-btn" id="btn-qa-export-jsonl">${icon('download', 12)} ${escapeText(tx(this.ctx, 'exportJsonlBtn'))}</button>
      </div>`;
  }

  private renderTelemetryOnly(): void {
    const box = document.getElementById('qa-telemetry-console');
    if (!box) return;
    const stmts = [...this.ctx.engine.telemetry.getRecentStatements()].reverse().slice(0, 24);
    if (!stmts.length) {
      box.innerHTML = `<div style="color:#7e93af;padding:8px 2px">// Local learning log is live.<br/>// Click parts, change views or run a lesson<br/>// to record xAPI statements here.</div>`;
      return;
    }
    box.innerHTML = stmts.map((s) => {
      const verbObj = s.verb as { id?: string; display?: Record<string, string> } | undefined;
      const vid = verbObj?.id || '';
      const shortVerb = vid.split('/').pop() || 'statement';
      const ts = typeof s.timestamp === 'string' ? s.timestamp.split('T')[1].slice(0, 12) : '';
      const obj = s.object as { definition?: { name?: Record<string, string> } } | undefined;
      const label = obj?.definition?.name?.en || obj?.definition?.name?.ta || '';
      return `<div class="telemetry-row">
        <div class="telemetry-top"><span class="telemetry-verb ${escapeText(shortVerb)}">${escapeText(shortVerb)}</span><span class="telemetry-time">${escapeText(ts)}</span></div>
        <div class="telemetry-obj">${escapeText(label)}</div>
      </div>`;
    }).join('');
  }
}

function barRow(label: string, right: string, pct: number): string {
  const color = pct > 95 ? '#e05252' : pct > 80 ? '#f59e0b' : '#2fb487';
  return `<div class="qa-bar-row">
    <div class="qa-bar-head"><span>${escapeText(label)}</span><strong>${escapeText(right)}</strong></div>
    <div class="qa-bar-track"><div class="qa-bar-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
  </div>`;
}

function ltiBadge(lti?: LtiBridge): string {
  return lti ? lti.getStatus().badge : 'Standalone — local learning log';
}

function langNote(lang: 'en' | 'ta', en: string, ta: string): string {
  return lang === 'ta' ? ta : en;
}
