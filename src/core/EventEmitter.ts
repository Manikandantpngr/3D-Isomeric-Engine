export type Listener<T = unknown> = (payload: T) => void;

/**
 * Tiny typed-friendly event bus used by the framework-free engine.
 * `on` returns an unsubscribe function so embedders never leak listeners.
 */
export class EventEmitter<Events extends Record<string, unknown> = Record<string, unknown>> {
  private listeners = new Map<keyof Events | string, Set<Listener<any>>>();

  on<K extends keyof Events & string>(event: K, fn: Listener<Events[K]>): () => void;
  on(event: string, fn: Listener<any>): () => void;
  on(event: string, fn: Listener<any>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
    return () => this.off(event, fn);
  }

  once<K extends keyof Events & string>(event: K, fn: Listener<Events[K]>): () => void;
  once(event: string, fn: Listener<any>): () => void;
  once(event: string, fn: Listener<any>): () => void {
    const off = this.on(event, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  off<K extends keyof Events & string>(event: K, fn: Listener<Events[K]>): void;
  off(event: string, fn: Listener<any>): void;
  off(event: string, fn: Listener<any>): void {
    this.listeners.get(event)?.delete(fn);
  }

  emit<K extends keyof Events & string>(event: K, payload: Events[K]): void;
  emit(event: string, payload?: unknown): void;
  emit(event: string, payload?: unknown): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try {
        fn(payload);
      } catch (error) {
        console.error(`[IsomerEngine] listener error on "${event}"`, error);
      }
    }
  }

  removeAllListeners(): void {
    this.listeners.clear();
  }
}
