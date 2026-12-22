import type { TelemetryConfig } from './types';

export const XAPI_VERBS = {
  experienced: 'http://adlnet.gov/expapi/verbs/experienced',
  interacted: 'http://adlnet.gov/expapi/verbs/interacted',
  attempted: 'http://adlnet.gov/expapi/verbs/attempted',
  completed: 'http://adlnet.gov/expapi/verbs/completed',
  progressed: 'http://adlnet.gov/expapi/verbs/progressed',
} as const;

const CMI5_CATEGORY = 'https://w3id.org/xapi/cmi5/context/activities/category';
const CMI5_SESSION = 'https://w3id.org/xapi/cmi5/context/extensions/sessionid';

function uuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface TelemetryEnvelope {
  source: 'isomer-3d-lms-engine';
  version: '1.0';
  instanceId: string;
  timestamp: string;
  type: string;
  payload: unknown;
}

interface ScormApi {
  [key: string]: unknown;
}

/**
 * LMS bridge: xAPI/cmi5 statements, SCORM 1.2 / 2004 completion calls, and an
 * origin-checked postMessage envelope protocol. It degrades cleanly in a standalone tab.
 */
export class TelemetryBridge {
  readonly instanceId = uuid();
  readonly sessionId = uuid();
  readonly config: TelemetryConfig;
  private hostWindow: Window | undefined;
  private statements: Record<string, unknown>[] = [];
  private recentEnvelopes: TelemetryEnvelope[] = [];
  private scorm: { api: ScormApi; version: '2004' | '1.2' } | null = null;
  private scormReady = false;
  private listeners = new Set<(env: TelemetryEnvelope) => void>();
  private scormListeners = new Set<(msg: string) => void>();
  private messageHandler: (event: MessageEvent) => void;
  private activityId: string;
  private activityTitle: string;
  private commandHandler?: (command: string, args: Record<string, unknown>) => void;

