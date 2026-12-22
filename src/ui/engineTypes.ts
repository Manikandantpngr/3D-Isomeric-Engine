import type * as THREE from 'three';
import type { LessonDirector } from '../core/LessonDirector';
import type { TelemetryBridge } from '../core/TelemetryBridge';
import type {
  AssetManifest,
  AssetNode,
  BudgetSpec,
  CalloutSpec,
  CameraAngles,
  ExplodeMode,
  LabelsMode,
  LessonStep,
  MacroPreset,
  MechanismState,
  PerformanceSnapshot,
  SectionState,
  Vec3,
} from '../core/types';

/**
 * The shared imperative surface between the full WebGL `IsomerEngine` and the
 * non-WebGL `FallbackEngine`. Every member here matches IsomerEngine's real method signatures.
 */
export interface CalloutOverlayLike {
  setMode(mode: LabelsMode): void;
  getMode(): LabelsMode;
  setFilter(ids: string[] | null): void;
  setSafeInsets(insets: Partial<{ top: number; bottom: number }>): void;
  refresh(): void;
}

export interface EngineLike {
  readonly events: { on(event: string, fn: (payload?: any) => void): () => void };
  manifest: AssetManifest | null;
  lessonSteps: LessonStep[];
  readonly telemetry: TelemetryBridge;
  readonly lesson: LessonDirector;

  loadManifest(input: unknown): Promise<AssetManifest>;
  regenerateCallouts(): CalloutSpec[];
  regenerateLesson(): LessonStep[];
  applyMacroView(macro: MacroPreset, opts?: { immediate?: boolean; silentTelemetry?: boolean }): void;
  applyLessonView(view: LessonStep['view']): void;

  setExplode(amount: number, opts?: { immediate?: boolean }): void;
  getExplodeState(): { amount: number; target: number; mode: ExplodeMode; macro: MacroPreset };
  setExplodeMode(mode: ExplodeMode, opts?: { recomputeFit?: boolean }): void;

  setCutaway(options: Partial<SectionState>, opts?: { silent?: boolean }): void;
  getCutaway(): SectionState;

  setPartVisible(nodeId: string, visible: boolean): void;
  setPartsVisible(ids: string[], visible: boolean, opts?: { silent?: boolean }): void;
  isNodeVisible(nodeId: string): boolean;
  isolateParts(ids: string[]): void;
  clearIsolation(opts?: { fit?: boolean }): void;
  getVisibilitySnapshot(): { hiddenIds: string[]; isolatedIds: string[] | null };

  select(ids: string[] | string | null, opts?: { primaryId?: string; emit?: boolean }): void;
  getSelectedIds(): string[];
  getNodeIds(): string[];
  getNodeRecordPublic(id: string): { node: AssetNode; visible: boolean } | null;

  setCameraPreset(name: string, opts?: { immediate?: boolean; fit?: boolean }): void;
  fitToParts(ids?: string[], opts?: Record<string, unknown>): void;
  getCameraAngles(): CameraAngles;
  orbitTo(opts: { azimuthDeg?: number; elevationDeg?: number; immediate?: boolean }): void;
  getCameraZoom(): number;
  setCameraZoom(zoom: number, immediate?: boolean): void;
  setGridVisible(visible: boolean): void;
  getGridVisible(): boolean;

  setLabelsMode(mode: LabelsMode, opts?: { silentTelemetry?: boolean }): void;
  getLabelsMode(): LabelsMode;
  getCalloutOverlay(): CalloutOverlayLike;

  getMechanismState(): MechanismState;
  setMechanismState(next: Partial<MechanismState>): void;
  toggleSimulation(): void;

  getPerformanceSnapshot(): PerformanceSnapshot;
  getBudgets(): BudgetSpec;
  runDiagnostics(): { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail: string }[];
  capturePlatePng(): string;
  setQuality(mode: 'high' | 'balanced' | 'low'): void;
  getQuality(): 'high' | 'balanced' | 'low';
  setReducedMotion(enabled: boolean): void;
  getReducedMotion(): boolean;
  resize(): void;
  getViewportSize(): { width: number; height: number };
  dispose(): void;
  setLanguage(lang: 'en' | 'ta'): void;

  addTick(fn: (dt: number, elapsed: number) => void): () => void;
  getNodeLocalToWorld?(nodeId: string, local: Vec3): THREE.Vector3 | null;
  getNodeGroupWorldPosition?(nodeId: string): THREE.Vector3 | null;
}
