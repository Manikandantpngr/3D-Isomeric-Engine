import '@fontsource-variable/newsreader/index.css';
import '@fontsource-variable/manrope/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import '@fontsource/noto-sans-tamil/400.css';
import '@fontsource/noto-sans-tamil/600.css';
import './styles/main.css';

import { IsomerEngine, TRUE_ISOMETRIC_ELEVATION_DEG } from './core/IsomerEngine';
import { LtiBridge } from './core/lti';
import { validateManifest } from './core/schema';
import { pickLocalized, type Lang } from './core/helpers';
import type { MacroPreset, LabelsMode, SectionAxis } from './core/types';
import { hddManifest } from './assets/hddManifest';
import { gearboxManifest } from './assets/gearboxSample';

import { FallbackEngine } from './ui/fallbackEngine';
import type { EngineLike } from './ui/engineTypes';
import { applyStaticI18n, t } from './ui/i18n';
import { icon } from './ui/icons';
import { TreeView } from './ui/TreeView';
import { InspectorPanel } from './ui/InspectorPanel';
import { LessonPlayer } from './ui/LessonPlayer';
import { QaPanel } from './ui/QaPanel';
import { ManifestModal } from './ui/ManifestModal';
import { HudOverlay } from './ui/HudOverlay';
import { localizeCategory } from './ui/hddGlossaryTa';
import { escapeText, type TabName, type ToastKind, type UiContext } from './ui/uiContext';
import { groupText, nodeText } from './core/helpers';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Required shell element missing: #${id}`);
  return el as T;
}

function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    const name = el.dataset.icon;
    if (!name) return;
    const sz = Number(el.dataset.size || (el.closest('.topbar') ? 15 : 15));
    el.innerHTML = icon(name, Number.isFinite(sz) ? sz : 15);
  });
}

function computeAllowedOrigins(): string[] {
  const origins = new Set<string>();
  try {
    const params = new URLSearchParams(window.location.search);
    for (const key of ['ltiOrigin', 'parentOrigin']) {
      const raw = params.get(key);
      if (raw) {
        const o = new URL(raw).origin;
        if (o && o !== 'null' && o !== '*') origins.add(o);
      }
    }
  } catch {
    // Malformed origin params ignored safely.
  }
  return [...origins];
}

