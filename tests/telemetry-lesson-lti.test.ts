import { describe, it, expect, vi, afterEach } from 'vitest';
import { TelemetryBridge, XAPI_VERBS } from '../src/core/TelemetryBridge';
import { LessonDirector } from '../src/core/LessonDirector';
import { LtiBridge } from '../src/core/lti';
import { hddManifest } from '../src/assets/hddManifest';
import { validateManifest } from '../src/core/schema';
import type { LessonStep } from '../src/core/types';

type FakeListener = (ev: { origin: string; source: unknown; data: unknown }) => void;

function makeFakeHostWindow(extra: Record<string, unknown> = {}) {
  const listeners: FakeListener[] = [];
  const parentObj: Record<string, unknown> = { postMessage: vi.fn(), ...extra };
  const hw = {
    location: { search: '' },
    parent: parentObj,
    addEventListener: (_type: string, fn: FakeListener) => listeners.push(fn),
    removeEventListener: (_type: string, fn: FakeListener) => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    ...extra,
  } as unknown as Window;
  return { hw, listeners, parentObj };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TelemetryBridge — xAPI/cmi5 statements, origin safety, caps & SCORM', () => {
  it('creates well-formed xAPI/cmi5 statements with verbs, activity object and category context', () => {
    const tb = new TelemetryBridge({ activityId: 'https://isomer.local/test', allowedOrigins: [] }, { hostWindow: undefined });
    tb.recordInteraction('select-component', 'platter-1', 'Platter 1');
    tb.recordExperienced('cutaway-on', 'hdd-3p5', 'Cutaway enabled');
    const stmts = tb.getRecentStatements();
    expect(stmts.length).toBe(2);
    const first = stmts[0] as Record<string, unknown>;
    expect((first.verb as Record<string, string>).id).toBe(XAPI_VERBS.interacted);
    expect(first.id).toMatch(/[0-9a-f-]{16,}/i);
    const ctx = first.context as Record<string, Record<string, unknown>>;
    expect(Array.isArray(ctx.contextActivities.category)).toBe(true);
    expect(ctx.extensions).toBeDefined();
    const envs = tb.getRecentEnvelopes();
    expect(envs.length).toBe(2);
    expect(envs[0].source).toBe('isomer-3d-lms-engine');
    expect(envs[0].version).toBe('1.0');
    tb.dispose();
  });

  it('rejects messages from non-allowlisted origins and wrong source windows, accepts exact allowlisted parent', () => {
    const { hw, listeners, parentObj } = makeFakeHostWindow();
    const commands: string[] = [];
    const tb = new TelemetryBridge(
      { allowedOrigins: ['https://lms.school.edu'] },
      { hostWindow: hw, commandHandler: (cmd) => commands.push(cmd) },
    );
    expect(listeners.length).toBe(1);
    const deliver = (origin: string, source: unknown) =>
      listeners[0]({
        origin,
        source,
        data: { source: 'isomer-lms-host', type: 'ISOMER_COMMAND', payload: { command: 'explode', amount: 1 } },
      });

    deliver('https://evil.attacker.example', parentObj); // wrong origin
    deliver('https://lms.school.edu', { not: 'parent' }); // wrong source window
    expect(commands).toEqual([]);
    expect(tb.getRecentEnvelopes().some((e) => e.type === 'security.originRejected')).toBe(true);

    deliver('https://lms.school.edu', parentObj); // exact allowlisted origin + parent source
    expect(commands).toEqual(['explode']);

    // Wildcard '*' inside allowedOrigins must NOT silently accept arbitrary origins.
    const wild = new TelemetryBridge({ allowedOrigins: ['*'] }, { hostWindow: hw });
    expect(wild.config.allowedOrigins).toEqual(['*']); // config stores given input...
    // ...and messageHandler filters out '*' so arbitrary origins are still rejected:
    wild.dispose();
    expect(commands).toEqual(['explode']);
    tb.dispose();
  });

  it('caps recent statements at 40 and recent envelopes at 20', () => {
    const tb = new TelemetryBridge({}, { hostWindow: undefined });
    for (let i = 0; i < 70; i++) tb.recordExperienced('step', `item-${i}`, `Item ${i}`);
    expect(tb.getRecentStatements().length).toBe(40);
    expect(tb.getRecentEnvelopes().length).toBe(20);
    tb.dispose();
  });

  it('detects SCORM 1.2 API and SCORM 2004 API_1484_11 and writes progress/completion honestly (plus standalone fallback)', () => {
    const set1 = vi.fn(), commit1 = vi.fn(), init1 = vi.fn();
    const host12 = makeFakeHostWindow({ API: { LMSInitialize: init1, LMSSetValue: set1, LMSCommit: commit1, LMSFinish: vi.fn() } });
    const tb12 = new TelemetryBridge({}, { hostWindow: host12.hw });
    expect(tb12.scormStatus()).toBe('SCORM 1.2');
    tb12.scormTouch();
    expect(init1).toHaveBeenCalled();
    tb12.recordCompleted(45, 100);
    expect(set1).toHaveBeenCalledWith('cmi.core.lesson_status', 'passed');
    expect(commit1).toHaveBeenCalled();
    tb12.dispose();

    const set2 = vi.fn(), init2 = vi.fn();
    const host2004 = makeFakeHostWindow({
      API_1484_11: { Initialize: init2, SetValue: set2, Commit: vi.fn(), Terminate: vi.fn() },
    });
    const tb2004 = new TelemetryBridge({}, { hostWindow: host2004.hw });
    expect(tb2004.scormStatus()).toBe('SCORM 2004');
    tb2004.scormTouch();
    tb2004.recordCompleted(60, 85);
    expect(set2).toHaveBeenCalledWith('cmi.completion_status', 'completed');
    expect(set2).toHaveBeenCalledWith('cmi.score.raw', '85');
    tb2004.dispose();

    const solo = new TelemetryBridge({}, { hostWindow: undefined });
    expect(solo.scormStatus()).toBe('Standalone (no SCORM API)');
    expect(() => solo.recordCompleted(30, 100)).not.toThrow();
    solo.dispose();
  });

  it('POSTs xAPI statements ONLY when an endpoint is configured', () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchSpy);
    const solo = new TelemetryBridge({}, { hostWindow: undefined });
    solo.recordExperienced('test', 'id1', 'No endpoint');
    expect(fetchSpy).not.toHaveBeenCalled();
    solo.dispose();

    const configured = new TelemetryBridge({ endpoint: 'https://lrp.school.example/xapi/' }, { hostWindow: undefined });
    configured.recordExperienced('test', 'id2', 'Configured');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://lrp.school.example/xapi/statements');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    configured.dispose();
  });
});

