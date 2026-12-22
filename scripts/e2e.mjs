/**
 * End-to-end browser suite for Isomer 3D LMS Engine (uses `playwright` directly, no extra test runner).
 *
 * Usage:
 *   npm run test:e2e
 *
 * Reuses a running dev server at http://localhost:5173 if present; otherwise starts Vite on 5173
 * and shuts it down cleanly on exit.
 *
 * Covers:
 *  - WebGL app: 19-node HDD boot, macro bar UI, keyboard shortcuts, explode modes & slider, cutaway controls,
 *    5-toggle cutaway geometry memory plateau, tree selection/visibility, callout pill selection,
 *    EN ↔ Tamil UI & Tamil glossary (no stray Latin "(NdFeB)"), 8-step lesson + 6-question HDD quiz,
 *    local xAPI/cmi5-shaped statements, local LTI status, origin-checked postMessage security,
 *    SCORM 2004 pass boundary (>=60 passes, <60 fails) against a host mock API, Manifest Studio JSON/schema
 *    tabs, valid/invalid JSON file import, 11-node planetary gearbox runtime auto-curation & quiz.
 *  - `<isomer-viewer>` custom element: boot, macro/lang methods, custom events, detach/re-attach lifecycle,
 *    programmatic `.manifest` property, `src` URL loading and invalid-manifest error event.
 *  - `?forceNoWebGL=1` 2D SVG schematic fallback (both full app and `<isomer-viewer>`).
 *  - Every page: zero `console.error`, zero `pageerror`, and zero requests outside the local origin.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://localhost:5173';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

async function serverUp() {
  try {
    const res = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(4000) });
    return res.ok || res.status === 200;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await serverUp()) return () => {};
  const bin = path.join(ROOT, 'node_modules', '.bin', 'vite');
  const child = spawn(bin, ['--host', '0.0.0.0', '--port', '5173'], { cwd: ROOT, stdio: 'pipe' });
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (await serverUp()) return () => { try { child.kill('SIGTERM'); } catch {} };
    await new Promise((r) => setTimeout(r, 500));
  }
  try { child.kill('SIGKILL'); } catch {}
  throw new Error('Timed out starting Vite dev server for E2E');
}

async function clickUi(page, selector) {
  const ok = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return `missing element ${sel}`;
    el.click();
    return true;
  }, selector);
  assert(ok === true, String(ok));
  await page.waitForTimeout(40);
}

async function pressKey(page, key) {
  await page.evaluate(() => {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  });
  await page.keyboard.press(key);
  await page.waitForTimeout(60);
}

async function settleMacro(page, macro, mode) {
  await page.evaluate(({ macro, mode }) => {
    const eng = window.__isomer.engine;
    eng.applyMacroView(macro, { immediate: true, silentTelemetry: true });
    if (typeof eng.updateAllTransforms === 'function') eng.updateAllTransforms(0.016, 0, 0.016);
    eng.setExplode(eng.getExplodeState().target, { immediate: true });
    eng.scene?.updateMatrixWorld(true);
    if (mode) eng.setLabelsMode(mode, { silentTelemetry: true });
    eng.occlusionCache?.clear?.();
    eng.getCalloutOverlay?.().update?.();
  }, { macro, mode });
  await page.waitForTimeout(150);
}

async function pillStats(page) {
  return page.evaluate(() => {
    const mr = document.getElementById('engine-mount').getBoundingClientRect();
    const pills = [];
    document.querySelectorAll('.isomer-callout').forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const b = el.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) return;
      pills.push({ id: el.getAttribute('data-callout-id'), x: b.left - mr.left, y: b.top - mr.top, x1: b.right - mr.left, y1: b.bottom - mr.top });
    });
    const overlaps = [];
    for (let i = 0; i < pills.length; i++) for (let j = i + 1; j < pills.length; j++) {
      const a = pills[i], b = pills[j];
      if (Math.min(a.x1, b.x1) > Math.max(a.x, b.x) + 0.5 && Math.min(a.y1, b.y1) > Math.max(a.y, b.y) + 0.5) overlaps.push([a.id, b.id]);
    }
    return { count: pills.length, overlaps, ids: pills.map((p) => p.id) };
  });
}

async function runQuiz(page, answers) {
  for (let i = 0; i < answers.length; i++) {
    await clickUi(page, `[data-quiz-opt="${answers[i]}"]`);
    const fb = await page.evaluate(() => Boolean(document.getElementById('quiz-feedback')));
    assert(fb, `quiz feedback shown for question ${i + 1}`);
    await clickUi(page, '#btn-quiz-next');
  }
  const res = await page.evaluate(() => ({
    card: Boolean(document.getElementById('quiz-result-card')),
    score: document.getElementById('quiz-final-score')?.textContent || '',
  }));
  assert(res.card && res.score.includes('100%'), `quiz finished at 100%, got ${JSON.stringify(res)}`);
  return res;
}

function watchPage(page) {
  const issues = { consoleErrors: [], pageErrors: [], externalRequests: [] };
  page.on('console', (m) => { if (m.type() === 'error') issues.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => issues.pageErrors.push(String(e)));
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) issues.externalRequests.push(u);
  });
  return issues;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const stopServer = await ensureServer();
  // Static source guard: never postMessage('*')
  for (const f of ['src/core/TelemetryBridge.ts', 'src/core/lti.ts']) {
    const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert(!/postMessage\([^)\n]*['"]\*['"]/.test(txt), `${f} must never postMessage with '*' targetOrigin`);
  }

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  });
  browser.setDefaultTimeout?.(120000);
  const failures = [];
  let passed = 0;
  async function test(name, fn) {
    const t0 = Date.now();
    try {
      await fn();
      passed++;
      console.log(`PASS  ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (e) {
      failures.push({ name, error: e?.message || String(e) });
      console.log(`FAIL  ${name}: ${e?.message || e}`);
    }
  }

  try {
    // =========================================================================
    // Page A: flagship HDD WebGL app
    // =========================================================================
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 940 } });
    const pageA = await ctxA.newPage();
    pageA.setDefaultTimeout(120000);
    const issA = watchPage(pageA);

    await test('WebGL app boots with 19-node HDD, authored 15 callouts, 8 lessons, budget <300k tris', async () => {
      await pageA.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await pageA.waitForFunction(() => window.__isomer?.engine?.manifest?.nodes?.length === 19, null, { timeout: 120000 });
      await pageA.waitForTimeout(1200);
      const m = await pageA.evaluate(() => {
        const eng = window.__isomer.engine;
        let tris = 0;
        for (const p of eng.parts.values()) {
          for (const mesh of p.meshes) {
            const c = mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count;
            tris += Math.floor(c / 3) * (mesh.isInstancedMesh ? mesh.count : 1);
          }
        }
        return {
          id: eng.manifest.id,
          nodes: eng.manifest.nodes.length,
          groups: eng.manifest.groups.length,
          callouts: eng.manifest.callouts.length,
          validTargets: eng.manifest.callouts.every((c) => eng.manifest.nodes.some((n) => n.id === c.targetId)),
          lessons: eng.lessonSteps.length,
          isFallback: window.__isomer.isFallback(),
          mode: document.body.dataset.engineMode,
          statLayers: document.getElementById('stat-layers')?.textContent,
          statSystems: document.getElementById('stat-systems')?.textContent,
          tris,
          perfOk: eng.measurePerformance().budgetOk,
          maxTris: eng.getBudgets().maxTriangles,
        };
      });
      assert(!m.isFallback && m.mode === 'webgl', `expected WebGL engine, got ${JSON.stringify({ isFallback: m.isFallback, mode: m.mode })}`);
      assert(m.nodes === 19 && m.groups === 5 && m.callouts >= 12 && m.validTargets && m.lessons === 8, `unexpected manifest stats ${JSON.stringify(m)}`);
      assert(m.statLayers === '19' && m.statSystems === '5', 'sidebar layer/system counters render');
      assert(m.tris < 300000 && m.perfOk && m.maxTris === 300000, `triangle budget check ${m.tris}/${m.maxTris}`);
      console.log(`      HDD unique mesh tris = ${m.tris} (budget ${m.maxTris})`);
    });

    await test('Macro bar UI switches cutaway / assembled / exploded / radial states cleanly', async () => {
      await clickUi(pageA, '#stage .macro-switch button[data-macro="assembled"]');
      let st = await pageA.evaluate(() => ({ macro: window.__isomer.engine.getExplodeState().macro, target: window.__isomer.engine.getExplodeState().target, cut: window.__isomer.engine.getCutaway().enabled }));
      assert(st.macro === 'assembled' && st.target === 0 && !st.cut, `assembled UI state ${JSON.stringify(st)}`);
      await settleMacro(pageA, 'assembled', 'key');
      const asmDelta = await pageA.evaluate(() => Math.max(0, ...[...window.__isomer.engine.parts.values()].map((p) => p.group.position.distanceTo(p.basePosition))));
      assert(asmDelta === 0, `assembled group positions equal base (delta=${asmDelta})`);

      await clickUi(pageA, '#stage .macro-switch button[data-macro="exploded"]');
      await settleMacro(pageA, 'exploded', 'key');
      const ek = await pillStats(pageA);
      assert(ek.count === 9 && ek.overlaps.length === 0, `exploded key pills ${JSON.stringify(ek)}`);
      const expOcc = await pageA.evaluate(() => {
        const eng = window.__isomer.engine;
        return eng.getCalloutOverlay().callouts.filter((s) => eng.getCalloutWorldAnchor(s) && eng.isCalloutOccluded(s)).map((s) => s.id);
      });
      assert(expOcc.length === 0, `exploded key has no occluded callout anchors: ${expOcc}`);

      await clickUi(pageA, '#stage .macro-switch button[data-macro="radial"]');
      await settleMacro(pageA, 'radial', 'key');
      const rk = await pillStats(pageA);
      assert(rk.count === 7 && rk.overlaps.length === 0, `radial key pills ${JSON.stringify(rk)}`);

      await clickUi(pageA, '#stage .macro-switch button[data-macro="cutaway"]');
      await settleMacro(pageA, 'cutaway', 'key');
      const ck = await pillStats(pageA);
      assert(ck.count === 8 && ck.overlaps.length === 0, `cutaway key pills ${JSON.stringify(ck)}`);
    });

    await test('Keyboard shortcuts 1/2/3/4, L labels cycle, ? help & Escape close work', async () => {
      await pressKey(pageA, '3');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().macro)) === 'exploded', 'key 3 -> exploded');
      await pressKey(pageA, '4');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().macro)) === 'radial', 'key 4 -> radial');
      await pressKey(pageA, '1');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().macro)) === 'assembled', 'key 1 -> assembled');
      await pressKey(pageA, '2');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().macro)) === 'cutaway', 'key 2 -> cutaway');
      await settleMacro(pageA, 'cutaway', 'key');
      await pressKey(pageA, 'l');
      assert((await pageA.evaluate(() => window.__isomer.engine.getLabelsMode())) === 'all', 'l -> all labels');
      await pressKey(pageA, 'l');
      assert((await pageA.evaluate(() => window.__isomer.engine.getLabelsMode())) === 'off', 'l -> off labels');
      await pressKey(pageA, 'l');
      assert((await pageA.evaluate(() => window.__isomer.engine.getLabelsMode())) === 'key', 'l -> key labels');
      await pressKey(pageA, '?');
      assert((await pageA.evaluate(() => !document.getElementById('help-modal').hidden)), '? opens help modal');
      await pressKey(pageA, 'Escape');
      assert((await pageA.evaluate(() => document.getElementById('help-modal').hidden)), 'Escape closes help modal');
    });

    await test('Explode algorithm buttons, slider input, cutaway axis/power/flip/scope buttons work', async () => {
      await clickUi(pageA, '.left-dock [data-exp-mode="axial"]');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().mode)) === 'axial', 'axial explode mode selected');
      await clickUi(pageA, '.left-dock [data-exp-mode="radial"]');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().mode)) === 'radial', 'radial explode mode selected');
      await clickUi(pageA, '.left-dock [data-exp-mode="hierarchical"]');
      assert((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().mode)) === 'hierarchical', 'hierarchical explode mode restored');

      await pageA.evaluate(() => {
        const s = document.getElementById('explode-slider');
        s.value = '65';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      });
      assert(Math.abs((await pageA.evaluate(() => window.__isomer.engine.getExplodeState().target)) - 0.65) < 1e-6, 'explode slider sets target=0.65');

      await clickUi(pageA, '.axis-chip[data-axis="z"]');
      let cut = await pageA.evaluate(() => window.__isomer.engine.getCutaway());
      assert(cut.enabled && cut.axis === 'z', `z axis cutaway active: ${JSON.stringify(cut)}`);
      await clickUi(pageA, '.axis-chip[data-axis="diagonal"]');
      assert((await pageA.evaluate(() => window.__isomer.engine.getCutaway().axis)) === 'diagonal', '45° diagonal section axis works');
      const cBefore = await pageA.evaluate(() => window.__isomer.engine.getCutaway());
      await clickUi(pageA, '#btn-section-flip');
      assert((await pageA.evaluate(() => window.__isomer.engine.getCutaway().flipped)) !== cBefore.flipped, 'section flip toggles flipped');
      await clickUi(pageA, '#btn-section-scope');
      assert((await pageA.evaluate(() => window.__isomer.engine.getCutaway().scope)) !== cBefore.scope, 'section scope toggles all/shell');
      const pBefore = await pageA.evaluate(() => window.__isomer.engine.getCutaway().enabled);
      await clickUi(pageA, '#btn-section-power');
      assert((await pageA.evaluate(() => window.__isomer.engine.getCutaway().enabled)) === !pBefore, 'section power toggles cutaway');
    });

    await test('5-toggle cutaway geometries reach a stable renderer memory plateau', async () => {
      await settleMacro(pageA, 'cutaway', 'key');
      const seq = [];
      for (let i = 0; i < 5; i++) {
        await pageA.evaluate((on) => {
          const eng = window.__isomer.engine;
          if (on) eng.applyMacroView('cutaway', { immediate: true, silentTelemetry: true });
          else eng.applyMacroView('exploded', { immediate: true, silentTelemetry: true });
          eng.scene.updateMatrixWorld(true);
          eng.renderer.render(eng.scene, eng.camera);
        }, i % 2 === 0);
        seq.push(await pageA.evaluate(() => window.__isomer.engine.renderer.info.memory.geometries));
      }
      await pageA.evaluate(() => {
        const eng = window.__isomer.engine;
        eng.applyMacroView('cutaway', { immediate: true, silentTelemetry: true });
        eng.scene.updateMatrixWorld(true);
        eng.renderer.render(eng.scene, eng.camera);
      });
      const last = await pageA.evaluate(() => window.__isomer.engine.renderer.info.memory.geometries);
      seq.push(last);
      assert(seq[seq.length - 1] === seq[seq.length - 2] && seq[seq.length - 2] === seq[seq.length - 3], `geometry memory did not plateau: ${seq}`);
      console.log(`      geometry sequence across cutaway toggles = [${seq.join(' → ')}]`);
    });

    await test('Tree selection, eye visibility toggle, Show all, and callout pill click select parts', async () => {
      await settleMacro(pageA, 'exploded', 'all');
      await clickUi(pageA, '#system-tree [data-select-id="platter-2"]');
      assert((await pageA.evaluate(() => window.__isomer.engine.getSelectedIds())).includes('platter-2'), 'tree click selects platter-2');
      await clickUi(pageA, '#system-tree [data-eye-id="platter-2"]');
      assert(!(await pageA.evaluate(() => window.__isomer.engine.isNodeVisible('platter-2'))), 'eye button hides platter-2');
      await clickUi(pageA, '#system-tree [data-eye-id="platter-2"]');
      assert(await pageA.evaluate(() => window.__isomer.engine.isNodeVisible('platter-2')), 'eye button unhides platter-2');
      await clickUi(pageA, '#btn-show-all');
      await clickUi(pageA, '.isomer-callout[data-callout-id="c-platters"]');
      assert((await pageA.evaluate(() => window.__isomer.engine.getSelectedIds())).includes('platter-3'), 'callout pill click selects its target node platter-3');
      await pageA.evaluate(() => window.__isomer.engine.select(null));
    });

    await test('Language switch EN → தமிழ் updates UI, Tamil labels, and clean Tamil magnet-grade spec', async () => {
      await settleMacro(pageA, 'cutaway', 'key');
      await clickUi(pageA, '.lang-switch [data-lang="ta"]');
      await clickUi(pageA, '[data-right-tab="inspect"]');
      const taInfo = await pageA.evaluate(() => {
        const eng = window.__isomer.engine;
        const targetNode = eng.manifest.nodes.find((n) => (n.specs || []).some((s) => s.value === 'Sintered NdFeB'));
        eng.select([targetNode.id], { primaryId: targetNode.id });
        window.__isomer.openTab('inspect');
        const specVals = [...document.querySelectorAll('#tab-inspect .spec-row strong')].map((el) => el.textContent);
        const pillTexts = [...document.querySelectorAll('.isomer-callout')].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.textContent);
        return {
          docLang: document.documentElement.lang,
          appLang: window.__isomer.getLanguage(),
          engLang: eng.getLanguage(),
          specVals,
          pillTamilCount: pillTexts.filter((t) => /[\u0B80-\u0BFF]/.test(t || '')).length,
          pillVisible: pillTexts.length,
        };
      });
      assert(taInfo.docLang === 'ta' && taInfo.appLang === 'ta' && taInfo.engLang === 'ta', `lang switch state ${JSON.stringify(taInfo)}`);
      assert(taInfo.pillVisible > 0 && taInfo.pillTamilCount === taInfo.pillVisible, 'visible callout pills render Tamil labels');
      assert(taInfo.specVals.includes('நெயோடைமியம் போரான் காந்தம்'), `Tamil NdFeB value present cleanly: ${taInfo.specVals}`);
      assert(!taInfo.specVals.some((s) => s.includes('NdFeB')), 'Tamil NdFeB spec does not contain Latin NdFeB');
      await clickUi(pageA, '.lang-switch [data-lang="en"]');
      await pageA.evaluate(() => window.__isomer.engine.select(null));
      assert((await pageA.evaluate(() => document.documentElement.lang)) === 'en', 'switch back to English');
    });

    await test('HDD 8-step lesson UI navigation, completion card, 6-question quiz 100%, local xAPI logs', async () => {
      await clickUi(pageA, '[data-right-tab="lesson"]');
      await clickUi(pageA, '#btn-start-lesson');
      await clickUi(pageA, '#btn-lesson-playpause'); // pause autoplay for deterministic stepping
      let ls = await pageA.evaluate(() => window.__isomer.engine.lesson.getState());
      assert(ls.active && ls.index === 0 && ls.total === 8, `lesson started ${JSON.stringify(ls)}`);
      await clickUi(pageA, '#btn-lesson-next');
      assert((await pageA.evaluate(() => window.__isomer.engine.lesson.getState().index)) === 1, 'lesson next -> index 1');
      await clickUi(pageA, '#btn-lesson-prev');
      assert((await pageA.evaluate(() => window.__isomer.engine.lesson.getState().index)) === 0, 'lesson prev -> index 0');
      await clickUi(pageA, '[data-roadmap-index="3"]');
      await pageA.evaluate(() => window.__isomer.engine.lesson.pause());
      assert((await pageA.evaluate(() => window.__isomer.engine.lesson.getState().index)) === 3, 'roadmap jump -> index 3');
      for (let k = 0; k < 12; k++) {
        const done = await pageA.evaluate(() => window.__isomer.engine.lesson.getState().completed);
        if (done) break;
        await clickUi(pageA, '#btn-lesson-next');
      }
      const completeInfo = await pageA.evaluate(() => ({
        completed: window.__isomer.engine.lesson.getState().completed,
        card: Boolean(document.getElementById('lesson-complete-card')),
        quizBtn: Boolean(document.getElementById('btn-open-quiz')),
      }));
      assert(completeInfo.completed && completeInfo.card && completeInfo.quizBtn, `lesson complete card shown ${JSON.stringify(completeInfo)}`);

      await clickUi(pageA, '#btn-open-quiz');
      const sBefore = await pageA.evaluate(() => window.__isomer.engine.telemetry.getRecentStatements().length);
      await runQuiz(pageA, [2, 3, 0, 1, 2, 3]);
      await pageA.screenshot({ path: '/tmp/e2e-hdd-quiz.png', animations: 'disabled' }).catch(() => {});
      const tel = await pageA.evaluate((sBefore) => {
        const tb = window.__isomer.engine.telemetry;
        const stmts = tb.getRecentStatements().slice(sBefore);
        const lti = window.__isomer.lti.getStatus();
        return {
          scoredQuiz: stmts.some((s) => s.verb?.id === 'http://adlnet.gov/expapi/verbs/scored' && s.result?.completion === true && s.result?.success === true && s.result?.score?.raw === 100),
          completed: stmts.some((s) => s.verb?.id === 'http://adlnet.gov/expapi/verbs/completed' && s.result?.score?.raw === 100),
          endpoint: tb.config.endpoint,
          scormStatus: tb.scormStatus(),
          ltiMode: lti.mode,
          ltiBadge: lti.badge,
          ltiAllowsStar: window.__isomer.lti.isOriginAllowed('*'),
          ltiPostsStandalone: window.__isomer.lti.postToParent({ subject: 'lti.frameResize', height: 940 }),
        };
      }, sBefore);
      assert(tel.scoredQuiz && tel.completed, `xAPI scored+completed 100% logged locally ${JSON.stringify(tel)}`);
      assert(tel.endpoint === undefined && tel.scormStatus === 'Standalone (no SCORM API)', 'no external LRS endpoint or SCORM RTE attached in standalone');
      assert(tel.ltiMode === 'standalone' && tel.ltiBadge === 'Standalone — local learning log' && !tel.ltiAllowsStar && tel.ltiPostsStandalone === false, `honest local LTI status ${JSON.stringify(tel)}`);
    });

    await test('Origin-checked LMS postMessage rejects non-allowlisted origins without applying payload', async () => {
      const sec = await pageA.evaluate(() => {
        const tb = window.__isomer.engine.telemetry;
        window.dispatchEvent(new MessageEvent('message', {
          origin: 'https://untrusted-lms.invalid',
          data: { source: 'isomer-lms-host', type: 'ISOMER_INIT', payload: { xapiEndpoint: 'https://untrusted-lms.invalid/lrs' } },
        }));
        return {
          endpointUnchanged: tb.config.endpoint === undefined || String(tb.config.endpoint).indexOf('untrusted-lms') === -1,
          rejectedLogged: tb.getRecentEnvelopes().some((e) => e.type === 'security.originRejected'),
        };
      });
      assert(sec.endpointUnchanged && sec.rejectedLogged, `origin security ${JSON.stringify(sec)}`);
    });

    await test('SCORM 2004 bridge writes completion/score and pass threshold >=60 to host RTE API when present', async () => {
      const scorm = await pageA.evaluate(() => {
        const tb = window.__isomer.engine.telemetry;
        window.__scormWrites = [];
        window.API_1484_11 = {
          Initialize: () => 'true',
          SetValue: (k, v) => { window.__scormWrites.push([k, v]); return 'true'; },
          Commit: () => 'true',
          Terminate: () => 'true',
        };
        const statusBefore = tb.scormStatus();
        tb.recordCompleted(10, 59);
        const failWrites = window.__scormWrites.slice();
        window.__scormWrites = [];
        tb.recordCompleted(10, 60);
        const passWrites = window.__scormWrites.slice();
        delete window.API_1484_11;
        return { statusBefore, failWrites, passWrites };
      });
      const val = (w, k) => w.filter((x) => x[0] === k).map((x) => x[1]).pop();
      assert(scorm.statusBefore === 'SCORM 2004', `detects SCORM 2004 when mock present (${scorm.statusBefore})`);
      assert(val(scorm.failWrites, 'cmi.completion_status') === 'completed' && val(scorm.failWrites, 'cmi.success_status') === 'failed' && val(scorm.failWrites, 'cmi.score.raw') === '59', `59 -> failed: ${JSON.stringify(scorm.failWrites)}`);
      assert(val(scorm.passWrites, 'cmi.success_status') === 'passed' && val(scorm.passWrites, 'cmi.score.raw') === '60', `60 -> passed: ${JSON.stringify(scorm.passWrites)}`);
    });

    await test('Manifest Studio modal tabs render; invalid JSON import keeps current model', async () => {
      await clickUi(pageA, '#btn-open-manifest-2');
      assert(await pageA.evaluate(() => !document.getElementById('manifest-modal').hidden), 'Manifest Studio opens');
      await clickUi(pageA, '[data-manifest-tab="json"]');
      const jsonOk = await pageA.evaluate(() => !document.getElementById('manifest-pane-json').hidden && (document.getElementById('manifest-json-pre').textContent || '').length > 100);
      assert(jsonOk, 'JSON tab shows manifest JSON');
      await clickUi(pageA, '[data-manifest-tab="schema"]');
      await pageA.waitForTimeout(500);
      const schOk = await pageA.evaluate(() => !document.getElementById('manifest-pane-schema').hidden && (document.getElementById('manifest-schema-pre').textContent || '').length > 20);
      assert(schOk, 'Schema tab shows manifest schema');

      await pageA.setInputFiles('#manifest-file-input', {
        name: 'not-a-manifest.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{"not":"a-valid-manifest","nodes":"bad"}'),
      });
      await sleep(800);
      const kept = await pageA.evaluate(() => window.__isomer.engine.manifest.nodes.length === 19);
      assert(kept, 'invalid JSON import leaves current 19-node model intact');
      await pressKey(pageA, 'Escape');
      assert(await pageA.evaluate(() => document.getElementById('manifest-modal').hidden), 'modal closes on Escape');
    });

    await test('Valid JSON file import via Manifest Studio loads a new manifest cleanly', async () => {
      const payload = await pageA.evaluate(() => {
        const m = JSON.parse(JSON.stringify(window.__isomer.engine.manifest));
        m.id = 'hdd-import-e2e';
        m.title = 'Imported HDD E2E';
        return JSON.stringify(m);
      });
      await clickUi(pageA, '#btn-open-manifest-2');
      await pageA.setInputFiles('#manifest-file-input', { name: 'hdd-import-e2e.json', mimeType: 'application/json', buffer: Buffer.from(payload) });
      await pageA.waitForFunction(() => window.__isomer.engine.manifest?.id === 'hdd-import-e2e' && window.__isomer.engine.manifest?.nodes?.length === 19, null, { timeout: 120000 });
      const ok = await pageA.evaluate(() => ({ nodes: window.__isomer.engine.manifest.nodes.length, callouts: window.__isomer.engine.manifest.callouts.length, modalOpen: !document.getElementById('manifest-modal').hidden }));
      assert(ok.nodes === 19 && ok.callouts >= 12, `imported manifest loaded ${JSON.stringify(ok)}`);
      await pressKey(pageA, 'Escape');
    });

    await test('11-node gearbox auto-curates callouts & 6 lesson steps at runtime and 6-question quiz scores 100%', async () => {
      await clickUi(pageA, '#btn-open-manifest-2');
      await clickUi(pageA, '#btn-load-gearbox');
      await pageA.waitForFunction(() => window.__isomer.engine.manifest?.nodes?.length === 11 && window.__isomer.engine.manifest?.id !== 'hdd-3p5-rev-c' && window.__isomer.engine.lessonSteps?.length > 1, null, { timeout: 120000 });
      const gb = await pageA.evaluate(() => {
        const eng = window.__isomer.engine;
        eng.lesson.pause();
        eng.lesson.stop();
        return {
          id: eng.manifest.id,
          nodes: eng.manifest.nodes.length,
          autoCallouts: eng.manifest.callouts.length,
          validTargets: eng.manifest.callouts.every((c) => eng.manifest.nodes.some((n) => n.id === c.targetId)),
          lessonSteps: eng.lessonSteps.length,
        };
      });
      assert(gb.nodes === 11 && gb.autoCallouts >= 11 && gb.autoCallouts <= 14 && gb.validTargets && gb.lessonSteps === 6, `gearbox auto-curation ${JSON.stringify(gb)}`);
      console.log(`      gearbox auto-curated: ${gb.autoCallouts} callout pins, ${gb.lessonSteps} lesson steps from pure JSON`);
      await settleMacro(pageA, 'exploded', 'key');
      await clickUi(pageA, '[data-right-tab="lesson"]');
      const heroBody = await pageA.evaluate(() => document.querySelector('#tab-lesson .lesson-hero p')?.textContent || '');
      assert(heroBody.includes('system overview') && !heroBody.includes('magnetic bits') && !heroBody.includes('Eight choreographed'), `generic non-HDD lesson hero copy: ${heroBody}`);
      await clickUi(pageA, '#btn-open-quiz');
      await runQuiz(pageA, [0, 3, 2, 1, 0, 3]);
    });

    await test('Reload HDD via Manifest Studio restores 19-node curated HDD cleanly', async () => {
      await clickUi(pageA, '#btn-open-manifest-2');
      await clickUi(pageA, '#btn-reload-hdd');
      await pageA.waitForFunction(() => window.__isomer.engine.manifest?.id === 'hdd-3p5-rev-c' && window.__isomer.engine.manifest?.nodes?.length === 19 && window.__isomer.engine.manifest?.callouts?.length === 15, null, { timeout: 120000 });
      const st = await pageA.evaluate(() => ({ lessons: window.__isomer.engine.lessonSteps.length, lang: document.documentElement.lang }));
      assert(st.lessons === 8, `reloaded HDD lesson steps ${st.lessons}`);
    });

    await test('WebGL app has 0 console errors, 0 page errors, and 0 external network requests', async () => {
      await sleep(500);
      assert(issA.consoleErrors.length === 0, `consoleErrors: ${JSON.stringify(issA.consoleErrors.slice(0, 5))}`);
      assert(issA.pageErrors.length === 0, `pageErrors: ${JSON.stringify(issA.pageErrors.slice(0, 5))}`);
      assert(issA.externalRequests.length === 0, `externalRequests: ${JSON.stringify(issA.externalRequests.slice(0, 5))}`);
    });
    await ctxA.close();

    // =========================================================================
    // Page B: <isomer-viewer> custom element demo
    // =========================================================================
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 940 } });
    const pageB = await ctxB.newPage();
    pageB.setDefaultTimeout(120000);
    const issB = watchPage(pageB);

    await test('<isomer-viewer> boots on element-demo.html and loads manifest via .manifest property', async () => {
      await pageB.goto(`${BASE}/element-demo.html`, { waitUntil: 'domcontentloaded' });
      await pageB.waitForFunction(() => window.__demoViewer?.engine?.manifest?.nodes?.length === 19 && Boolean(window.__demoViewer.engine), null, { timeout: 120000 });
      await pageB.waitForTimeout(800);
      const info = await pageB.evaluate(() => ({
        defined: Boolean(customElements.get('isomer-viewer')),
        hasEngine: document.getElementById('demo-status').dataset.hasEngine,
        log: document.getElementById('demo-log').textContent,
        shadowless: !window.__demoViewer.shadowRoot,
        pills: [...document.querySelectorAll('#demo-viewer .isomer-callout')].length,
      }));
      assert(info.defined && info.hasEngine === 'true' && info.shadowless, `custom element defined and running ${JSON.stringify(info)}`);
      assert(info.log.includes('19 layers'), `demo log reports 19 layers: ${info.log}`);
    });

    await test('<isomer-viewer> setMacro buttons, setLanguage button, and custom events work', async () => {
      await clickUi(pageB, '.toolbar button[data-macro="exploded"]');
      assert(await pageB.evaluate(() => window.__demoViewer.engine.getExplodeState().macro === 'exploded' && document.getElementById('demo-status').dataset.macro === 'exploded'), 'setMacro exploded via button');
      await clickUi(pageB, '#demo-lang');
      const ta = await pageB.evaluate(() => ({ attr: window.__demoViewer.getAttribute('lang'), engLang: window.__demoViewer.engine.getLanguage(), ds: document.getElementById('demo-status').dataset.lang }));
      assert(ta.attr === 'ta' && ta.engLang === 'ta' && ta.ds === 'ta', `element Tamil lang ${JSON.stringify(ta)}`);
      await clickUi(pageB, '#demo-lang');
      assert(await pageB.evaluate(() => window.__demoViewer.getAttribute('lang') === 'en' && window.__demoViewer.engine.getLanguage() === 'en'), 'element back to English');

      const evs = await pageB.evaluate(async () => {
        const v = window.__demoViewer;
        window.__ceLog = [];
        v.addEventListener('isomer-selection', (e) => window.__ceLog.push(['sel', JSON.stringify(e.detail)]));
        v.addEventListener('isomer-lesson', () => window.__ceLog.push(['lesson']));
        v.engine.select('platter-1');
        v.engine.lesson.start(0);
        v.engine.lesson.stop();
        return { n: window.__ceLog.length, kinds: window.__ceLog.map((x) => x[0]) };
      });
      assert(evs.kinds.includes('sel') && evs.kinds.includes('lesson'), `custom element selection/lesson events fired ${JSON.stringify(evs)}`);
    });

    await test('<isomer-viewer> Detach & Re-attach button disposes cleanly and rebuilds on reconnect', async () => {
      const beforeCount = await pageB.evaluate(() => Number(document.getElementById('demo-status').dataset.readyCount || 0));
      await clickUi(pageB, '#demo-toggle-mount');
      assert(await pageB.evaluate(() => !window.__demoViewer.isConnected && window.__demoViewer.engine === null), 'disconnected element disposed engine');
      await clickUi(pageB, '#demo-toggle-mount');
      await pageB.waitForFunction(() => Boolean(window.__demoViewer.isConnected && window.__demoViewer.engine && window.__demoViewer.engine.manifest?.nodes?.length === 19), null, { timeout: 120000 });
      await pageB.waitForFunction((prev) => Number(document.getElementById('demo-status').dataset.readyCount || 0) > prev, beforeCount, { timeout: 120000 });
      assert(await pageB.evaluate(() => document.getElementById('demo-status').dataset.connected === 'true'), 'reconnected element status connected=true');
    });

    await test('Programmatic <isomer-viewer> with gearbox manifest auto-curates and cleans up on remove()', async () => {
      const info = await pageB.evaluate(async () => {
        const el = document.createElement('isomer-viewer');
        el.style.cssText = 'position:fixed;left:0;top:0;width:820px;height:600px;z-index:99999;';
        const ready = new Promise((resolve) => el.addEventListener('isomer-ready', () => resolve(true), { once: true }));
        el.manifest = JSON.parse(JSON.stringify(window.__gearboxManifest));
        document.body.appendChild(el);
        await ready;
        el.setMacro('cutaway');
        const out = {
          nodes: el.engine.manifest.nodes.length,
          callouts: el.engine.manifest.callouts.length,
          lessons: el.engine.lessonSteps.length,
          macro: el.engine.getExplodeState().macro,
          inLightDom: Boolean(el.querySelector('canvas')),
        };
        el.remove();
        out.engineAfterRemove = el.engine;
        return out;
      });
      assert(info.nodes === 11 && info.callouts >= 11 && info.lessons === 6 && info.macro === 'cutaway' && info.inLightDom && info.engineAfterRemove === null, `programmatic gearbox element ${JSON.stringify(info)}`);
    });

    await test('<isomer-viewer> src attribute fetches JSON manifest and emits isomer-error on invalid manifest', async () => {
      const gbJson = await pageB.evaluate(() => JSON.stringify(window.__gearboxManifest));
      await pageB.route('**/mock-gb.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: gbJson }));
      await pageB.route('**/invalid-manifest-payload.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"broken-manifest","nodes":"not-an-array"}' }));
      const out = await pageB.evaluate(async () => {
        const mk = (id, src) => {
          const el = document.createElement('isomer-viewer');
          el.id = id;
          el.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:450px;z-index:99999;';
          const done = new Promise((resolve) => {
            el.addEventListener('isomer-ready', () => resolve('ready'), { once: true });
            el.addEventListener('isomer-error', (e) => resolve('error:' + e.detail.message), { once: true });
          });
          el.setAttribute('src', src);
          document.body.appendChild(el);
          return { el, done };
        };
        const a = mk('src-ok-viewer', '/mock-gb.json');
        const okRes = await a.done;
        const okNodes = a.el.engine?.manifest?.nodes?.length || 0;
        a.el.remove();

        const b = mk('src-invalid-viewer', '/invalid-manifest-payload.json');
        const errRes = await b.done;
        const errStatus = b.el.querySelector('.isomer-ce-status')?.textContent || '';
        b.el.remove();
        return { okRes, okNodes, errRes, errStatus };
      });
      assert(out.okRes === 'ready' && out.okNodes === 11, `src manifest load ${JSON.stringify(out)}`);
      assert(out.errRes.startsWith('error:') && out.errStatus.length > 0, `404 emits isomer-error ${JSON.stringify(out)}`);
    });

    await test('<isomer-viewer> page has 0 console errors, 0 page errors, 0 external requests', async () => {
      await sleep(400);
      assert(issB.consoleErrors.length === 0, `consoleErrors: ${JSON.stringify(issB.consoleErrors.slice(0, 5))}`);
      assert(issB.pageErrors.length === 0, `pageErrors: ${JSON.stringify(issB.pageErrors.slice(0, 5))}`);
      assert(issB.externalRequests.length === 0, `externalRequests: ${JSON.stringify(issB.externalRequests.slice(0, 5))}`);
    });
    await ctxB.close();

    // =========================================================================
    // Page C: ?forceNoWebGL=1 2D fallback (full app and custom element)
    // =========================================================================
    const ctxC = await browser.newContext({ viewport: { width: 1440, height: 940 } });
    const pageC = await ctxC.newPage();
    pageC.setDefaultTimeout(90000);
    const issC = watchPage(pageC);

    await test('?forceNoWebGL=1 runs labeled 2D SVG schematic fallback with macro, cutaway, labels, lesson support', async () => {
      await pageC.goto(`${BASE}/?forceNoWebGL=1`, { waitUntil: 'domcontentloaded' });
      await pageC.waitForFunction(() => window.__isomer?.engine?.manifest?.nodes?.length === 19, null, { timeout: 90000 });
      await pageC.waitForTimeout(400);
      const base = await pageC.evaluate(() => {
        window.__isomer.engine.setLabelsMode('all');
        const svg = document.querySelector('#engine-mount svg.fallback-svg');
        const b = svg?.getBoundingClientRect();
        const callouts = [...document.querySelectorAll('#engine-mount .isomer-callout')].filter((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 2);
        return { isFb: window.__isomer.isFallback(), mode: document.body.dataset.engineMode, svgW: b?.width || 0, calloutCount: callouts.length };
      });
      assert(base.isFb && base.mode === '2d' && base.svgW > 100 && base.calloutCount >= 6, `2D fallback renders ${JSON.stringify(base)}`);
      await clickUi(pageC, '#stage .macro-switch button[data-macro="exploded"]');
      assert(await pageC.evaluate(() => window.__isomer.engine.getExplodeState().macro === 'exploded' && window.__isomer.engine.getExplodeState().target === 1), '2D fallback exploded macro works');
      await clickUi(pageC, '#stage .macro-switch button[data-macro="cutaway"]');
      assert(await pageC.evaluate(() => window.__isomer.engine.getCutaway().enabled === true), '2D fallback cutaway enabled');
      await clickUi(pageC, '[data-right-tab="lesson"]');
      await clickUi(pageC, '#btn-start-lesson');
      assert(await pageC.evaluate(() => window.__isomer.engine.lesson.getState().active), '2D fallback lesson director starts');
      await clickUi(pageC, '#btn-lesson-exit');
      assert(!(await pageC.evaluate(() => window.__isomer.engine.lesson.getState().active)), '2D fallback lesson exit stops lesson');
    });

    await test('element-demo.html?forceNoWebGL=1 runs <isomer-viewer> on 2D FallbackEngine cleanly', async () => {
      await pageC.goto(`${BASE}/element-demo.html?forceNoWebGL=1`, { waitUntil: 'domcontentloaded' });
      await pageC.waitForFunction(() => window.__demoViewer?.engine && window.__demoViewer.engine.manifest?.nodes?.length === 19 && document.querySelector('#demo-viewer .fallback-svg'), null, { timeout: 90000 });
      await clickUi(pageC, '.toolbar button[data-macro="radial"]');
      assert(await pageC.evaluate(() => window.__demoViewer.engine.getExplodeState().macro === 'radial' && Boolean(document.querySelector('#demo-viewer .fallback-svg'))), '<isomer-viewer> 2D fallback macro works');
    });

    await test('2D fallback pages have 0 console errors, 0 page errors, 0 external requests', async () => {
      await sleep(300);
      assert(issC.consoleErrors.length === 0, `consoleErrors: ${JSON.stringify(issC.consoleErrors.slice(0, 5))}`);
      assert(issC.pageErrors.length === 0, `pageErrors: ${JSON.stringify(issC.pageErrors.slice(0, 5))}`);
      assert(issC.externalRequests.length === 0, `externalRequests: ${JSON.stringify(issC.externalRequests.slice(0, 5))}`);
    });
    await ctxC.close();
  } finally {
    await browser.close();
    stopServer();
  }

  console.log(`\nE2E SUMMARY: ${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  FAILED: ${f.name} -> ${f.error}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('E2E fatal error:', e);
  process.exit(1);
});
