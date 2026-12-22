import { EventEmitter } from './EventEmitter';
import type { LessonStep } from './types';

export interface LessonState {
  active: boolean;
  playing: boolean;
  index: number;
  total: number;
  progress: number;
  elapsedTotal: number;
  completed: boolean;
  step: LessonStep | null;
}

interface LessonEnginePort {
  applyLessonView(view: LessonStep['view']): void;
  fitToParts(ids?: string[], opts?: { margin?: number }): void;
  telemetry?: {
    recordProgressed?: (index: number, total: number, title: string) => void;
    recordCompleted?: (seconds: number, score?: number) => void;
    recordExperienced?: (kind: string, id: string, label: string, extras?: Record<string, unknown>) => void;
    scormTouch?: () => void;
  };
  addTick(fn: (dt: number, elapsed: number) => void): () => void;
}

/**
 * Autonomous lesson conductor. Lives in the engine core (zero UI framework deps),
 * sequences camera/explode/cutaway/mechanism choreography and emits state for any host UI.
 */
export class LessonDirector {
  readonly events = new EventEmitter<Record<string, unknown>>();
  private steps: LessonStep[] = [];
  private index = 0;
  private active = false;
  private playing = false;
  private stepTime = 0;
  private totalTime = 0;
  private completed = false;
  private stopTick: () => void;

  constructor(private engine: LessonEnginePort) {
    this.stopTick = engine.addTick((dt) => this.tick(dt));
  }

  setSteps(steps: LessonStep[]): void {
    this.steps = steps;
    this.index = 0;
    this.stepTime = 0;
    this.active = false;
    this.playing = false;
    this.completed = false;
    this.emit();
  }

  getState(): LessonState {
    return {
      active: this.active,
      playing: this.playing,
      index: this.index,
      total: this.steps.length,
      progress: this.steps[this.index] ? Math.min(1, this.stepTime / this.steps[this.index].durationSec) : 0,
      elapsedTotal: this.totalTime,
      completed: this.completed,
      step: this.steps[this.index] ?? null,
    };
  }

  onChange(fn: (state: LessonState) => void): () => void {
    return this.events.on('change', fn as (v: unknown) => void);
  }

  start(index = 0): void {
    if (!this.steps.length) return;
    this.active = true;
    this.playing = true;
    this.totalTime = 0;
    this.completed = false;
    this.goTo(Math.max(0, Math.min(this.steps.length - 1, index)), false);
    this.engine.telemetry?.scormTouch?.();
    this.engine.telemetry?.recordExperienced?.('lesson-initialized', 'lesson', 'Started interactive lesson');
  }

  pause(): void {
    if (!this.active) return;
    this.playing = false;
    this.emit();
  }

  resume(): void {
    if (!this.active) {
      this.start(this.index);
      return;
    }
    this.playing = true;
    this.emit();
  }

  toggle(): void {
    if (!this.active) this.start(0);
    else if (this.playing) this.pause();
    else this.resume();
  }

  stop(): void {
    this.active = false;
    this.completed = false;
    this.playing = false;
    this.stepTime = 0;
    this.emit();
  }

  next(): void {
    if (!this.steps.length) return;
    if (this.index >= this.steps.length - 1) {
      this.complete();
      return;
    }
    this.goTo(this.index + 1);
  }

  previous(): void {
    if (!this.steps.length) return;
    this.goTo(Math.max(0, this.index - 1));
  }

  goTo(index: number, emit = true): void {
    if (!this.steps.length) return;
    this.index = Math.max(0, Math.min(this.steps.length - 1, index));
    this.stepTime = 0;
    this.completed = false;
    if (!this.active) this.active = true;
    const step = this.steps[this.index];
    this.engine.applyLessonView(step.view);
    this.engine.telemetry?.recordProgressed?.(this.index, this.steps.length, step.title);
    if (emit) this.emit();
    else this.emit();
  }

  complete(): void {
    const wasActive = this.active;
    this.completed = true;
    this.playing = false;
    this.active = false;
    this.stepTime = this.steps[this.index]?.durationSec ?? 0;
    if (wasActive) {
      this.engine.telemetry?.recordCompleted?.(this.totalTime, 100);
    }
    this.emit();
  }

  dispose(): void {
    this.stopTick();
    this.events.removeAllListeners();
  }

  private tick(dt: number): void {
    if (!this.active || !this.playing || !this.steps[this.index]) return;
    const safeDt = Math.min(dt, 0.25);
    this.stepTime += safeDt;
    this.totalTime += safeDt;
    const duration = this.steps[this.index].durationSec;
    if (this.stepTime >= duration) {
      if (this.index < this.steps.length - 1) this.goTo(this.index + 1);
      else this.complete();
      return;
    }
    this.emit();
  }

  private emit(): void {
    this.events.emit('change', this.getState());
  }
}