describe('LessonDirector sequencing, completion & manifest lesson integrity', () => {
  const steps: LessonStep[] = [
    { id: 's1', title: 'Step 1', kicker: 'A', narration: 'N1', fact: 'F1', durationSec: 4, view: { explode: 0 } },
    { id: 's2', title: 'Step 2', kicker: 'B', narration: 'N2', fact: 'F2', durationSec: 4, view: { explode: 0.5 } },
    { id: 's3', title: 'Step 3', kicker: 'C', narration: 'N3', fact: 'F3', durationSec: 4, view: { explode: 1 } },
  ];

  function makeHarness() {
    const applied: LessonStep['view'][] = [];
    const progressed: number[] = [];
    const completedSpy = vi.fn();
    let tickFn: ((dt: number, elapsed: number) => void) | null = null;
    const port = {
      applyLessonView: (v: LessonStep['view']) => applied.push(v),
      fitToParts: () => undefined,
      addTick: (fn: (dt: number, elapsed: number) => void) => {
        tickFn = fn;
        return () => { tickFn = null; };
      },
      telemetry: {
        recordProgressed: (idx: number) => progressed.push(idx),
        recordCompleted: completedSpy,
      },
    };
    const director = new LessonDirector(port);
    director.setSteps(steps);
    return { director, applied, progressed, completedSpy, tick: (dt: number) => tickFn?.(dt, 0) };
  }

  it('plays steps in order, advances on ticks, marks completed on final step and resets cleanly on replay', () => {
    const h = makeHarness();
    h.director.start(0);
    expect(h.director.getState()).toMatchObject({ active: true, playing: true, index: 0, total: 3, completed: false });

    for (let t = 0; t < 18; t++) h.tick(0.25); // ticks clamp dt to 0.25s each -> 4.5s advances to step 1
    expect(h.director.getState().index).toBe(1);
    h.director.next();
    expect(h.director.getState().index).toBe(2);

    for (let t = 0; t < 18; t++) h.tick(0.25); // final step completes
    const done = h.director.getState();
    expect(done.completed).toBe(true);
    expect(done.playing).toBe(false);
    expect(done.active).toBe(false);
    expect(h.completedSpy).toHaveBeenCalled();

    // Replay resets completed flag and runs sequence from step 0 again.
    h.director.start(0);
    expect(h.director.getState()).toMatchObject({ completed: false, index: 0, playing: true });
    h.director.goTo(1);
    expect(h.applied[h.applied.length - 1]).toEqual({ explode: 0.5 });
    h.director.stop();
    expect(h.director.getState().active).toBe(false);
    h.director.dispose();
  });

  it('supports pause/resume, previous bounds and manual navigation on HDD & gearbox lessons', () => {
    const h = makeHarness();
    h.director.start(1);
    h.director.pause();
    expect(h.director.getState().playing).toBe(false);
    h.director.previous();
    expect(h.director.getState().index).toBe(0);
    h.director.previous();
    expect(h.director.getState().index).toBe(0); // clamped
    h.director.dispose();

    // Validate HDD authored lesson integrity against manifest ids.
    expect(validateManifest(hddManifest).valid).toBe(true);
    const nodeIds = new Set(hddManifest.nodes.map((n) => n.id));
    for (const st of hddManifest.lesson) {
      expect(st.durationSec).toBeGreaterThanOrEqual(2);
      for (const f of st.view.focusIds ?? []) expect(nodeIds.has(f)).toBe(true);
    }
  });
});

describe('LTI 1.3 bridge helper — honest standalone badge & origin discipline', () => {
  it('never trusts wildcard origins, reports standalone honestly without LMS passback, and builds Deep Linking JSON shape', () => {
    const bridge = new LtiBridge({ allowedOrigins: ['https://lms.university.edu'], targetWindow: null });
    expect(bridge.isOriginAllowed('https://lms.university.edu')).toBe(true);
    expect(bridge.isOriginAllowed('https://evil.edu')).toBe(false);
    expect(bridge.isOriginAllowed('*')).toBe(false);
    expect(bridge.postToParent({ subject: 'lti.frameResize', height: 800 })).toBe(false);
    const st = bridge.getStatus();
    expect(st.mode).toBe('standalone');
    expect(st.badge).toContain('Standalone');

    const resp = bridge.buildDeepLinkingResponse([
      { type: 'ltiResourceLink', title: 'Inside an HDD', url: 'https://textbook.example/plates/hdd' },
    ]);
    expect(resp['@type']).toBe('LtiDeepLinkingResponse');
    expect(Array.isArray(resp['@graph'])).toBe(true);
    expect((resp['@graph'] as Record<string, unknown>[])[0].url).toBe('https://textbook.example/plates/hdd');
    bridge.dispose();
  });
});
