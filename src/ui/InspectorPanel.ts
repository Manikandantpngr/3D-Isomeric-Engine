import { groupText, nodeText } from '../core/helpers';
import { icon } from './icons';
import { escapeText, tx, type UiContext } from './uiContext';
import { descriptionFor, localizeFact, localizeSpecLabel, localizeSpecValue } from './hddGlossaryTa';

export class InspectorPanel {
  private root: HTMLElement;
  private factIndex = new Map<string, number>();
  private lastRenderedKey = '';
  private forceNext = false;

  constructor(private ctx: UiContext) {
    this.root = document.getElementById('tab-inspect')!;
    this.root.addEventListener('click', (e) => this.onClick(e));

    const rerender = () => this.render(true);
    for (const ev of ['selectionchange', 'visibilitychange', 'manifest', 'cutawaychange', 'macrochange']) {
      ctx.engine.events.on(ev, () => {
        if (ev === 'selectionchange' || ev === 'manifest') this.forceNext = true;
        rerender();
      });
    }
  }

  private onClick(e: MouseEvent): void {
    const tEl = (e.target as HTMLElement);
    const b = (sel: string) => tEl.closest<HTMLElement>(sel);

    const selectId = b('[data-inspect-select]')?.dataset.inspectSelect;
    if (selectId) {
      this.ctx.engine.select([selectId], { primaryId: selectId });
      return;
    }
    if (b('#btn-insp-isolate')) {
      const id = b('#btn-insp-isolate')!.dataset.nodeId!;
      const vis = this.ctx.engine.getVisibilitySnapshot();
      if (vis.isolatedIds && vis.isolatedIds.length === 1 && vis.isolatedIds[0] === id) {
        this.ctx.engine.clearIsolation({ fit: false });
      } else {
        this.ctx.engine.isolateParts([id]);
      }
      this.render(true);
      return;
    }
    if (b('#btn-insp-toggle-hide')) {
      const id = b('#btn-insp-toggle-hide')!.dataset.nodeId!;
      this.ctx.engine.setPartVisible(id, !this.ctx.engine.isNodeVisible(id));
      this.render(true);
      return;
    }
    if (b('#btn-insp-clear-multi')) {
      this.ctx.engine.select(null);
      return;
    }
    if (b('#btn-insp-exit-isolation')) {
      this.ctx.engine.clearIsolation({ fit: false });
      return;
    }
    if (b('#btn-insp-cycle-fact')) {
      const id = b('#btn-insp-cycle-fact')!.dataset.nodeId!;
      const n = this.ctx.engine.manifest?.nodes.find((x) => x.id === id);
      const total = Math.max(1, n?.facts?.length || 1);
      this.factIndex.set(id, ((this.factIndex.get(id) || 0) + 1) % total);
      this.render(true);
    }
  }

