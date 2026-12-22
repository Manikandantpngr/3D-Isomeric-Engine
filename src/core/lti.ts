/**
 * LTI 1.3 client-side bridge helpers for iframe embedding.
 * - Frame resize messages (`lti.frameResize`) posted to window.parent with an
 *   explicit origin derived from allowedOrigins / document.referrer (never '*').
 * - Origin- and source-checked inbound message handling for LTI Deep Linking
 *   settings (`LtiDeepLinkingRequest` settings payloads) and host ping messages.
 * - Deep Linking response builder hook (`buildDeepLinkingResponse`) for LMS flows.
 * - Honest standalone status — NEVER claims a live LMS grade passback connection.
 */

export interface LtiBridgeOptions {
  allowedOrigins?: string[];
  targetWindow?: Window | null;
}

export interface LtiStatus {
  embedded: boolean;
  originAllowlisted: boolean;
  handshakeReceived: boolean;
  deepLinkLaunchDetected: boolean;
  mode: 'standalone' | 'iframe-bridge';
  badge: string;
}

export interface DeepLinkContentItem {
  type: 'ltiResourceLink';
  title: string;
  url: string;
  custom?: Record<string, string>;
}

export class LtiBridge {
  readonly allowedOrigins: Set<string>;
  private handshakeReceived = false;
  private deepLinkLaunchDetected = false;
  private lastMessageOrigin: string | null = null;
  private listeners = new Set<(msg: Record<string, unknown>) => void>();
  private targetWindow: Window | null;
  private stopFns: (() => void)[] = [];

  constructor(options: LtiBridgeOptions = {}) {
    this.targetWindow = options.targetWindow ?? (typeof window !== 'undefined' ? window : null);
    this.allowedOrigins = new Set(options.allowedOrigins ?? []);
    if (this.targetWindow && typeof document !== 'undefined' && document.referrer) {
      try {
        const refOrigin = new URL(document.referrer).origin;
        if (refOrigin && refOrigin !== 'null') this.allowedOrigins.add(refOrigin);
      } catch {
        /* ignore malformed referrer */
      }
    }
    this.deepLinkLaunchDetected = this.readDeepLinkParamsFromUrl();
    if (this.targetWindow && typeof window !== 'undefined') {
      const onMessage = (event: MessageEvent) => {
        if (event.source !== window.parent) return; // must come from immediate host frame
        if (!this.isOriginAllowed(event.origin)) return;
        if (!event.data || typeof event.data !== 'object') return;
        this.handshakeReceived = true;
        this.lastMessageOrigin = event.origin;
        const data = event.data as Record<string, unknown>;
        if (typeof data.subject === 'string' && data.subject.toLowerCase().includes('deeplinking')) {
          this.deepLinkLaunchDetected = true;
        }
        for (const fn of this.listeners) fn(data);
      };
      window.addEventListener('message', onMessage);
      this.stopFns.push(() => window.removeEventListener('message', onMessage));
    }
  }

  private readDeepLinkParamsFromUrl(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const params = new URLSearchParams(window.location.search);
      return Boolean(
        params.get('lti_message_type') === 'LtiDeepLinkingRequest' ||
          params.get('lti_message_type') === 'DeepLinkingRequest' ||
          params.has('deep_linking_settings') ||
          params.get('lti_version') === '1.3.0',
      );
    } catch {
      return false;
    }
  }

  isOriginAllowed(origin: string): boolean {
    return this.allowedOrigins.has(origin); // strict exact match — never '*' wildcards
  }

  private parentTargetOrigin(): string | null {
    if (this.allowedOrigins.size === 0) return null;
    // Prefer the last verified origin, otherwise the first configured origin.
    if (this.lastMessageOrigin && this.allowedOrigins.has(this.lastMessageOrigin)) return this.lastMessageOrigin;
    return [...this.allowedOrigins][0];
  }

  /** Send an LTI 1.3 postMessage only to an explicit allowlisted origin. Returns true when sent. */
  postToParent(message: Record<string, unknown>): boolean {
    if (!this.targetWindow || !this.targetWindow.parent || this.targetWindow.parent === this.targetWindow) return false;
    const origin = this.parentTargetOrigin();
    if (!origin) return false;
    this.targetWindow.parent.postMessage(message, origin);
    return true;
  }

  /** Standard LTI 1.3 frame resize payload (`lti.frameResize`). */
  sendFrameResize(height = Math.ceil(Math.max(document.documentElement?.scrollHeight ?? 0, window.innerHeight || 0))): boolean {
    return this.postToParent({
      subject: 'lti.frameResize',
      height: Math.max(120, Math.round(height)),
    });
  }

  autoResize(): void {
    const send = () => this.sendFrameResize();
    send();
    if (typeof ResizeObserver !== 'undefined' && typeof document !== 'undefined' && document.documentElement) {
      const ro = new ResizeObserver(() => send());
      ro.observe(document.documentElement);
      this.stopFns.push(() => ro.disconnect());
    }
    if (this.targetWindow) {
      const t = setInterval(send, 4000);
      this.stopFns.push(() => clearInterval(t));
    }
  }

  onMessage(fn: (msg: Record<string, unknown>) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Deep Linking response hook: returns a standards-shaped JSON payload suitable for
   * posting to an LMS deep-link return URL after form encoding (`JWT` signing itself
   * must happen on the platform's trusted server — never in client JS with secrets).
   */
  buildDeepLinkingResponse(items: DeepLinkContentItem[]): Record<string, unknown> {
    return {
      '@context': 'http://purl.imsglobal.org/ctx/lti/v1/ContentItem',
      '@graph': items.map((item) => ({
        '@type': 'ContentItem',
        '@id': item.url,
        lti_link_id: item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        url: item.url,
        title: item.title,
        text: item.title,
        custom: item.custom ?? {},
      })),
      '@type': 'LtiDeepLinkingResponse',
      '@version': '1.0',
      note: 'Unsigned preview payload — LMS deployment must wrap & sign this on its backend.',
    };
  }

  getStatus(): LtiStatus {
    const embedded = Boolean(this.targetWindow && this.targetWindow.parent !== this.targetWindow);
    const originAllowed = embedded && this.allowedOrigins.size > 0;
    const mode: 'standalone' | 'iframe-bridge' = embedded && originAllowed && this.handshakeReceived ? 'iframe-bridge' : 'standalone';
    return {
      embedded,
      originAllowlisted: originAllowed,
      handshakeReceived: this.handshakeReceived,
      deepLinkLaunchDetected: this.deepLinkLaunchDetected,
      mode,
      badge: mode === 'standalone'
        ? 'Standalone — local learning log'
        : 'LTI frame bridge active — grades not passbacked by this client',
    };
  }

  dispose(): void {
    for (const fn of this.stopFns.splice(0)) fn();
    this.listeners.clear();
  }
}