  constructor(
    config: Partial<TelemetryConfig> = {},
    opts: {
      hostWindow?: Window;
      onMessage?: (env: TelemetryEnvelope) => void;
      commandHandler?: (command: string, args: Record<string, unknown>) => void;
    } = {},
  ) {
    this.hostWindow = opts.hostWindow ?? (typeof window !== 'undefined' ? window : undefined);
    const params = this.hostWindow ? new URLSearchParams(this.hostWindow.location.search) : null;
    this.activityId = config.activityId ?? params?.get('activityId') ?? 'https://isomer.local/activities/orthographic-3d';
    this.activityTitle = config.activityName ?? 'Interactive 3D Model';
    this.config = {
      endpoint: config.endpoint ?? params?.get('xapiEndpoint') ?? undefined,
      authToken: config.authToken,
      activityId: this.activityId,
      activityName: this.activityTitle,
      actor: (config.actor as Record<string, unknown> | undefined) ?? (params?.get('actor') && isObjRecord(safeJson(params.get('actor'))) ? (safeJson(params.get('actor')) as Record<string, unknown>) : undefined) ?? {
        objectType: 'Agent',
        name: 'Standalone learner',
        mbox: 'mailto:standalone@isomer.invalid',
      },
      registration: config.registration ?? params?.get('registration') ?? uuid(),
      allowedOrigins: config.allowedOrigins ?? [],
      autoConnectScorm: config.autoConnectScorm ?? true,
    };
    this.commandHandler = opts.commandHandler;

    this.messageHandler = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.source !== 'isomer-lms-host') return;
      const allowed = this.config.allowedOrigins.filter((o) => o !== '*');
      const parentRef = this.hostWindow?.parent;
      const sourceOk = !parentRef || event.source === parentRef;
      const originAllowed = sourceOk && allowed.includes(event.origin);
      if (!originAllowed) {
        this.pushEnvelope('security.originRejected', { origin: event.origin, type: data.type });
        return;
      }
      if (data.type === 'ISOMER_INIT' && isObjRecord(data.payload)) {
        const p = data.payload;
        if (typeof p.xapiEndpoint === 'string') this.config.endpoint = p.xapiEndpoint;
        if (typeof p.xapiAuth === 'string') this.config.authToken = p.xapiAuth;
        if (typeof p.activityId === 'string') this.activityId = p.activityId;
        if (isObjRecord(p.actor)) this.config.actor = p.actor;
        this.send('ISOMER_READY', this.describeCapabilities());
      } else if (data.type === 'ISOMER_COMMAND' && isObjRecord(data.payload) && typeof data.payload.command === 'string') {
        this.commandHandler?.(data.payload.command, data.payload);
      }
    };

    this.hostWindow?.addEventListener('message', this.messageHandler);
    opts.onMessage && this.listeners.add(opts.onMessage);
  }

  onEnvelope(fn: (env: TelemetryEnvelope) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onScormEvent(fn: (msg: string) => void): () => void {
    this.scormListeners.add(fn);
    return () => this.scormListeners.delete(fn);
  }

  getRecentStatements(): readonly Record<string, unknown>[] {
    return this.statements;
  }

  getRecentEnvelopes(): readonly TelemetryEnvelope[] {
    return this.recentEnvelopes;
  }

  setActivity(id: string, title: string): void {
    this.activityId = id;
    this.activityTitle = title;
    this.config.activityId = id;
    this.config.activityName = title;
  }

  describeCapabilities(): Record<string, unknown> {
    return {
      activityId: this.activityId,
      instanceId: this.instanceId,
      bridge: ['xapi', 'cmi5-context', 'scorm-1.2', 'scorm-2004', 'postmessage'],
      scormDetected: this.scormStatus(),
      xapiConfigured: Boolean(this.config.endpoint),
    };
  }

  scormStatus(): string {
    const found = this.findScorm();
    return found ? `SCORM ${found.version}` : 'Standalone (no SCORM API)';
  }

  handshake(): void {
    this.send('ISOMER_HANDSHAKE', {
      protocol: 'isomer-lms/1.0',
      capabilities: this.describeCapabilities(),
    });
  }

  recordInteraction(action: string, targetId: string, label: string): void {
    this.track(XAPI_VERBS.interacted, action, targetId, label, {
      interactionType: action,
    });
  }

  recordExperienced(kind: string, targetId: string, label: string, extras: Record<string, unknown> = {}): void {
    this.track(XAPI_VERBS.experienced, kind, targetId, label, extras);
  }

  recordProgressed(stepIndex: number, totalSteps: number, stepTitle: string): void {
    this.track(XAPI_VERBS.progressed, 'lesson-step', this.activityId, stepTitle, {
      extensions: {
        'https://isomer.local/xapi/extensions/step-index': stepIndex + 1,
        'https://isomer.local/xapi/extensions/step-count': totalSteps,
      },
    });
  }

  recordCompleted(durationSec: number, score?: number): void {
    const rounded = Math.max(0, Math.round(durationSec));
    const duration = `PT${rounded}S`;
    const completed = this.track(
      XAPI_VERBS.completed,
      'lesson-completed',
      this.activityId,
      this.activityTitle,
      {
        completion: true,
        duration,
        ...(score !== undefined ? { score: { raw: score, min: 0, max: 100, scaled: score / 100 } } : {}),
      },
    );
    void completed;
    this.scormSetCompletion(score !== undefined ? Math.max(0, Math.min(100, score)) : 100, score !== undefined ? score >= 60 : true);
  }

  track(
    verbId: string,
    eventKind: string,
    objectId: string,
    label: string,
    resultExtras: Record<string, unknown> = {},
  ): Record<string, unknown> {
    const isInteraction = verbId === XAPI_VERBS.interacted;
    const statement: Record<string, unknown> = {
      id: uuid(),
      timestamp: new Date().toISOString(),
      actor: this.config.actor,
      verb: {
        id: verbId,
        display: { en: verbLabel(verbId) },
      },
      object: isInteraction
        ? {
            objectType: 'Activity',
            id: `${this.activityId}/part/${encodeURIComponent(objectId)}`,
            definition: {
              name: { en: label },
              type: 'http://adlnet.gov/expapi/activities/interactiveregion',
            },
          }
        : {
            objectType: 'Activity',
            id: objectId.startsWith('http') ? objectId : `${this.activityId}/${encodeURIComponent(objectId)}`,
            definition: {
              name: { en: label },
              type: 'http://adlnet.gov/expapi/activities/simulation',
            },
          },
      context: {
        registration: this.config.registration,
        extensions: {
          [CMI5_SESSION]: this.sessionId,
          'https://isomer.local/xapi/extensions/instance-id': this.instanceId,
          'https://isomer.local/xapi/extensions/event-kind': eventKind,
        },
      },
      contextActivitiesPlaceholder: undefined,
    };
    delete statement.contextActivitiesPlaceholder;
    (statement.context as Record<string, unknown>).contextActivities = {
      category: [{ id: CMI5_CATEGORY }],
    };
    if (Object.keys(resultExtras).length) {
      const { extensions, ...rest } = resultExtras as { extensions?: Record<string, unknown> } & Record<string, unknown>;
      statement.result = {
        ...rest,
        ...(extensions ? { extensions } : {}),
      };
      if (extensions) {
        ((statement.context as Record<string, unknown>).extensions as Record<string, unknown>);
        Object.assign((statement.context as Record<string, unknown>).extensions as Record<string, unknown>, extensions);
      }
    }

    this.statements.push(statement);
    if (this.statements.length > 40) this.statements.shift();

    this.send('XAPI_STATEMENT', statement);
    if (this.config.endpoint) void this.postXapi(statement);

    // SCORM writes are only for meaningful completion/progress signals.
    if (verbId === XAPI_VERBS.progressed && this.scorm) {
      this.scormSetValue(this.scorm.version === '2004' ? 'cmi.progress_measure' : 'cmi.core.lesson_status', null, statement);
    }
    return statement;
  }

  scormTouch(): void {
    if (this.config.autoConnectScorm) this.ensureScorm();
  }

  dispose(): void {
    this.hostWindow?.removeEventListener('message', this.messageHandler);
    if (this.scorm && this.scormReady) {
      try {
        const method = this.scorm.version === '2004' ? 'Terminate' : 'LMSFinish';
        (this.scorm.api[method] as (s: string) => unknown)?.('');
      } catch {
        // Host API closed already.
      }
    }
    this.listeners.clear();
    this.scormListeners.clear();
  }

  private scormSetCompletion(score: number, success: boolean): void {
    const found = this.ensureScorm();
    if (!found) return;
    if (found.version === '2004') {
      this.scormSetValue('cmi.completion_status', 'completed');
      this.scormSetValue('cmi.success_status', success ? 'passed' : 'failed');
      this.scormSetValue('cmi.score.raw', String(score));
      this.scormCommit();
    } else {
      this.scormSetValue('cmi.core.lesson_status', success ? 'passed' : 'completed');
      this.scormSetValue('cmi.core.score.raw', String(score));
      this.scormCommit();
    }
  }

  private scormSetValue(key: string, value: string | null, statement?: Record<string, unknown>): void {
    const found = this.scorm;
    if (!found) return;
    try {
      if (value !== null) {
        const fn = (found.version === '2004' ? found.api.SetValue : found.api.LMSSetValue) as ((k: string, v: string) => unknown) | undefined;
        fn?.call(found.api, key, value);
      } else if (key === 'cmi.core.lesson_status') {
        const fn = found.api.LMSSetValue as ((k: string, v: string) => unknown) | undefined;
        fn?.call(found.api, key, 'incomplete');
      } else if (statement) {
        const ext = ((statement.context as Record<string, unknown>).extensions ?? {}) as Record<string, unknown>;
        const idx = ext['https://isomer.local/xapi/extensions/step-index'];
        const count = ext['https://isomer.local/xapi/extensions/step-count'];
        if (typeof idx === 'number' && typeof count === 'number' && count > 0) {
          const fn = found.api.SetValue as ((k: string, v: string) => unknown) | undefined;
          fn?.call(found.api, 'cmi.progress_measure', String(Math.min(1, idx / count)));
        }
      }
    } catch (e) {
      this.scormListeners.forEach((fn) => fn(`SCORM SetValue skipped: ${String(e)}`));
    }
  }

  private scormCommit(): void {
    if (!this.scorm) return;
    try {
      const fn = (this.scorm.version === '2004' ? this.scorm.api.Commit : this.scorm.api.LMSCommit) as ((s: string) => unknown) | undefined;
      fn?.call(this.scorm.api, '');
    } catch {
      // Non-fatal in preview windows.
    }
  }

  private ensureScorm(): { api: ScormApi; version: '2004' | '1.2' } | null {
    const found = this.findScorm();
    if (!found) return null;
    if (this.scorm !== found) this.scormReady = false;
    this.scorm = found;
    if (!this.scormReady) {
      try {
        const fn = (found.version === '2004' ? found.api.Initialize : found.api.LMSInitialize) as ((s: string) => unknown) | undefined;
        fn?.call(found.api, '');
        this.scormReady = true;
      } catch {
        return null;
      }
    }
    return found;
  }

  private findScorm(): { api: ScormApi; version: '2004' | '1.2' } | null {
    if (!this.hostWindow) return null;
    const candidates: unknown[] = [];
    for (const w of [this.hostWindow, safeWindowProp(this.hostWindow, 'parent'), safeWindowProp(this.hostWindow, 'opener')]) {
      if (!w) continue;
      try {
        const a11 = (w as unknown as Record<string, unknown>).API_1484_11 as ScormApi | undefined;
        const a12 = (w as unknown as Record<string, unknown>).API as ScormApi | undefined;
        if (a11) return { api: a11, version: '2004' };
        if (a12) return { api: a12, version: '1.2' };
      } catch {
        // Cross-origin parent access denied; skip.
      }
      void candidates;
    }
    return null;
  }

  private async postXapi(statement: Record<string, unknown>): Promise<void> {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Experience-API-Version': '1.0.3',
      };
      if (this.config.authToken) headers.Authorization = this.config.authToken;
      const endpoint = this.config.endpoint!.replace(/\/$/, '');
      await fetch(`${endpoint}/statements`, {
        method: 'POST',
        headers,
        body: JSON.stringify(statement),
      });
    } catch (error) {
      this.scormListeners.forEach((fn) => fn(`xAPI endpoint unreachable: ${String(error)}`));
    }
  }

  private pushEnvelope(type: string, payload: unknown): TelemetryEnvelope {
    const env: TelemetryEnvelope = {
      source: 'isomer-3d-lms-engine',
      version: '1.0',
      instanceId: this.instanceId,
      timestamp: new Date().toISOString(),
      type,
      payload,
    };
    this.recentEnvelopes.push(env);
    if (this.recentEnvelopes.length > 20) this.recentEnvelopes.shift();
    return env;
  }

  private send(type: string, payload: unknown): void {
    const env = this.pushEnvelope(type, payload);
    this.listeners.forEach((fn) => fn(env));
    try {
      const parent = this.hostWindow?.parent;
      const targetOrigin = this.config.allowedOrigins.find((o) => o !== '*');
      if (this.hostWindow && parent && parent !== this.hostWindow && targetOrigin) {
        parent.postMessage(env, targetOrigin);
      }
    } catch {
      // Standalone or cross-origin isolated preview.
    }
  }
}

function safeJson(value: string | null): unknown {
  try {
    return value ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
}

function isObjRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function safeWindowProp(w: Window, prop: 'parent' | 'opener'): Window | null {
  try {
    return (w as unknown as Record<string, Window | null>)[prop];
  } catch {
    return null;
  }
}

function verbLabel(id: string): string {
  return id.split('/').pop() ?? 'experienced';
}
