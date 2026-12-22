import { groupText, nodeText } from '../core/helpers';
import { icon } from './icons';
import { escapeText, tx, type UiContext } from './uiContext';

export class TreeView {
  private root: HTMLElement;
  private searchEl: HTMLInputElement;
  private collapsed = new Set<string>();
  private offs: (() => void)[] = [];

  constructor(private ctx: UiContext) {
    this.root = document.getElementById('system-tree') as HTMLElement;
    this.searchEl = document.getElementById('tree-search') as HTMLInputElement;

    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('dblclick', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-select-id]');
      if (btn?.dataset.selectId) {
        e.preventDefault();
        this.ctx.engine.isolateParts([btn.dataset.selectId]);
      }
    });
    this.searchEl.addEventListener('input', () => this.render());

    const bindEv = (name: string) => {
      this.offs.push(this.ctx.engine.events.on(name, () => this.render()));
    };
    for (const ev of ['manifest', 'visibilitychange', 'selectionchange', 'macrochange', 'cutawaychange', 'languagechange']) bindEv(ev);
    this.offs.push(this.ctx.engine.events.on('explodechange', () => this.renderSelectionOnly()));
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const eye = target.closest<HTMLElement>('[data-eye-id]');
    if (eye?.dataset.eyeId) {
      e.stopPropagation();
      const id = eye.dataset.eyeId;
      const currently = this.ctx.engine.isNodeVisible(id);
      this.ctx.engine.setPartVisible(id, !currently);
      return;
    }
    const groupEye = target.closest<HTMLElement>('[data-group-eye]');
    if (groupEye?.dataset.groupEye) {
      e.stopPropagation();
      const m = this.ctx.engine.manifest;
      if (!m) return;
      const gNodes = m.nodes.filter((n) => n.system === groupEye.dataset.groupEye);
      const anyVisible = gNodes.some((n) => this.ctx.engine.isNodeVisible(n.id));
      this.ctx.engine.setPartsVisible(gNodes.map((n) => n.id), !anyVisible);
      return;
    }
    const sel = target.closest<HTMLElement>('[data-select-id]');
    if (sel?.dataset.selectId) {
      const id = sel.dataset.selectId;
      if (e.shiftKey) {
        const cur = new Set(this.ctx.engine.getSelectedIds());
        if (cur.has(id)) cur.delete(id); else cur.add(id);
        this.ctx.engine.select([...cur], { primaryId: id });
      } else {
        this.ctx.engine.select([id], { primaryId: id });
      }
      this.ctx.engine.telemetry.recordInteraction('inspect-tree', id, this.nodeName(id));
      return;
    }
    const head = target.closest<HTMLElement>('[data-collapse-group]');
    if (head?.dataset.collapseGroup) {
      const gid = head.dataset.collapseGroup;
      if (this.collapsed.has(gid)) this.collapsed.delete(gid);
      else this.collapsed.add(gid);
      this.render();
    }
  }

  private nodeName(id: string): string {
    const n = this.ctx.engine.manifest?.nodes.find((x) => x.id === id);
    return n ? nodeText(n, 'name', this.ctx.getLang()) : id;
  }

  private renderSelectionOnly(): void {
    // Keep cheap on explode — no DOM rebuild needed.
  }

  render(): void {
    const m = this.ctx.engine.manifest;
    const lang = this.ctx.getLang();
    const search = this.searchEl.value.trim().toLowerCase();
    const selected = new Set(this.ctx.engine.getSelectedIds());

    if (!m) {
      this.root.innerHTML = `<div style="padding:14px;font-size:11px;color:#778295">…</div>`;
      return;
    }

    const groupStats = new Map<string, { total: number; visible: number }>();
    for (const g of m.groups) groupStats.set(g.id, { total: 0, visible: 0 });
    for (const n of m.nodes) {
      const s = groupStats.get(n.system);
      if (s) {
        s.total++;
        if (this.ctx.engine.isNodeVisible(n.id)) s.visible++;
      }
    }

    const blocks: string[] = [];
    for (const g of m.groups) {
      const allGroupNodes = m.nodes.filter((n) => n.system === g.id);
      const nodes = allGroupNodes.filter((n) => {
        if (!search) return true;
        const hay = `${nodeText(n, 'name', lang)} ${n.name} ${nodeText(n, 'summary', lang)} ${(n.tags || []).join(' ')}`.toLowerCase();
        return hay.includes(search);
      });
      if (search && !nodes.length) continue;
      const isCollapsed = search ? false : this.collapsed.has(g.id);
      const st = groupStats.get(g.id)!;
      const iconHtml = icon(g.icon || 'layers', 13);

      const rows = nodes.map((n) => {
        const isVis = this.ctx.engine.isNodeVisible(n.id);
        const isSel = selected.has(n.id);
        const dotColor = m.materials[n.material]?.color || g.color || '#8fa2b8';
        return `<div class="node-row ${isSel ? 'is-selected' : ''} ${isVis ? '' : 'is-hidden'}" data-row-id="${escapeText(n.id)}" lang="${lang}">
          <button type="button" class="node-select-btn" data-select-id="${escapeText(n.id)}" title="${escapeText(n.tagline || n.summary)}" aria-pressed="${isSel}">
            <span class="node-dot" style="background:${escapeText(dotColor)}"></span>
            <span class="node-label">${escapeText(nodeText(n, 'name', lang))}</span>
          </button>
          <button type="button" class="eye-btn" data-eye-id="${escapeText(n.id)}" aria-label="${escapeText(isVis ? tx(this.ctx, 'hidePart') : tx(this.ctx, 'unhidePart'))}" title="${escapeText(isVis ? tx(this.ctx, 'hidePart') : tx(this.ctx, 'unhidePart'))}">
            ${icon(isVis ? 'eye' : 'eyeOff', 14)}
          </button>
        </div>`;
      }).join('');

      blocks.push(`<section class="system-block ${isCollapsed ? 'is-collapsed' : ''}" data-group-id="${escapeText(g.id)}">
        <div class="system-head" role="button" tabindex="0" data-collapse-group="${escapeText(g.id)}" aria-expanded="${!isCollapsed}">
          <span class="sys-chevron">${icon('chevronDown', 12)}</span>
          <span class="sys-icon-tile" style="background:${escapeText(g.color)}22;color:${escapeText(g.color)}">${iconHtml}</span>
          <span class="system-title-wrap">
            <span class="system-name">${escapeText(groupText(g, lang))}</span>
          </span>
          <span class="sys-count">${st.visible}/${st.total}</span>
          <span class="eye-btn" role="button" tabindex="-1" data-group-eye="${escapeText(g.id)}" title="${escapeText(tx(this.ctx, 'hidePart'))}" aria-label="${escapeText(groupText(g, lang))}">${icon(st.visible > 0 ? 'eye' : 'eyeOff', 14)}</span>
        </div>
        <div class="system-children">${rows}</div>
      </section>`);
    }

    if (!blocks.length) {
      this.root.innerHTML = `<p style="font-size:11px;color:#838d9b;padding:10px 4px">${escapeText(tx(this.ctx, 'noMatches'))}</p>`;
    } else {
      this.root.innerHTML = blocks.join('');
    }

    // Keyboard activation on div[role=button] headers:
    this.root.querySelectorAll<HTMLElement>('[data-collapse-group]').forEach((el) => {
      if (el.dataset.kbd) return;
      el.dataset.kbd = '1';
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          el.click();
        }
      });
    });
  }

  showAll(): void {
    const m = this.ctx.engine.manifest;
    if (!m) return;
    this.ctx.engine.clearIsolation({ fit: false });
    this.ctx.engine.setPartsVisible(m.nodes.map((n) => n.id), true);
  }
}