function startApp(): void {
  hydrateIcons();

  let lang: Lang = 'en';
  let currentTab: TabName = 'inspect';
  const allowedOrigins = computeAllowedOrigins();
  const lti = new LtiBridge({ allowedOrigins });
  lti.autoResize();

  const params = new URLSearchParams(window.location.search);
  const force2D = params.get('forceNoWebGL') === '1';
  const mount = byId('engine-mount');

  let engine: EngineLike;
  let isFallback = force2D;
  let webglFailReason = '';

  if (force2D) {
    engine = new FallbackEngine({ container: mount, locale: 'en' });
    document.body.dataset.engineMode = '2d';
  } else {
    try {
      const real = new IsomerEngine({ container: mount, backgroundColor: '#f3f2ee', allowedOrigins });
      engine = real;
      document.body.dataset.engineMode = 'webgl';
    } catch (err) {
      isFallback = true;
      webglFailReason = err instanceof Error ? err.message : String(err);
      engine = new FallbackEngine({ container: mount, locale: 'en' });
      document.body.dataset.engineMode = '2d';
    }
  }

  const toast = (message: string, kind: ToastKind = 'info'): void => {
    const stack = byId('toast-stack');
    const item = document.createElement('div');
    item.className = `toast-item ${kind === 'info' ? '' : kind}`.trim();
    item.textContent = message;
    stack.appendChild(item);
    while (stack.children.length > 4) stack.firstElementChild?.remove();
    setTimeout(() => item.remove(), kind === 'error' ? 6500 : 3800);
  };

  const openTab = (tab: TabName): void => {
    currentTab = tab;
    document.querySelectorAll<HTMLButtonElement>('[data-right-tab]').forEach((b) => {
      const on = b.dataset.rightTab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    (['inspect', 'lesson', 'qa'] as TabName[]).forEach((name) => {
      const panel = byId(`tab-${name}`);
      panel.hidden = name !== tab;
      panel.classList.toggle('active', name === tab);
    });
    if (tab === 'inspect') inspector.render(true);
    if (tab === 'lesson') lessonPlayer.render();
    if (tab === 'qa') qaPanel.render();
    updateFloatLessonPill();
  };

  const ctx: UiContext = {
    engine,
    isFallback,
    getLang: () => lang,
    t: (key: string) => t(lang, key),
    openTab,
    toast,
    openManifest: (tab) => manifestModal.open(tab || 'overview'),
    loadManifestWithUi,
    loadGearboxDemo,
    reloadHdd,
    isHddManifest,
    renderer: (engine as unknown as { renderer?: import('three').WebGLRenderer }).renderer,
    getModelRoot: () => (engine as unknown as { modelRoot?: import('three').Group }).modelRoot ?? null,
  };

  const tree = new TreeView(ctx);
  const inspector = new InspectorPanel(ctx);
  const lessonPlayer = new LessonPlayer(ctx);
  const qaPanel = new QaPanel(ctx, lti);
  const manifestModal = new ManifestModal(ctx);
  const hud = new HudOverlay(
    ctx,
    byId('stage'),
    (engine as unknown as { scene?: import('three').Scene }).scene,
  );
  ctx.openTab = openTab;

  const realCalloutPort = (engine as unknown as { getCalloutOverlay?: () => { setSafeInsets?: (o: { top: number; bottom: number }) => void } }).getCalloutOverlay;
  if (realCalloutPort) {
    const ov = realCalloutPort.call(engine as never);
    ov?.setSafeInsets?.({ top: 118, bottom: 290 });
  }

  function isHddManifest(): boolean {
    const m = engine.manifest;
    return Boolean(m && (m.id === 'hdd-3p5-rev-c' || m.nodes.some((n) => n.builder === 'hdd/platter')));
  }

  async function loadManifestWithUi(input: unknown, sourceLabel = ''): Promise<boolean> {
    const v = validateManifest(input);
    if (!v.valid) {
      toast(v.errors.length + ' manifest validation error(s) — current model kept', 'error');
      return false;
    }
    try {
      await engine.loadManifest(input);
      if (sourceLabel) {
        (ctx as unknown as { lastSource?: string }).lastSource = sourceLabel;
      }
      refreshAllPanels();
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load manifest', 'error');
      return false;
    }
  }

  async function loadGearboxDemo(): Promise<void> {
    const ok = await loadManifestWithUi(gearboxManifest, 'planetary-gearbox-auto');
    if (ok) {
      toast(
        lang === 'ta'
          ? `தானியங்கு கியர் பெட்டி: ${engine.manifest?.callouts.length ?? 0} குறிப்புகளும் ${engine.lessonSteps.length} பாட படிநிலைகளும் உருவாக்கப்பட்டன!`
          : `Auto-curated gearbox: derived ${engine.manifest?.callouts.length ?? 0} callouts & ${engine.lessonSteps.length} lesson steps from pure JSON!`,
        'success',
      );
      engine.lesson.start(0);
      openTab('lesson');
    }
  }

  async function reloadHdd(): Promise<void> {
    const ok = await loadManifestWithUi(hddManifest, 'hdd-3p5-rev-c');
    if (ok) {
      toast(lang === 'ta' ? 'ஹார்டு டிஸ்க் மாதிரி மீண்டும் ஏற்றப்பட்டது' : 'Flagship HDD sample reloaded in cutaway view', 'success');
    }
  }

  function applyLangChrome(): void {
    document.documentElement.lang = lang;
    document.documentElement.dir = 'ltr';
    applyStaticI18n(document, lang);
    document.querySelectorAll<HTMLButtonElement>('.lang-switch [data-lang]').forEach((b) => {
      const on = b.dataset.lang === lang;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });

    // Help modal rows & footnote:
    const helpRowsEn = [
      'Assembled / Cutaway / Exploded / Radial',
      'Start or pause Auto Lesson',
      'Cycle label pins: Key → All → Off',
      'Simulate spindle spin-up / stop',
      'Toggle stencil-capped cutaway',
      'Fit camera to selected layer(s)',
      'Orbit orthographic camera (Shift = faster)',
      'Zoom orthographic view without distortion',
      'Snap to True Isometric (45°, 35.264°)',
      'Clear selection and isolation',
    ];
    const helpRowsTa = [
      'ஒருங்கிணைந்த / வெட்டு / விரிவடைந்த / ஆர வெடிப்பு',
      'தானியங்கு பாடத்தைத் தொடங்கு அல்லது இடைநிறுத்து',
      'குறிப்புகள்: முக்கிய → அனைத்தும் → மறை',
      'ஸ்பிண்டிலைச் சுழற்று / நிறுத்து',
      'வெட்டுத் தளத்தை இயக்கு / அணை',
      'தேர்ந்தெடுத்த அடுக்குகளைக் கேமராவில் பொருத்து',
      'ஆர்த்தோகிராஃபிக் கேமராவைச் சுழற்று',
      'வடிவம் மாறாமல் சூம் செய்ய',
      'உண்மையான ஐசோமெட்ரிக்குக்குத் திரும்பு (45°, 35.264°)',
      'தேர்வு மற்றும் தனிமையை அழி',
    ];
    document.querySelectorAll('.help-grid > div').forEach((d, i) => {
      const span = d.querySelector('span:last-child');
      if (span) span.textContent = (lang === 'ta' ? helpRowsTa : helpRowsEn)[i] || span.textContent || '';
    });
    const foot = document.querySelector<HTMLElement>('.help-footnote');
    if (foot) {
      foot.textContent = lang === 'ta'
        ? '3D வரைகலையில் எழுத்துகள் இல்லாமல் குழப்பப்படாது. அனைத்து விளக்கக் குறிப்புகளும் தமிழ் உரையுடன் கூடிய HTML/SVG பொத்தான்களாக இருக்கும்.'
        : '3D renders stay completely text-free. Every callout is a keyboard-focusable HTML/SVG button with non-overlapping leader lines.';
    }
    const helpEyebrow = document.querySelector<HTMLElement>('.help-modal-card .dark-eyebrow');
    if (helpEyebrow) helpEyebrow.textContent = lang === 'ta' ? 'அனைவருக்கும் இலகு வடிவமைப்பு' : 'ACCESSIBLE BY DESIGN';
  }

  function updateHeaderAndStats(): void {
    const m = engine.manifest;
    if (!m) return;
    const title = lang === 'ta' ? (m.metadata.taTitle || m.title) : m.title;
    const shortTitle = lang === 'ta' ? (isHddManifest() ? 'ஹார்டு டிஸ்க் இயந்திரம்' : (m.metadata.taTitle || m.title)) : m.title.replace(/^Inside a\s+/i, '');
    byId('topbar-asset-title').textContent = shortTitle || title;
    byId('side-asset-title').textContent = lang === 'ta' && isHddManifest() ? (m.metadata.taTitle || m.title) : title;
    const sideSub = byId('side-asset-sub');
    sideSub.textContent = lang === 'ta'
      ? (isHddManifest() ? '3.5 அங்குல காந்த சேமிப்பு · வெட்டுத் தோற்றம்' : 'தரவு மாதிரி · தானியங்கு பாடங்கள்')
      : (isHddManifest() ? '3.5-inch perpendicular magnetic storage · Cutaway lab' : (m.subtitle || 'Auto-curated model'));
    byId('topbar-revision').textContent = m.revision ? (m.revision.split('·')[0].trim() || m.revision) : 'R3';
    const crumbCat = document.querySelector<HTMLElement>('[data-i18n="crumbCategory"]');
    if (crumbCat) crumbCat.textContent = localizeCategory(isHddManifest() ? 'Mechanics' : (m.metadata.category || 'Mechanics'), lang);
    byId('stat-layers').textContent = String(m.nodes.length);
    byId('stat-systems').textContent = String(m.groups.length);
    byId('lesson-count-badge').textContent = String(engine.lessonSteps.length);

    const sEl = document.getElementById('mech-subtext');
    void sEl;
  }

  function updateMacroButtons(): void {
    const macro = engine.getExplodeState().macro;
    document.querySelectorAll<HTMLButtonElement>('[data-macro]').forEach((b) => {
      b.classList.toggle('active', b.dataset.macro === macro);
    });
  }

  function updateExpModeButtons(): void {
    const mode = engine.getExplodeState().mode;
    document.querySelectorAll<HTMLButtonElement>('.left-dock [data-exp-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.expMode === mode);
    });
  }

  function updateExplodeUi(): void {
    const st = engine.getExplodeState();
    const pct = Math.round(st.target * 100);
    const slider = byId<HTMLInputElement>('explode-slider');
    if (document.activeElement !== slider) slider.value = String(pct);
    slider.style.setProperty('--fill', `${pct}%`);
    byId('explode-percent').textContent = `${pct}%`;
  }

  function updateSectionUi(): void {
    const cut = engine.getCutaway();
    const sec = engine.manifest?.section;
    byId('btn-section-power').classList.toggle('active', cut.enabled);
    byId('btn-section-power').setAttribute('aria-pressed', String(cut.enabled));
    document.querySelectorAll<HTMLButtonElement>('.axis-chip[data-axis]').forEach((b) => {
      b.classList.toggle('active', b.dataset.axis === cut.axis);
    });
    byId('btn-section-flip').classList.toggle('active', cut.flipped);
    byId('btn-section-flip').style.background = cut.flipped ? '#e6f0fa' : '';
    const scopeBtn = byId('btn-section-scope');
    scopeBtn.textContent = cut.scope === 'all'
      ? (lang === 'ta' ? 'முழுமை' : 'Full')
      : (lang === 'ta' ? 'உறை' : 'Shell');

    if (sec) {
      const range = sec.ranges[cut.axis] ?? [-5, 5];
      const u = Math.max(0, Math.min(1, (cut.position - range[0]) / Math.max(0.001, range[1] - range[0])));
      const slider = byId<HTMLInputElement>('section-slider');
      if (document.activeElement !== slider) slider.value = String(Math.round(u * 1000));
      slider.style.setProperty('--fill', `${Math.round(u * 100)}%`);
      const scale = engine.manifest?.units?.scaleToMillimeters ?? 10;
      byId('section-mm').textContent = `${(cut.position * scale).toFixed(0)} mm`;
    }
  }

  function updateMechanismUi(): void {
    const mech = engine.getMechanismState();
    const card = byId('mechanism-card');
    card.classList.toggle('is-running', mech.running);
    const nominal = engine.manifest?.simulation?.nominalRpm || 7200;
    byId('mech-rpm').textContent = `${Math.round(mech.rpm)} RPM`;
    byId('mech-meter-fill').style.width = `${Math.min(100, Math.round((mech.rpm / nominal) * 100))}%`;
    byId('mech-run-label').textContent = mech.running ? t(lang, 'mechStop') : t(lang, 'mechRun');
    byId('mech-run-icon').innerHTML = icon(mech.running ? 'pause' : 'play', 12);
    const sub = byId('mech-subtext');
    sub.textContent = mech.running
      ? t(lang, 'mechRunningText')
      : (mech.parked || mech.seekOffset < -0.4 ? t(lang, 'mechSpunDownParked') : t(lang, 'mechIdle'));
  }

  function updateVisibilityUi(): void {
    const vis = engine.getVisibilitySnapshot();
    const banner = byId('isolation-banner');
    banner.hidden = !vis.isolatedIds || !vis.isolatedIds.length;
    if (vis.isolatedIds && vis.isolatedIds.length) {
      byId('isolation-text').textContent = lang === 'ta' ? `${vis.isolatedIds.length} அடுக்குகள் தனிமையில்` : `Isolated ${vis.isolatedIds.length} layer${vis.isolatedIds.length > 1 ? 's' : ''}`;
    }
  }

  function updateLabelsUi(): void {
    const mode = engine.getLabelsMode();
    document.querySelectorAll<HTMLButtonElement>('[data-label-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.labelMode === mode);
    });
    const btn = byId('btn-labels-menu');
    btn.classList.toggle('active', mode !== 'off');
    btn.classList.toggle('active-soft', mode !== 'off');
  }

  function updateLessonChrome(): void {
    const s = engine.lesson.getState();
    const topLabel = byId('top-lesson-label');
    const iconSlot = byId('top-lesson-icon');
    if (s.active && s.playing) {
      topLabel.textContent = t(lang, 'topLessonPause');
      iconSlot.innerHTML = icon('pause', 14);
    } else if (s.active) {
      topLabel.textContent = t(lang, 'topLessonContinue');
      iconSlot.innerHTML = icon('play', 14);
    } else {
      topLabel.textContent = t(lang, 'topLessonStart');
      iconSlot.innerHTML = icon('sparkles', 14);
    }
    updateFloatLessonPill();
  }

  function updateFloatLessonPill(): void {
    const s = engine.lesson.getState();
    const pill = byId('lesson-float-pill');
    const show = s.active && currentTab !== 'lesson';
    pill.hidden = !show;
    if (show && s.step) {
      byId('lesson-float-title').textContent = lessonPlayerLabel(s.step);
      byId('btn-float-lesson-toggle').innerHTML = icon(s.playing ? 'pause' : 'play', 12);
    }
  }

  function lessonPlayerLabel(st: NonNullable<ReturnType<typeof engine.lesson.getState>['step']>): string {
    if (lang === 'ta' && (st as unknown as { i18n?: { ta?: { title?: string } } }).i18n?.ta?.title) {
      return (st as unknown as { i18n: { ta: { title: string } } }).i18n.ta.title;
    }
    return st.title;
  }

  function refreshAllPanels(): void {
    updateHeaderAndStats();
    updateMacroButtons();
    updateExpModeButtons();
    updateExplodeUi();
    updateSectionUi();
    updateMechanismUi();
    updateVisibilityUi();
    updateLabelsUi();
    updateLessonChrome();
    tree.render();
    inspector.render(true);
    lessonPlayer.render();
    qaPanel.render();
  }

  // -------------------------------------------------------------------------
  // Bind static shell controls
  // -------------------------------------------------------------------------

  engine.events.on('macrochange', () => { updateMacroButtons(); tree.render(); });
  engine.events.on('explodechange', () => { updateExplodeUi(); updateExpModeButtons(); });
  engine.events.on('cutawaychange', () => { updateSectionUi(); });
  engine.events.on('visibilitychange', () => { updateVisibilityUi(); tree.render(); });
  engine.events.on('selectionchange', () => { tree.render(); inspector.render(true); });
  engine.events.on('mechanismchange', () => { updateMechanismUi(); });
  engine.events.on('labelschange', () => { updateLabelsUi(); });
  engine.events.on('lessonchange', () => { updateLessonChrome(); });
  engine.events.on('languagechange', () => { updateHeaderAndStats(); });
  engine.events.on('manifest', () => {
    updateHeaderAndStats();
    updateExpModeButtons();
    tree.render();
    inspector.render(true);
    lessonPlayer.render();
  });
  engine.events.on('performance', (pRaw) => {
    const p = pRaw as { fps: number; textureMemoryMB: number; triangles: number };
    byId('hud-fps').textContent = String(p.fps);
    byId('hud-vram').textContent = `${p.textureMemoryMB.toFixed(1)} MiB`;
    byId('stat-tris').textContent = p.triangles >= 1000 ? `${(p.triangles / 1000).toFixed(1)}k` : String(p.triangles);
  });
  engine.events.on('hover', (hRaw) => {
    const h = hRaw as { nodeId: string | null; x: number; y: number };
    const tip = byId('part-tooltip');
    if (!h?.nodeId || manifestModal.isOpen || !byId('help-modal').hidden) {
      tip.hidden = true;
      return;
    }
    const m = engine.manifest;
    const nd = m?.nodes.find((n) => n.id === h.nodeId);
    if (!nd || !m) { tip.hidden = true; return; }
    const grp = m.groups.find((g) => g.id === nd.system);
    tip.innerHTML = `${escapeText(nodeText(nd, 'name', lang))}<small>${escapeText(groupText(grp, lang))} · ${escapeText(nodeText(nd, 'tagline', lang))}</small>`;
    const stageRect = byId('stage').getBoundingClientRect();
    const mountRect = mount.getBoundingClientRect();
    const lx = h.x + (mountRect.left - stageRect.left);
    const ly = h.y + (mountRect.top - stageRect.top);
    tip.style.left = `${Math.max(8, Math.min(stageRect.width - 240, lx + 14))}px`;
    tip.style.top = `${Math.max(8, ly + 14)}px`;
    tip.hidden = false;
  });

  // Topbar:
  byId('open-manifest-crumb').addEventListener('click', () => manifestModal.open('overview'));
  byId('btn-open-manifest-2').addEventListener('click', () => manifestModal.open('overview'));
  byId('budget-pill').addEventListener('click', () => openTab('qa'));
  byId('btn-top-import').addEventListener('click', () => manifestModal.open('overview'));
  byId('btn-top-lesson').addEventListener('click', () => {
    if (engine.lesson.getState().active) engine.lesson.toggle();
    else lessonPlayer.startLesson(0);
  });
  document.querySelectorAll<HTMLButtonElement>('.lang-switch [data-lang]').forEach((b) => {
    b.addEventListener('click', () => setLang(b.dataset.lang === 'ta' ? 'ta' : 'en'));
  });
  function setLang(next: Lang): void {
    lang = next;
    engine.setLanguage(next);
    applyLangChrome();
    updateHeaderAndStats();
    updateSectionUi();
    updateMechanismUi();
    updateVisibilityUi();
    updateMacroButtons();
    updateLessonChrome();
    tree.render();
    inspector.render(true);
    lessonPlayer.render();
    qaPanel.render();
  }

  // Mobile drawers:
  const leftSb = byId('left-sidebar');
  const rightSb = byId('right-sidebar');
  const mobileBackdrop = byId('mobile-backdrop');
  function closeDrawers(): void {
    leftSb.classList.remove('drawer-open');
    rightSb.classList.remove('drawer-open');
    mobileBackdrop.hidden = true;
  }
  byId('btn-mobile-menu').addEventListener('click', () => {
    const nextOpen = !leftSb.classList.contains('drawer-open');
    leftSb.classList.toggle('drawer-open', nextOpen);
    rightSb.classList.toggle('drawer-open', nextOpen);
    mobileBackdrop.hidden = !nextOpen;
  });
  mobileBackdrop.addEventListener('click', closeDrawers);

  // Left sidebar:
  byId('btn-show-all').addEventListener('click', () => {
    tree.showAll();
    toast(lang === 'ta' ? 'எல்லா அடுக்குகளும் காட்டப்படுகின்றன' : 'All layers visible · isolation cleared', 'success');
  });
  document.querySelectorAll<HTMLButtonElement>('.left-dock [data-exp-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      const mode = b.dataset.expMode as 'hierarchical' | 'axial' | 'radial';
      engine.setExplodeMode(mode, { recomputeFit: true });
      if (engine.getExplodeState().target < 0.2) engine.setExplode(0.75);
      updateExpModeButtons();
    });
  });
  byId('btn-mechanism-run').addEventListener('click', () => {
    if (isHddManifest()) engine.toggleSimulation();
    else engine.toggleSimulation();
  });

  // Stage macros & presets:
  let activeCamPreset = 'isometric';
  (engine as unknown as { controls?: { addEventListener?: (ev: string, cb: () => void) => void } }).controls?.addEventListener?.('start', () => { activeCamPreset = ''; });
  document.querySelectorAll<HTMLButtonElement>('[data-macro]').forEach((b) => {
    b.addEventListener('click', () => { activeCamPreset = 'isometric'; engine.applyMacroView(b.dataset.macro as MacroPreset); });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-cam-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      const p = b.dataset.camPreset!;
      activeCamPreset = p;
      engine.setCameraPreset(p);
      document.querySelectorAll<HTMLButtonElement>('[data-cam-preset]').forEach((x) => x.classList.toggle('active', x === b));
    });
  });

  // Labels menu:
  const labelsPopover = byId('labels-popover');
  byId('btn-labels-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    labelsPopover.hidden = !labelsPopover.hidden;
    byId('btn-labels-menu').setAttribute('aria-expanded', String(!labelsPopover.hidden));
  });
  labelsPopover.addEventListener('click', (e) => e.stopPropagation());
  document.querySelectorAll<HTMLButtonElement>('[data-label-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      engine.setLabelsMode(b.dataset.labelMode as LabelsMode);
      labelsPopover.hidden = true;
      byId('btn-labels-menu').setAttribute('aria-expanded', 'false');
    });
  });
  byId('btn-auto-curate-labels').addEventListener('click', () => {
    const specs = engine.regenerateCallouts();
    engine.setLabelsMode('all');
    labelsPopover.hidden = true;
    toast(`${specs.length} callout labels derived from geometry`, 'success');
  });

  // Auto orbit, grid, export, fit:
  let autoOrbit = false;
  byId('btn-auto-orbit').addEventListener('click', () => {
    autoOrbit = !autoOrbit;
    byId('btn-auto-orbit').classList.toggle('active', autoOrbit);
  });
  setInterval(() => {
    if (!autoOrbit) return;
    const ls = engine.lesson.getState();
    if (ls.active && ls.playing) return;
    const a = engine.getCameraAngles();
    engine.orbitTo({ azimuthDeg: a.azimuthDeg + 0.8, elevationDeg: a.elevationDeg, immediate: true });
  }, 50);
  byId('btn-grid-toggle').addEventListener('click', () => {
    const next = !engine.getGridVisible();
    engine.setGridVisible(next);
    byId('btn-grid-toggle').classList.toggle('active-soft', next);
  });
  byId('btn-export-plate').addEventListener('click', () => manifestModal.exportPlate());
  byId('btn-fit-all').addEventListener('click', () => engine.fitToParts());
  byId('btn-dock-fit').addEventListener('click', () => engine.fitToParts());

  // Explode & section controls:
  byId('explode-slider').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    engine.setExplode(v);
  });
  byId('btn-section-power').addEventListener('click', () => {
    const cut = engine.getCutaway();
    engine.setCutaway({ enabled: !cut.enabled });
  });
  document.querySelectorAll<HTMLButtonElement>('.axis-chip[data-axis]').forEach((b) => {
    b.addEventListener('click', () => {
      const axis = b.dataset.axis as SectionAxis;
      const sec = engine.manifest?.section;
      const ranges = sec?.ranges?.[axis] ?? [-5, 5];
      const pos = axis === sec?.defaultAxis ? sec.defaultPosition : (ranges[0] + ranges[1]) * 0.5;
      engine.setCutaway({ enabled: true, axis, position: pos });
    });
  });
  byId('section-slider').addEventListener('input', (e) => {
    const cut = engine.getCutaway();
    const ranges = engine.manifest?.section?.ranges?.[cut.axis] ?? [-5, 5];
    const u = Number((e.target as HTMLInputElement).value) / 1000;
    const pos = Math.round((ranges[0] + (ranges[1] - ranges[0]) * u) * 100) / 100;
    engine.setCutaway({ position: pos });
  });
  byId('btn-section-flip').addEventListener('click', () => {
    engine.setCutaway({ flipped: !engine.getCutaway().flipped });
  });
  byId('btn-section-scope').addEventListener('click', () => {
    engine.setCutaway({ scope: engine.getCutaway().scope === 'all' ? 'shell' : 'all' });
  });

  // Isolation banner & lesson float pill:
  byId('btn-exit-isolation').addEventListener('click', () => engine.clearIsolation());
  byId('btn-jump-lesson-panel').addEventListener('click', () => openTab('lesson'));
  byId('btn-float-lesson-toggle').addEventListener('click', () => engine.lesson.toggle());

  // Right tabs:
  document.querySelectorAll<HTMLButtonElement>('[data-right-tab]').forEach((b) => {
    b.addEventListener('click', () => openTab(b.dataset.rightTab as TabName));
  });

  // Help modal & modal close buttons:
  const helpModal = byId('help-modal');
  document.querySelectorAll('[data-open-help]').forEach((b) => b.addEventListener('click', () => { helpModal.hidden = false; }));
  document.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((b) => {
    b.addEventListener('click', () => {
      const target = byId(b.dataset.closeModal!);
      target.hidden = true;
    });
  });
  helpModal.addEventListener('click', (e) => { if (e.target === helpModal) helpModal.hidden = true; });
  document.addEventListener('click', () => {
    if (!labelsPopover.hidden) labelsPopover.hidden = true;
  });

  // Live camera angle badge text:
  let lastAnglesText = '';
  setInterval(() => {
    const a = engine.getCameraAngles();
    const anglesEl = byId('ortho-angles');
    const txt = isFallback
      ? (lang === 'ta' ? '2D தாங்கு வடிவம்' : `Az ${Math.round(a.azimuthDeg)}° · El ${Math.round(a.elevationDeg)}°`)
      : `${((a.azimuthDeg % 360 + 360) % 360).toFixed(2)}° · ${a.elevationDeg.toFixed(3)}°`;
    if (txt !== lastAnglesText) { anglesEl.textContent = txt; lastAnglesText = txt; }
    const lbl = byId('ortho-label');
    lbl.textContent = isFallback
      ? (lang === 'ta' ? '2D வெக்டர் வரைபடம்' : '2D Vector Schematic')
      : (a.isTrueIsometric ? t(lang, 'trueIso') : (lang === 'ta' ? 'ஆர்த்தோகிராஃபிக்' : 'Orthographic'));
    document.querySelectorAll<HTMLButtonElement>('[data-cam-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.camPreset === activeCamPreset);
    });
  }, 350);

  // Global keyboard shortcuts:
  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName || '';
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target?.isContentEditable);

    if (e.key === 'Escape') {
      if (!manifestModal.isOpen && helpModal.hidden && labelsPopover.hidden && !inInput) {
        engine.clearIsolation({ fit: false });
        engine.select(null);
      } else {
        manifestModal.close();
        helpModal.hidden = true;
        labelsPopover.hidden = true;
        if (inInput) (target as HTMLElement).blur();
      }
      closeDrawers();
      return;
    }
    if (inInput) return;
    if (tag === 'CANVAS' && (e.key.startsWith('Arrow') || e.key === '+' || e.key === '-' || e.key === '=')) return;
    if (target instanceof HTMLInputElement && target.type === 'range' && e.key.startsWith('Arrow')) return;

    const k = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '?') { e.preventDefault(); helpModal.hidden = false; }
    else if (e.key === '/') { e.preventDefault(); const s = byId<HTMLInputElement>('tree-search'); s.focus(); s.select(); }
    else if (e.key === ' ') { e.preventDefault(); engine.lesson.toggle(); }
    else if (e.key === '1') { e.preventDefault(); activeCamPreset = 'isometric'; engine.applyMacroView('assembled'); }
    else if (e.key === '2') { e.preventDefault(); activeCamPreset = 'isometric'; engine.applyMacroView('cutaway'); }
    else if (e.key === '3') { e.preventDefault(); activeCamPreset = 'isometric'; engine.applyMacroView('exploded'); }
    else if (e.key === '4') { e.preventDefault(); activeCamPreset = 'isometric'; engine.applyMacroView('radial'); }
    else if (k === 'l') {
      const next: LabelsMode = engine.getLabelsMode() === 'key' ? 'all' : engine.getLabelsMode() === 'all' ? 'off' : 'key';
      engine.setLabelsMode(next);
    } else if (k === 'c') { engine.setCutaway({ enabled: !engine.getCutaway().enabled }); }
    else if (k === 'e') { engine.setExplode(engine.getExplodeState().target > 0.05 ? 0 : 0.8); }
    else if (k === 's') { engine.toggleSimulation(); }
    else if (k === 'r') { activeCamPreset = 'isometric'; engine.setCameraPreset('isometric'); }
    else if (k === 'f') { engine.fitToParts(engine.getSelectedIds().length ? engine.getSelectedIds() : undefined); }
    else if (e.key === 'ArrowLeft') { const a = engine.getCameraAngles(); engine.orbitTo({ azimuthDeg: a.azimuthDeg - 8, elevationDeg: a.elevationDeg }); }
    else if (e.key === 'ArrowRight') { const a = engine.getCameraAngles(); engine.orbitTo({ azimuthDeg: a.azimuthDeg + 8, elevationDeg: a.elevationDeg }); }
    else if (e.key === 'ArrowUp') { const a = engine.getCameraAngles(); engine.orbitTo({ azimuthDeg: a.azimuthDeg, elevationDeg: Math.min(88, a.elevationDeg + 6) }); }
    else if (e.key === 'ArrowDown') { const a = engine.getCameraAngles(); engine.orbitTo({ azimuthDeg: a.azimuthDeg, elevationDeg: Math.max(-88, a.elevationDeg - 6) }); }
    else if (e.key === '+' || e.key === '=') { engine.setCameraZoom(Math.min(8, engine.getCameraZoom() * 1.15)); }
    else if (e.key === '-') { engine.setCameraZoom(Math.max(0.2, engine.getCameraZoom() / 1.15)); }
  });

  // Initial language + load default HDD manifest:
  applyLangChrome();
  const badgeOrtho = byId('ortho-badge');
  if (isFallback) {
    badgeOrtho.title = webglFailReason || 'WebGL forced off';
  }

  // Expose public inspection handle for E2E / host integrations (read-only reference):
  const publicHandle = {
    engine,
    isFallback: () => isFallback,
    getLanguage: () => lang,
    setLanguage: (l: Lang) => setLang(l),
    openTab,
    loadManifest: loadManifestWithUi,
    loadGearbox: loadGearboxDemo,
    reloadHdd,
    setMacro: (m: MacroPreset) => engine.applyMacroView(m),
    lti,
    version: '1.0.0',
  };
  (window as unknown as { __isomer: typeof publicHandle }).__isomer = publicHandle;
  (window as unknown as { __ISOMER__: typeof publicHandle }).__ISOMER__ = publicHandle;

  engine.loadManifest(hddManifest)
    .then(() => {
      refreshAllPanels();
      window.dispatchEvent(new CustomEvent('isomer-app-ready'));
    })
    .catch((err) => {
      console.error('[Isomer] initial HDD load failed', err);
      toast(`Initial HDD load failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => startApp(), { once: true });
} else {
  startApp();
}

void pickLocalized;
void TRUE_ISOMETRIC_ELEVATION_DEG;