  render(force = false): void {
    const m = this.ctx.engine.manifest;
    const lang = this.ctx.getLang();
    const sel = this.ctx.engine.getSelectedIds().filter((id) => m?.nodes.some((n) => n.id === id));
    const vis = this.ctx.engine.getVisibilitySnapshot();
    const key = JSON.stringify([m?.id, lang, sel, vis, [...this.factIndex.entries()], this.ctx.engine.isNodeVisible(sel[0] || '')]);
    if (!force && !this.forceNext && key === this.lastRenderedKey) return;
    this.lastRenderedKey = key;
    this.forceNext = false;

    if (!m) { this.root.innerHTML = ''; return; }

    const suggestions = pickSuggestions(m.nodes, 6).map((n) => {
      const col = m.materials[n.material]?.color || m.groups.find((g) => g.id === n.system)?.color || '#8fa2b8';
      return `<button type="button" class="suggestion-card" data-inspect-select="${escapeText(n.id)}" lang="${lang}">
        <span class="suggestion-dot" style="background:${escapeText(col)}"></span>
        <strong>${escapeText(nodeText(n, 'name', lang))}</strong>
      </button>`;
    }).join('');

    if (!sel.length) {
      this.root.innerHTML = `<div class="empty-guide-card" id="inspector-empty-state" lang="${lang}">
        <span class="spec-code">${escapeText(tx(this.ctx, 'overviewKicker'))}</span>
        <h3>${escapeText(tx(this.ctx, 'inspectorEmptyTitle'))}</h3>
        <p>${escapeText(tx(this.ctx, 'inspectorEmptyBody'))}</p>
      </div>
      <div class="plain-section-label">${escapeText(tx(this.ctx, 'suggestionTitle'))}</div>
      <div class="suggestion-grid">${suggestions}</div>`;
      return;
    }

    const primaryId = sel[sel.length - 1];
    const node = m.nodes.find((n) => n.id === primaryId)!;
    const group = m.groups.find((g) => g.id === node.system);
    const groupName = groupText(group, lang, node.system);
    const matSpec = m.materials[node.material];
    const isIsoOnly = vis.isolatedIds && vis.isolatedIds.length === 1 && vis.isolatedIds[0] === node.id;
    const isVis = this.ctx.engine.isNodeVisible(node.id);

    const multiBanner = sel.length > 1
      ? `<div class="multi-banner" lang="${lang}">
          <div class="multi-banner-top">
            <span>${sel.length} ${escapeText(tx(this.ctx, 'selectedCount'))}</span>
            <button type="button" id="btn-insp-clear-multi">${escapeText(tx(this.ctx, 'clearSelection'))}</button>
          </div>
          <div class="multi-chips">
            ${sel.map((id) => {
              const nd = m.nodes.find((x) => x.id === id)!;
              return `<button type="button" class="multi-chip" data-inspect-select="${escapeText(id)}">${escapeText(nodeText(nd, 'name', lang))}</button>`;
            }).join('')}
          </div>
        </div>`
      : '';

    const isoBanner = vis.isolatedIds
      ? `<div class="validation-banner" style="margin-top:8px;justify-content:space-between" lang="${lang}">
          <span>${escapeText(tx(this.ctx, 'isolatedLabel'))} (${vis.isolatedIds.length})</span>
          <button type="button" class="link-btn" id="btn-insp-exit-isolation" style="font-weight:700;color:#116452;text-decoration:underline;background:transparent;border:0;cursor:pointer">${escapeText(tx(this.ctx, 'exitIsolation'))}</button>
        </div>`
      : '';

    const specs: { label: string; value: string }[] = [...(node.specs || [])];
    if (!specs.length) {
      specs.push({ label: 'Material', value: matSpec ? `${matSpec.color}` : node.material });
    }


    const specRows = specs.map((sp) => `<div class="spec-row"><span>${escapeText(localizeSpecLabel(sp.label, lang))}</span><strong>${escapeText(localizeSpecValue(sp.value, lang))}</strong></div>`).join('')
      + `<div class="spec-row"><span>${escapeText(lang === 'ta' ? 'அமைப்பு' : 'Subsystem')}</span><strong>${escapeText(groupText(group, lang, node.system))}</strong></div>`;

    const facts = (node.facts && node.facts.length ? node.facts : [nodeText(node, 'summary', lang)]).map((f) => localizeFact(f, lang));
    const factIdx = (this.factIndex.get(node.id) || 0) % facts.length;

    const tagline = nodeText(node, 'tagline', lang);
    const summary = nodeText(node, 'summary', lang);
    const desc = descriptionFor(node, lang);
    const sameDesc = desc.trim() === summary.trim();

    const related = m.nodes.filter((n) => n.system === node.system && n.id !== node.id).slice(0, 4);

    this.root.innerHTML = `<div lang="${lang}" data-inspector-node="${escapeText(node.id)}">
      ${multiBanner}
      ${isoBanner}
      <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
        <span class="group-pill" style="background:${escapeText(group?.color || '#6b7c93')}18;color:${escapeText(group?.color || '#334155')}">
          <span class="group-pill-dot" style="background:${escapeText(group?.color || '#6b7c93')}"></span>
          ${escapeText(groupName)}
        </span>
        <span class="spec-code">${escapeText(node.builder)}</span>
      </div>
      <h2 class="inspector-title">${escapeText(nodeText(node, 'name', lang))}</h2>
      ${tagline ? `<p class="tagline-text">${escapeText(tagline)}</p>` : ''}
      <p class="summary-text">${escapeText(summary)}</p>
      ${!sameDesc ? `<p class="description-text">${escapeText(desc)}</p>` : ''}

      <div class="inspector-actions">
        <button type="button" class="secondary-btn ${isIsoOnly ? 'is-active' : ''}" id="btn-insp-isolate" data-node-id="${escapeText(node.id)}">
          ${icon('isolate', 14)}<span>${escapeText(isIsoOnly ? tx(this.ctx, 'exitIsolation') : tx(this.ctx, 'isolatePart'))}</span>
        </button>
        <button type="button" class="secondary-btn" id="btn-insp-toggle-hide" data-node-id="${escapeText(node.id)}">
          ${icon(isVis ? 'eyeOff' : 'eye', 14)}<span>${escapeText(isVis ? tx(this.ctx, 'hidePart') : tx(this.ctx, 'unhidePart'))}</span>
        </button>
      </div>
      ${!isVis ? `<p style="font-size:10.5px;color:#b45309;margin:6px 0 0">${escapeText(tx(this.ctx, 'partHiddenNote'))}</p>` : ''}

      <div class="spec-card">
        <div class="spec-card-title" style="display:flex;justify-content:space-between;align-items:center">
          <span>${escapeText(tx(this.ctx, 'keySpecs'))}</span>
          ${matSpec ? `<span style="display:inline-block;width:11px;height:11px;border-radius:3px;background:${escapeText(matSpec.color)};border:1px solid rgba(0,0,0,0.12)" title="${escapeText(node.material)}"></span>` : ''}
        </div>
        ${specRows}
      </div>

      <div class="fact-box">
        <div class="fact-box-head">
          <span>${escapeText(tx(this.ctx, 'didYouKnow'))}</span>
          ${facts.length > 1 ? `<button type="button" class="fact-cycle-btn" id="btn-insp-cycle-fact" data-node-id="${escapeText(node.id)}">${factIdx + 1} / ${facts.length} ↻</button>` : ''}
        </div>
        <p>${escapeText(facts[factIdx])}</p>
      </div>

      ${related.length ? `<div class="lesson-related">
        <div class="lesson-related-title">${escapeText(groupName)}</div>
        ${related.map((n) => `<button type="button" class="lesson-related-chip" data-inspect-select="${escapeText(n.id)}">${escapeText(nodeText(n, 'name', lang))}</button>`).join('')}
      </div>` : ''}
    </div>`;
  }
}

function pickSuggestions(nodes: AssetManifestNode[], n: number): AssetManifestNode[] {
  const preferred = ['platter-2', 'actuator-arms', 'voice-coil', 'upper-magnet', 'logic-pcb', 'spindle-motor', 'top-cover', 'base-casting'];
  const picked: AssetManifestNode[] = [];
  for (const pid of preferred) {
    const found = nodes.find((x) => x.id === pid);
    if (found && !picked.includes(found)) picked.push(found);
  }
  for (const nd of nodes) {
    if (picked.length >= n) break;
    if (!picked.includes(nd)) picked.push(nd);
  }
  return picked.slice(0, n);
}
type AssetManifestNode = AssetManifest['nodes'][number];
import type { AssetManifest } from '../core/types';
