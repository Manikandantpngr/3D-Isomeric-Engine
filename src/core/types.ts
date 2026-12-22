export type Vec3 = [number, number, number];

export type ExplodeMode = 'hierarchical' | 'axial' | 'radial';
export type SectionAxis = 'x' | 'y' | 'z' | 'diagonal';
export type SectionScope = 'shell' | 'all';
export type LabelsMode = 'key' | 'all' | 'off';
export type MacroPreset = 'assembled' | 'cutaway' | 'exploded' | 'radial';

export interface MaterialSpec {
  color: string;
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  iridescence?: number;
  iridescenceIOR?: number;
  sheen?: number;
  sheenColor?: string;
  anisotropy?: number;
  mapKind?: 'radialTracks' | 'brushed' | 'pcbTraces' | 'castGrain' | 'sectionHatch' | 'none';
  bumpScale?: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  envMapIntensity?: number;
}

export interface NodeTextI18n {
  name?: string;
  tagline?: string;
  summary?: string;
  description?: string;
}

export interface AssetNode {
  id: string;
  system: string;
  parentId?: string;
  name: string;
  tagline?: string;
  summary: string;
  description?: string;
  specs?: { label: string; value: string }[];
  facts?: string[];
  builder: string;
  params?: Record<string, unknown>;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  material: string;
  shell?: boolean;
  explodeWeight?: number;
  explode?: {
    axial?: Vec3;
    radial?: Vec3;
    hierarchical?: Vec3;
    rotation?: Vec3;
  };
  mechanismRole?: 'rotor' | 'actuator' | 'none';
  icon?: string;
  tags?: string[];
  i18n?: {
    ta?: NodeTextI18n;
  };
}

export interface SystemGroup {
  id: string;
  name: string;
  taName?: string;
  color: string;
  icon?: string;
}

export interface CalloutSpec {
  id: string;
  targetId: string;
  label: string;
  taLabel?: string;
  /** Local offset from the target node's group origin, in assembly orientation. */
  anchor: Vec3;
  side?: 'left' | 'right' | 'auto';
  priority?: number;
  /** Included in the uncluttered "Key" label view (default true for priority <= 6). */
  key?: boolean;
  /** Track rotating/swinging mechanism sub-node instead of outer assembly frame. */
  followMechanism?: boolean;
}

export interface SectionState {
  enabled: boolean;
  axis: SectionAxis;
  /** World-space coordinate of the plane along the chosen axis. */
  position: number;
  flipped: boolean;
  scope: SectionScope;
}

export interface LessonViewSpec {
  explode?: number;
  explodeMode?: ExplodeMode;
  cutaway?: Partial<SectionState>;
  focusIds?: string[];
  calloutIds?: string[];
  camera?: {
    azimuthDeg?: number;
    elevationDeg?: number;
    fit?: boolean;
    margin?: number;
    targetOffset?: Vec3;
  };
  mechanism?: {
    running?: boolean;
    rpm?: number;
    seekOffset?: number;
    seekAuto?: boolean;
  };
  labelsMode?: LabelsMode;
}

export interface LessonStep {
  id: string;
  title: string;
  kicker: string;
  narration: string;
  fact: string;
  durationSec: number;
  view: LessonViewSpec;
  i18n?: {
    ta?: { title?: string; kicker?: string; narration?: string; fact?: string };
  };
}

export interface BudgetSpec {
  maxTriangles: number;
  maxDrawCalls: number;
  maxTextureMemoryMB: number;
  maxTextureSize: number;
}

export interface AssetManifest {
  schemaVersion: '1.0';
  id: string;
  title: string;
  subtitle?: string;
  revision?: string;
  metadata: {
    category: string;
    audience: string;
    durationMinutes: number;
    learningObjectives: string[];
    summary?: string;
    taTitle?: string;
  };
  units: {
    name: string;
    scaleToMillimeters: number;
  };
  build: {
    axis: Vec3;
    origin?: Vec3;
    axisGap?: number;
    radialSpread?: number;
    hierarchyStep?: number;
  };
  groups: SystemGroup[];
  materials: Record<string, MaterialSpec>;
  nodes: AssetNode[];
  callouts: CalloutSpec[];
  lesson: LessonStep[];
  section: {
    defaultAxis: SectionAxis;
    defaultPosition: number;
    defaultScope: SectionScope;
    defaultFlipped?: boolean;
    hidePartIds?: string[];
    camera?: { azimuthDeg?: number; elevationDeg?: number };
    ranges: Record<SectionAxis, [number, number]>;
  };
  simulation?: {
    nominalRpm: number;
    visualRadiansPerSecond: number;
    baseSeekAngle: number;
    seekAmplitude: number;
    parkSeekOffset: number;
  };
  initialView?: {
    macro?: MacroPreset;
    explode?: number;
    explodeMode?: ExplodeMode;
    cutaway?: Partial<SectionState>;
  };
  budget?: BudgetSpec;
  telemetry?: {
    objectId: string;
    title: string;
  };
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: string[];
}

export interface PerformanceSnapshot {
  fps: number;
  frameTimeMs: number;
  triangles: number;
  renderPassTriangles?: number;
  drawCalls: number;
  geometries: number;
  textureCount: number;
  textureMemoryMB: number;
  shadowMemoryMB: number;
  budgetOk: boolean;
  pixelRatio: number;
  drawCallsWithCutaway?: number;
}

export interface MechanismState {
  running: boolean;
  targetRpm: number;
  rpm: number;
  seekOffset: number;
  seekAuto: boolean;
  parked: boolean;
}

export interface CameraAngles {
  azimuthDeg: number;
  elevationDeg: number;
  isTrueIsometric: boolean;
}

export interface TelemetryConfig {
  endpoint?: string;
  authToken?: string;
  activityId: string;
  activityName?: string;
  actor?: Record<string, unknown>;
  registration?: string;
  allowedOrigins: string[];
  autoConnectScorm: boolean;
}
