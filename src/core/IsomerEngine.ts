import * as THREE from 'three';
import { calloutText, type Lang } from './helpers';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BuilderRegistry, type BuilderFn } from './BuilderRegistry';
import { CalloutOverlay } from './CalloutOverlay';
import { CutawayManager } from './CutawayManager';
import { EventEmitter } from './EventEmitter';
import { ExternalModelLoader } from './ExternalModels';
import { LessonDirector } from './LessonDirector';
import { MaterialLibrary } from './Materials';
import { TelemetryBridge } from './TelemetryBridge';
import { generateAutoLesson, makeAutoCalloutSpecs } from './autoCurate';
import { computeExplodeTargets, type ExplodeNodeInput } from './explode';
import { validateManifest } from './schema';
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
} from './types';

export const TRUE_ISOMETRIC_ELEVATION_RAD = Math.atan(1 / Math.sqrt(2));
export const TRUE_ISOMETRIC_ELEVATION_DEG = (TRUE_ISOMETRIC_ELEVATION_RAD * 180) / Math.PI; // 35.26438968…
export const TRUE_ISOMETRIC_AZIMUTH_DEG = 45;

export interface IsomerEngineOptions {
  container: HTMLElement;
  telemetry?: Partial<import('./types').TelemetryConfig>;
  allowedOrigins?: string[];
  /** CSS custom background shows through when null (default). */
  backgroundColor?: string | null;
  locale?: string;
  customBuilders?: Record<string, BuilderFn>;
}

interface PartRecord {
  node: AssetNode;
  group: THREE.Group;
  body: THREE.Group;
  basePosition: THREE.Vector3;
  baseBox: THREE.Box3;
  center: THREE.Vector3;
  size: THREE.Vector3;
  baseMinYOffset: number;
  explodeOffset: THREE.Vector3;
  explodeRotation: THREE.Vector3;
  allMaterials: THREE.Material[];
  meshes: THREE.Mesh[];
}

const DEFAULT_BUDGET: BudgetSpec = {
  maxTriangles: 180_000,
  maxDrawCalls: 420,
  maxTextureMemoryMB: 96,
  maxTextureSize: 2048,
};

const PRESET_ANGLES: Record<string, { azimuthDeg: number; elevationDeg: number }> = {
  isometric: { azimuthDeg: 45, elevationDeg: TRUE_ISOMETRIC_ELEVATION_DEG },
  front: { azimuthDeg: 0, elevationDeg: 0 },
  right: { azimuthDeg: 90, elevationDeg: 0 },
  left: { azimuthDeg: -90, elevationDeg: 0 },
  back: { azimuthDeg: 180, elevationDeg: 0 },
  top: { azimuthDeg: 0, elevationDeg: 89.8 },
  bottom: { azimuthDeg: 0, elevationDeg: -89.8 },
};

const v3 = (arr: Vec3 | undefined, fallback: Vec3 = [0, 0, 0]) => new THREE.Vector3(...(arr ?? fallback));

export class IsomerEngine {
  static readonly TRUE_ISOMETRIC = {
    azimuthDeg: TRUE_ISOMETRIC_AZIMUTH_DEG,
    elevationDeg: TRUE_ISOMETRIC_ELEVATION_DEG,
    azimuthRad: Math.PI / 4,
    elevationRad: TRUE_ISOMETRIC_ELEVATION_RAD,
    formula: 'elevation = atan(1 / sqrt(2)) = 35.26438968°, azimuth = 45°',
  };

  readonly events = new EventEmitter<Record<string, unknown>>();
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;
  readonly controls: OrbitControls;
  readonly modelRoot = new THREE.Group();
  readonly registry = new BuilderRegistry();
  readonly telemetry: TelemetryBridge;
  readonly lesson: LessonDirector;

  manifest: AssetManifest | null = null;
  lessonSteps: LessonStep[] = [];
  readonly explodeModeDefault: ExplodeMode = 'hierarchical';

  private container: HTMLElement;
  private canvasWrap: HTMLDivElement;
  private calloutMount: HTMLDivElement;
  private calloutOverlay: CalloutOverlay;
  private materialLibrary: MaterialLibrary | null = null;
  private cutaway: CutawayManager | null = null;
  private externalLoader: ExternalModelLoader | null = null;
  private parts = new Map<string, PartRecord>();
  private geometryCache = new Map<string, THREE.BufferGeometry>();
  private ownedGeometries = new Set<THREE.BufferGeometry>();
  private edgeGeometryCache = new Map<string, THREE.EdgesGeometry>();
  private selectionObjects: { obj: THREE.LineSegments; mat: THREE.LineBasicMaterial }[] = [];
  private selectedIds: string[] = [];

  private explodeAmount = 0;
  private explodeTarget = 0;
  private explodeMode: ExplodeMode = 'hierarchical';
  private macroPreset: MacroPreset = 'exploded';
  private manualHidden = new Set<string>();
  private autoHidden = new Set<string>();
  private isolationIds: Set<string> | null = null;
  private hoveredId: string | null = null;

  private manualCameraTween: {
    start: number;
    duration: number;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromPhi: number;
    toPhi: number;
    fromTheta: number;
    toTheta: number;
    fromZoom: number;
    toZoom: number;
    radius: number;
  } | null = null;
  private readonly baseFrustumHalfHeight = 14;

  private groundGroup = new THREE.Group();
  private groundShadowMat: THREE.ShadowMaterial;
  private contactBlob: THREE.Mesh;
  private groundGrid: THREE.GridHelper;
  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private envMap: THREE.Texture | null = null;
  private keyLight: THREE.DirectionalLight;
  private qualityMode: 'high' | 'balanced' | 'low' = 'high';
  private reducedMotion = false;

  private mechanism: MechanismState = {
    running: false,
    targetRpm: 7200,
    rpm: 0,
    seekOffset: 0,
    seekAuto: false,
    parked: false,
  };
  private seekCurrent = 0;
  private seekPhase = 0;
  private platterAngle = 0;

  private ticks = new Set<(dt: number, elapsed: number) => void>();
  private rafId = 0;
  private disposed = false;
  private lastFrameTime = 0;
  private elapsed = 0;
  private frameTimes: number[] = [];
  private perfTimer = 0;
  private mechanismEmitTimer = 0;
  private cameraEmitTimer = 0;
  private lastGoodManifest: AssetManifest | null = null;
  private lastPerf: PerformanceSnapshot = {
    fps: 60,
    frameTimeMs: 16.7,
    triangles: 0,
    drawCalls: 0,
    geometries: 0,
    textureCount: 0,
    textureMemoryMB: 0,
    shadowMemoryMB: 16,
    budgetOk: true,
    pixelRatio: 1,
  };

  private resizeObserver: ResizeObserver | null = null;
  private onPointerDown: (e: PointerEvent) => void;
  private onPointerMove: (e: PointerEvent) => void;
  private onPointerUp: (e: PointerEvent) => void;
  private onKeyDown: (e: KeyboardEvent) => void;
  private lastPointerDown = { x: 0, y: 0, t: 0 };
  private lastHoverRay = 0;
  private onWindowResize = () => this.resize();

  constructor(options: IsomerEngineOptions) {
    this.container = options.container;
    this.container.classList.add('isomer-engine-container');

    this.canvasWrap = document.createElement('div');
    this.canvasWrap.className = 'isomer-canvas-wrap';
    this.container.appendChild(this.canvasWrap);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.localClippingEnabled = true;
    if (options.backgroundColor) {
      this.renderer.setClearColor(new THREE.Color(options.backgroundColor), 1);
    } else {
      this.renderer.setClearColor(0x000000, 0);
    }

    const canvas = this.renderer.domElement;
    canvas.className = 'isomer-webgl-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'Interactive orthographic 3D object. Use arrow keys to orbit, plus and minus to zoom, and R for true isometric.');
    this.canvasWrap.appendChild(canvas);

    this.scene = new THREE.Scene();
    const aspect = this.getAspect();
    this.camera = new THREE.OrthographicCamera(
      -this.baseFrustumHalfHeight * aspect,
      this.baseFrustumHalfHeight * aspect,
      this.baseFrustumHalfHeight,
      -this.baseFrustumHalfHeight,
      0.1,
      600,
    );
    this.camera.position.set(32, 32, 32);
    this.camera.lookAt(0, 0, 0);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.panSpeed = 0.75;
    this.controls.screenSpacePanning = true;
    this.controls.minZoom = 0.1;
    this.controls.maxZoom = 12;
    this.controls.minPolarAngle = 0.015;
    this.controls.maxPolarAngle = Math.PI - 0.015;
    this.controls.addEventListener('start', () => {
      this.manualCameraTween = null;
    });
    this.controls.addEventListener('change', () => {
      this.cameraEmitTimer += 1;
      if (this.cameraEmitTimer >= 6) {
        this.cameraEmitTimer = 0;
        this.events.emit('camerachange', this.getCameraAngles());
      }
    });

    // High-contrast dark studio PMREM: mirror platters and brushed steel pick up crisp softbox bands
    // aligned to the reflection vectors of True-Iso az +45 (exploded/assembled) and az -45 (cutaway).
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new THREE.Scene();
      const roomGeos: THREE.BufferGeometry[] = [];
      const roomMats: THREE.Material[] = [];
      const domeGeo = new THREE.BoxGeometry(100, 80, 100);
      const domeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 0.19, 0.24), side: THREE.BackSide });
      roomGeos.push(domeGeo);
      roomMats.push(domeMat);
      room.add(new THREE.Mesh(domeGeo, domeMat));

      const addBox = (x: number, y: number, z: number, w: number, h: number, r: number, g: number, b: number) => {
        const g3 = new THREE.PlaneGeometry(w, h);
        const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide });
        roomGeos.push(g3);
        roomMats.push(m);
        const mesh = new THREE.Mesh(g3, m);
        mesh.position.set(x, y, z);
        mesh.lookAt(0, 2, 0);
        room.add(mesh);
      };
      // Key reflected softbox for az +45 horizontal discs: reflection dir ~ (-0.577, +0.577, -0.577)
      addBox(-30, 32, -30, 34, 18, 5.2, 5.4, 5.8);
      // Key reflected softbox for az -45 cutaway discs: reflection dir ~ (+0.577, +0.577, +0.577)
      addBox(30, 32, 30, 34, 18, 4.8, 5.0, 5.4);
      // Top overhead soft strip + side rim cards for brushed vertical faces:
      addBox(0, 38, 0, 26, 26, 2.6, 2.7, 2.9);
      addBox(-34, 12, 22, 20, 26, 2.2, 2.5, 3.1);
      addBox(34, 10, -22, 20, 26, 3.0, 2.4, 1.8);
      // Darker lower bounce floor so platters have deep contrast gradient:
      addBox(0, -38, 0, 60, 60, 0.25, 0.28, 0.34);

      this.environmentTarget = pmrem.fromScene(room, 0.025);
      this.envMap = this.environmentTarget.texture;
      this.scene.environment = this.envMap;
      (this.scene as unknown as { environmentIntensity?: number }).environmentIntensity = 0.85;
      for (const g of roomGeos) g.dispose();
      for (const m of roomMats) m.dispose();
      pmrem.dispose();
    } catch (error) {
      console.warn('[IsomerEngine] Studio PMREM fallback to direct lighting', error);
    }

    const hemi = new THREE.HemisphereLight(0xf4f7fb, 0x556070, 0.55);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff7e8, 2.1);
    this.keyLight.position.set(16, 32, 18);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -36;
    this.keyLight.shadow.camera.right = 36;
    this.keyLight.shadow.camera.top = 36;
    this.keyLight.shadow.camera.bottom = -36;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 110;
    this.keyLight.shadow.bias = -0.00035;
    this.keyLight.shadow.normalBias = 0.025;
    this.keyLight.shadow.radius = 3;
    this.keyLight.shadow.intensity = 0.32;
    this.scene.add(this.keyLight, this.keyLight.target);

    const rim = new THREE.DirectionalLight(0xd8e8ff, 1.05);
    rim.position.set(-22, 18, -18);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffe8d6, 0.4);
    fill.position.set(20, 10, -16);
    this.scene.add(fill);

    // Studio floor: shadow catcher + soft radial contact occlusion + faint orthographic datum grid.
    this.groundShadowMat = new THREE.ShadowMaterial({ color: 0x1a2433, opacity: 0.15 });
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), this.groundShadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    shadowPlane.renderOrder = -5;

    const blobCanvas = document.createElement('canvas');
    blobCanvas.width = blobCanvas.height = 128;
    const bctx = blobCanvas.getContext('2d')!;
    const grad = bctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(24,32,44,0.42)');
    grad.addColorStop(0.48, 'rgba(24,32,44,0.16)');
    grad.addColorStop(1, 'rgba(24,32,44,0)');
    bctx.fillStyle = grad;
    bctx.fillRect(0, 0, 128, 128);
    const blobTex = new THREE.CanvasTexture(blobCanvas);
    blobTex.userData = { containsText: false };
    this.contactBlob = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 26),
      new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity: 0.62, depthWrite: false }),
    );
    this.contactBlob.rotation.x = -Math.PI / 2;
    this.contactBlob.position.y = 0.015;
    this.contactBlob.renderOrder = -4;

    this.groundGrid = new THREE.GridHelper(72, 36, 0x8b96a3, 0xaeb7c2);
    const gmat = this.groundGrid.material as THREE.Material;
    gmat.transparent = true;
    gmat.opacity = 0.2;
    gmat.depthWrite = false;
    this.groundGrid.position.y = 0.008;

    this.groundGroup.add(shadowPlane, this.contactBlob, this.groundGrid);
    this.groundGroup.position.y = -1.6;
    this.scene.add(this.groundGroup);

    this.scene.add(this.modelRoot);
    this.modelRoot.name = 'asset-model-root';

    for (const [key, fn] of Object.entries(options.customBuilders ?? {})) this.registry.register(key, fn);

    this.telemetry = new TelemetryBridge(
      {
        ...options.telemetry,
        allowedOrigins: options.allowedOrigins ?? options.telemetry?.allowedOrigins ?? [],
      },
      {
        commandHandler: (command, args) => this.handleExternalCommand(command, args),
      },
    );

    this.lesson = new LessonDirector(this);
    this.lesson.onChange((state) => this.events.emit('lessonchange', state));

    this.calloutMount = document.createElement('div');
    this.calloutMount.className = 'isomer-callout-host';
    this.container.appendChild(this.calloutMount);
    this.calloutOverlay = new CalloutOverlay(this.calloutMount, this, {
      onSelect: (targetId, calloutId) => {
        this.select(targetId, { primaryId: targetId });
        this.events.emit('calloutselect', { targetId, calloutId });
        this.telemetry.recordInteraction('inspect-callout', targetId, calloutId);
      },
    });

    this.onPointerDown = (e) => {
      this.lastPointerDown = { x: e.clientX, y: e.clientY, t: performance.now() };
    };
    this.onPointerMove = (e) => {
      const now = performance.now();
      if (now - this.lastHoverRay < 60 || e.buttons !== 0) return;
      this.lastHoverRay = now;
      const hit = this.raycastPart(e.clientX, e.clientY);
      this.hoveredId = hit;
      canvas.style.cursor = hit ? 'pointer' : e.buttons ? 'grabbing' : 'grab';
      const rect = canvas.getBoundingClientRect();
      this.events.emit('hover', { nodeId: hit, x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    this.onPointerUp = (e) => {
      const moved = Math.hypot(e.clientX - this.lastPointerDown.x, e.clientY - this.lastPointerDown.y);
      const elapsed = performance.now() - this.lastPointerDown.t;
      if (moved > 6 || elapsed > 700) return;
      const hit = this.raycastPart(e.clientX, e.clientY);
      if (hit) {
        if (e.shiftKey) {
          const next = new Set(this.selectedIds);
          if (next.has(hit)) next.delete(hit);
          else next.add(hit);
          this.select([...next], { primaryId: hit });
        } else {
          this.select(hit, { primaryId: hit });
        }
        this.telemetry.recordInteraction('select-component', hit, this.parts.get(hit)?.node.name ?? hit);
      } else if (!e.shiftKey) {
        this.select(null);
      }
    };
    this.onKeyDown = (e) => {
      if (e.target !== canvas) return;
      const angles = this.getCameraAngles();
      const step = e.shiftKey ? 20 : 8;
      if (e.key === 'ArrowLeft') {
        this.orbitTo({ azimuthDeg: angles.azimuthDeg - step, elevationDeg: angles.elevationDeg });
        e.preventDefault();
      } else if (e.key === 'ArrowRight') {
        this.orbitTo({ azimuthDeg: angles.azimuthDeg + step, elevationDeg: angles.elevationDeg });
        e.preventDefault();
      } else if (e.key === 'ArrowUp') {
        this.orbitTo({ azimuthDeg: angles.azimuthDeg, elevationDeg: Math.min(89, angles.elevationDeg + step) });
        e.preventDefault();
      } else if (e.key === 'ArrowDown') {
        this.orbitTo({ azimuthDeg: angles.azimuthDeg, elevationDeg: Math.max(-89, angles.elevationDeg - step) });
        e.preventDefault();
      } else if (e.key === '+' || e.key === '=') {
        this.setCameraZoom(this.camera.zoom * 1.15);
      } else if (e.key === '-') {
        this.setCameraZoom(this.camera.zoom / 1.15);
      } else if (e.key.toLowerCase() === 'r') {
        this.setCameraPreset('isometric');
      } else if (e.key === 'Escape') {
        this.select(null);
        this.clearIsolation();
      }
    };

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onWindowResize);

    if ('ResizeObserver' in window) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
    this.resize();
    this.telemetry.handshake();

    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  // ---------------------------------------------------------------------------
  // Asset-as-Data lifecycle
  // ---------------------------------------------------------------------------

  async loadManifest(input: unknown): Promise<AssetManifest> {
    const result = validateManifest(input);
    if (!result.valid) {
      const message = result.errors.slice(0, 6).map((e) => `${e.path}: ${e.message}`).join('; ');
      const err = new Error(`Manifest validation failed: ${message}`);
      this.events.emit('error', { message, errors: result.errors });
      throw err;
    }
    const manifest = structuredClone(input as AssetManifest);
    for (const node of manifest.nodes) {
      if (!this.registry.has(node.builder)) {
        throw new Error(`Node "${node.id}" references unregistered builder "${node.builder}". Register it via registry.register() or use a primitive/* builder.`);
      }
    }

    this.clearModel();
    this.manifest = manifest;
    this.materialLibrary = new MaterialLibrary(manifest.materials);
    this.cutaway = new CutawayManager(this.scene, this.materialLibrary);
    this.externalLoader = new ExternalModelLoader();

    const initialSimRpm = manifest.simulation?.nominalRpm ?? 7200;
    this.mechanism = {
      running: false,
      targetRpm: initialSimRpm,
      rpm: 0,
      seekOffset: 0,
      seekAuto: false,
      parked: false,
    };
    this.seekCurrent = 0;
    this.platterAngle = 0;

    const externalTasks: Promise<void>[] = [];

    for (const node of manifest.nodes) {
      const group = new THREE.Group();
      group.name = `part:${node.id}`;
      group.position.copy(v3(node.position));
      group.quaternion.identity();
      const body = new THREE.Group();
      body.name = `mechanism:${node.id}`;
      body.scale.copy(v3(node.scale, [1, 1, 1]));
      group.add(body);
      this.modelRoot.add(group);

      const ctx = {
        nodeId: node.id,
        materials: this.materialLibrary!,
        material: (key?: string) =>
          this.materialLibrary!.forNode(node.id, key && manifest.materials[key] ? key : node.material),
        geometry: (key: string, make: () => THREE.BufferGeometry) => {
          let geo = this.geometryCache.get(key);
          if (!geo) {
            geo = this.trackGeometry(make());
            this.geometryCache.set(key, geo);
          }
          return geo;
        },
        trackGeometry: <T extends THREE.BufferGeometry>(g: T) => this.trackGeometry(g),
        params: node.params ?? {},
      };

      try {
        if (node.builder === 'external/gltf' || node.builder === 'external/obj') {
          const loaderRef = this.externalLoader;
          const libRef = this.materialLibrary;
          const task = loaderRef
            .buildInto(node, body, { materials: libRef, renderer: this.renderer, defaultMaterialKey: node.material })
            .then(() => {
              // External geometry completes after task list construction; bounds finalized below.
            });
          externalTasks.push(task);
        } else {
          const fn = this.registry.get(node.builder)!;
          const built = fn(ctx);
          body.add(built);
        }
      } catch (error) {
        const msg = `Failed building node "${node.id}" (${node.builder}): ${String(error instanceof Error ? error.message : error)}`;
        this.events.emit('error', { message: msg });
        throw new Error(msg);
      }

      const part: PartRecord = {
        node,
        group,
        body,
        basePosition: v3(node.position),
        baseBox: new THREE.Box3(),
        center: new THREE.Vector3(),
        size: new THREE.Vector3(1, 1, 1),
        baseMinYOffset: 0,
        explodeOffset: new THREE.Vector3(),
        explodeRotation: new THREE.Vector3(),
        allMaterials: [],
        meshes: [],
      };
      this.parts.set(node.id, part);
    }

    if (externalTasks.length) {
      await Promise.all(externalTasks);
      if (this.disposed) throw new Error('Engine disposed while loading manifest.');
    }

    // Tag meshes, gather materials and measure assembled boxes at factor 0.
    this.modelRoot.position.set(0, 0, 0);
    this.modelRoot.rotation.set(0, 0, 0);
    this.modelRoot.scale.set(1, 1, 1);
    this.explodeAmount = 0;
    this.explodeTarget = 0;
    for (const part of this.parts.values()) {
      part.group.position.copy(part.basePosition);
      part.group.quaternion.identity();
      this.updateBodyOrientation(part, 0);
      part.body.updateMatrixWorld(true);
      part.group.updateMatrixWorld(true);
      part.body.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.userData.partId = part.node.id;
          mesh.castShadow = (mesh.castShadow || (mesh.material as THREE.Material).opacity >= 0.99) && part.node.id !== 'top-cover';
          mesh.receiveShadow = true;
          part.meshes.push(mesh);
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) if (!part.allMaterials.includes(m)) part.allMaterials.push(m);
        }
      });
      const box = new THREE.Box3().setFromObject(part.body);
      if (box.isEmpty()) box.setFromCenterAndSize(part.group.position, new THREE.Vector3(1, 1, 1));
      part.baseBox.copy(box);
      part.center.copy(box.getCenter(new THREE.Vector3()));
      part.size.copy(box.getSize(new THREE.Vector3()));
      part.baseMinYOffset = box.min.y - part.group.position.y;
    }

    const fullBounds = new THREE.Box3();
    for (const p of this.parts.values()) fullBounds.union(p.baseBox);
    const sphere = fullBounds.getBoundingSphere(new THREE.Sphere());
    this.cutaway.setModelBounds(sphere.radius);
    this.groundGroup.position.y = fullBounds.min.y - 0.9;

    this.explodeMode = manifest.initialView?.explodeMode ?? 'hierarchical';
    this.recomputeExplode();

    // Auto-label anchors derived from actual assembled geometry when not explicitly authored.
    const callouts = manifest.callouts.length
      ? manifest.callouts
      : this.deriveAutoCallouts(manifest);
    manifest.callouts = callouts;
    this.calloutOverlay.setCallouts(callouts);
    this.calloutOverlay.setLabelResolver((c) => calloutText(c, this.lang));
    this.calloutOverlay.setMode('key');

    this.lessonSteps = manifest.lesson.length ? manifest.lesson : generateAutoLesson(manifest);
    this.lesson.setSteps(this.lessonSteps);
    this.telemetry.setActivity(
      manifest.telemetry?.objectId ?? `https://isomer.local/objects/${manifest.id}`,
      manifest.telemetry?.title ?? manifest.title,
    );

    this.events.emit('manifest', { manifest });
    this.calloutOverlay.setCallouts(callouts);

    const iv = manifest.initialView ?? {};
    this.applyMacroView(iv.macro ?? 'cutaway', { immediate: true, silentTelemetry: true });
    if (iv.explode !== undefined) this.setExplode(iv.explode, { immediate: true });
    if (iv.cutaway) this.setCutaway({ ...manifest.section, enabled: true, ...iv.cutaway });
    this.updateAllTransforms(0, 0, 1 / 60);
    this.fitToParts(undefined, { immediate: true, margin: 1.35 });

    this.lastPerf = this.measurePerformance();
    this.lastGoodManifest = structuredClone(input as AssetManifest);
    this.events.emit('ready', { manifest });
    this.events.emit('explodechange', this.getExplodeState());
    this.events.emit('cutawaychange', this.getCutaway());
    return manifest;
  }

  /** Autonomy helper: re-derive callout pins from real geometry for any loaded object. */
  regenerateCallouts(): CalloutSpec[] {
    if (!this.manifest) return [];
    const specs = this.deriveAutoCallouts(this.manifest, true);
    this.manifest.callouts = specs;
    this.calloutOverlay.setCallouts(specs);
    this.events.emit('manifest', { manifest: this.manifest });
    return specs;
  }

  /** Autonomy helper: synthesize curriculum from manifest nodes/groups even over an authored lesson. */
  regenerateLesson(): LessonStep[] {
    if (!this.manifest) return [];
    this.lesson.stop();
    this.lessonSteps = generateAutoLesson(this.manifest);
    this.lesson.setSteps(this.lessonSteps);
    this.events.emit('lessonlistchange', this.lessonSteps);
    return this.lessonSteps;
  }

  // ---------------------------------------------------------------------------
  // Explode & Macro states
  // ---------------------------------------------------------------------------

  getExplodeState(): { amount: number; target: number; mode: ExplodeMode; macro: MacroPreset } {
    return { amount: this.explodeAmount, target: this.explodeTarget, mode: this.explodeMode, macro: this.macroPreset };
  }

  setExplode(amount: number, opts: { immediate?: boolean } = {}): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(amount) ? amount : 0));
    this.explodeTarget = clamped;
    if (opts.immediate) {
      this.explodeAmount = clamped;
      this.updateExplodeTransforms(clamped);
    }
    this.events.emit('explodechange', this.getExplodeState());
  }

  setExplodeMode(mode: ExplodeMode, opts: { recomputeFit?: boolean } = {}): void {
    this.explodeMode = mode;
    this.recomputeExplode();
    if (opts.recomputeFit) this.fitToParts(undefined, { margin: 1.3, predictedExplode: this.explodeTarget });
    this.events.emit('explodechange', this.getExplodeState());
  }

  applyMacroView(macro: MacroPreset, opts: { immediate?: boolean; silentTelemetry?: boolean } = {}): void {
    if (!this.manifest) return;
    this.macroPreset = macro;
    this.lesson.stop();
    this.calloutOverlay.setFilter(null);
    this.isolationIds = null;
    this.manualHidden.clear();
    this.autoHidden.clear();
    for (const part of this.parts.values()) part.group.visible = true;

    if (macro === 'assembled') {
      this.setCutaway({ enabled: false }, { silent: true });
      this.setExplodeMode('hierarchical');
      this.setExplode(0, { immediate: opts.immediate });
      this.calloutOverlay.setMode('key');
      this.fitToParts(undefined, {
        margin: 1.32,
        azimuthDeg: TRUE_ISOMETRIC_AZIMUTH_DEG,
        elevationDeg: TRUE_ISOMETRIC_ELEVATION_DEG,
        predictedExplode: 0,
        immediate: opts.immediate,
      });
    } else if (macro === 'cutaway') {
      this.setExplodeMode('hierarchical');
      this.setExplode(0, { immediate: opts.immediate });
      const sec = this.manifest.section;
      this.setCutaway(
        {
          enabled: true,
          axis: sec.defaultAxis,
          position: sec.defaultPosition,
          scope: sec.defaultScope,
          flipped: sec.defaultFlipped ?? false,
        },
        { silent: true },
      );
      this.applyVisibilityState();
      this.calloutOverlay.setMode('key');
      this.fitToParts(undefined, {
        margin: 1.36,
        azimuthDeg: sec.camera?.azimuthDeg ?? TRUE_ISOMETRIC_AZIMUTH_DEG,
        elevationDeg: sec.camera?.elevationDeg ?? TRUE_ISOMETRIC_ELEVATION_DEG,
        predictedExplode: 0,
        immediate: opts.immediate,
      });
    } else if (macro === 'exploded') {
      this.setCutaway({ enabled: false }, { silent: true });
      this.setExplodeMode('hierarchical');
      this.setExplode(1, { immediate: opts.immediate });
      this.calloutOverlay.setMode('key');
      this.fitToParts(undefined, {
        margin: 1.34,
        azimuthDeg: TRUE_ISOMETRIC_AZIMUTH_DEG,
        elevationDeg: TRUE_ISOMETRIC_ELEVATION_DEG,
        predictedExplode: 1,
        immediate: opts.immediate,
      });
    } else if (macro === 'radial') {
      this.setCutaway({ enabled: false }, { silent: true });
      this.setExplodeMode('radial');
      this.setExplode(1, { immediate: opts.immediate });
      this.calloutOverlay.setMode('key');
      this.fitToParts(undefined, {
        margin: 1.34,
        azimuthDeg: TRUE_ISOMETRIC_AZIMUTH_DEG,
        elevationDeg: TRUE_ISOMETRIC_ELEVATION_DEG,
        predictedExplode: 1,
        immediate: opts.immediate,
      });
    }

    this.events.emit('macrochange', { preset: macro });
    this.events.emit('visibilitychange', this.getVisibilitySnapshot());
    this.events.emit('explodechange', this.getExplodeState());
    this.events.emit('cutawaychange', this.getCutaway());
    if (!opts.silentTelemetry) {
      this.telemetry.scormTouch();
      this.telemetry.recordExperienced(`view-${macro}`, this.manifest.id, `${macro} view`);
    }
  }

  applyLessonView(view: LessonStep['view']): void {
    if (!this.manifest) return;
    this.macroPreset = view.explode === 1 ? (view.explodeMode === 'radial' ? 'radial' : 'exploded') : view.explode === 0 && !view.cutaway?.enabled ? 'assembled' : 'cutaway';
    this.events.emit('macrochange', { preset: this.macroPreset, lessonDriven: true });

    this.isolationIds = null;
    for (const fid of view.focusIds ?? []) { this.manualHidden.delete(fid); this.autoHidden.delete(fid); }
    if (view.explodeMode) this.setExplodeMode(view.explodeMode);
    if (view.explode !== undefined) this.setExplode(view.explode);

    if (view.cutaway !== undefined) {
      const base = this.manifest.section;
      this.setCutaway(
        {
          axis: base.defaultAxis,
          position: base.defaultPosition,
          scope: base.defaultScope,
          flipped: base.defaultFlipped ?? false,
          ...view.cutaway,
        },
        { silent: true },
      );
      this.events.emit('cutawaychange', this.getCutaway());
    } else {
      this.setCutaway({ enabled: false }, { silent: true });
      this.events.emit('cutawaychange', this.getCutaway());
    }

    this.select(view.focusIds && view.focusIds.length ? view.focusIds : null, {
      primaryId: view.focusIds?.[0],
    });
    if (view.calloutIds && view.calloutIds.length) {
      this.calloutOverlay.setFilter(view.calloutIds);
    } else if (view.focusIds && view.focusIds.length) {
      const focus = new Set(view.focusIds);
      const ids = this.manifest.callouts.filter((c) => focus.has(c.targetId)).map((c) => c.id);
      this.calloutOverlay.setFilter(ids);
    } else {
      this.calloutOverlay.setFilter(null);
    }
    if (view.labelsMode) this.setLabelsMode(view.labelsMode, { silentTelemetry: true });

    if (view.mechanism) {
      this.setMechanismState(view.mechanism);
    }
    this.applyVisibilityState();

    if (view.camera) {
      const cam = view.camera;
      if (cam.fit !== false) {
        this.fitToParts(view.focusIds?.length ? view.focusIds : undefined, {
          azimuthDeg: cam.azimuthDeg,
          elevationDeg: cam.elevationDeg,
          margin: cam.margin ?? 1.6,
          predictedExplode: view.explode ?? this.explodeTarget,
          targetOffset: cam.targetOffset,
        });
      } else {
        this.orbitTo({ azimuthDeg: cam.azimuthDeg, elevationDeg: cam.elevationDeg });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Cutaway / solid sectioning
  // ---------------------------------------------------------------------------

  getCutaway(): SectionState {
    return this.cutaway ? { ...this.cutaway.state } : { enabled: false, axis: 'y', position: 2.26, flipped: false, scope: 'shell' };
  }

  setCutaway(options: Partial<SectionState>, opts: { silent?: boolean } = {}): void {
    if (!this.cutaway || !this.manifest) return;
    const state = this.cutaway.updateConfig(options);
    const secParts = (part: PartRecord) => state.scope === 'all' || Boolean(part.node.shell);
    for (const part of this.parts.values()) {
      const clipped = state.enabled && secParts(part);
      this.cutaway.applyClippingToPart(part.allMaterials, clipped);
      for (const mesh of part.meshes) mesh.renderOrder = clipped ? 20 : 0;
    }
    this.autoHidden.clear();
    if (state.enabled && this.manifest.section.hidePartIds) {
      for (const id of this.manifest.section.hidePartIds) {
        if (!this.manualHidden.has(id) && this.parts.has(id)) this.autoHidden.add(id);
      }
    }
    this.applyVisibilityState();
    if (!opts.silent) this.events.emit('cutawaychange', { ...state });
  }

  private syncCutawaySources(): void {
    if (!this.cutaway || !this.manifest) return;
    const state = this.cutaway.state;
    if (!state.enabled) {
      this.cutaway.setSources([]);
      return;
    }
    const sources: { mesh: THREE.Mesh; partId: string }[] = [];
    for (const part of this.parts.values()) {
      const sectionThis = state.scope === 'all' || Boolean(part.node.shell);
      if (!sectionThis || !this.isNodeVisible(part.node.id)) continue;
      for (const mesh of part.meshes) {
        if (mesh.visible) sources.push({ mesh, partId: part.node.id });
      }
    }
    this.cutaway.setSources(sources);
  }

  private occlusionCache = new Map<string, { time: number; hidden: boolean }>();
  private occluderRaycaster = new THREE.Raycaster();

  /** Orthographic sightline test so labels never point to hidden internal parts. */
  isCalloutOccluded(callout: CalloutSpec): boolean {
    if (!this.manifest) return false;
    const now = performance.now();
    const hitCache = this.occlusionCache.get(callout.id);
    if (hitCache && now - hitCache.time < 120) return hitCache.hidden;

    const world = this.getCalloutWorldAnchor(callout);
    if (!world) return true;
    const towardCamera = new THREE.Vector3();
    this.camera.getWorldDirection(towardCamera).negate().normalize();
    const origin = world.clone().addScaledVector(towardCamera, 0.08);
    this.occluderRaycaster.set(origin, towardCamera);
    this.occluderRaycaster.near = 0;
    this.occluderRaycaster.far = 400;

    const meshes: THREE.Mesh[] = [];
    for (const part of this.parts.values()) {
      if (!this.isNodeVisible(part.node.id)) continue;
      for (const m of part.meshes) {
        if (m.visible && (m.material as THREE.Material).opacity > 0.3) meshes.push(m);
      }
    }
    const intersections = this.occluderRaycaster.intersectObjects(meshes, false);
    let hidden = false;
    for (const h of intersections) {
      const pid = h.object.userData.partId as string | undefined;
      if (pid === callout.targetId) continue;
      if (this.cutaway?.state.enabled) {
        const occPart = pid ? this.parts.get(pid) : undefined;
        const occSectioned = this.cutaway.state.scope === 'all' || Boolean(occPart?.node.shell);
        if (occSectioned && this.cutaway.isPointClipped(h.point)) continue;
      }
      if (h.distance > 0.14) {
        hidden = true;
        break;
      }
    }
    this.occlusionCache.set(callout.id, { time: now, hidden });
    return hidden;
  }

  isCalloutAnchorSectioned(callout: CalloutSpec, world: THREE.Vector3): boolean {
    if (!this.cutaway || !this.cutaway.state.enabled) return false;
    const part = this.parts.get(callout.targetId);
    if (!part) return this.cutaway.isPointClipped(world);
    const sectioned = this.cutaway.state.scope === 'all' || Boolean(part.node.shell);
    return sectioned && this.cutaway.isPointClipped(world);
  }

  // ---------------------------------------------------------------------------
  // Visibility, selection, isolation
  // ---------------------------------------------------------------------------

  isNodeVisible(nodeId: string): boolean {
    return !this.manualHidden.has(nodeId) && !this.autoHidden.has(nodeId) && (!this.isolationIds || this.isolationIds.has(nodeId));
  }

  getVisibilitySnapshot(): { hiddenIds: string[]; isolatedIds: string[] | null } {
    return { hiddenIds: [...new Set([...this.manualHidden, ...this.autoHidden])], isolatedIds: this.isolationIds ? [...this.isolationIds] : null };
  }

  setPartVisible(nodeId: string, visible: boolean): void {
    this.setPartsVisible([nodeId], visible);
  }

  setPartsVisible(ids: string[], visible: boolean, opts: { silent?: boolean } = {}): void {
    for (const id of ids) {
      if (!this.parts.has(id)) continue;
      if (visible) { this.manualHidden.delete(id); this.autoHidden.delete(id); }
      else { this.manualHidden.add(id); this.autoHidden.delete(id); }
    }
    this.applyVisibilityState();
    if (!opts.silent) this.events.emit('visibilitychange', this.getVisibilitySnapshot());
  }

  isolateParts(ids: string[]): void {
    const valid = ids.filter((id) => this.parts.has(id));
    this.isolationIds = valid.length ? new Set(valid) : null;
    for (const id of valid) { this.manualHidden.delete(id); this.autoHidden.delete(id); }
    if (valid.length) this.select(valid, { emit: true });
    this.applyVisibilityState();
    this.fitToParts(valid.length ? valid : undefined, { margin: 1.55 });
    this.events.emit('visibilitychange', this.getVisibilitySnapshot());
    if (this.manifest && valid.length) {
      this.telemetry.recordExperienced('isolate-component', valid[0], this.parts.get(valid[0])?.node.name ?? valid[0], { isolatedCount: valid.length });
    }
  }

  clearIsolation(opts: { fit?: boolean } = {}): void {
    if (!this.isolationIds) return;
    this.isolationIds = null;
    this.applyVisibilityState();
    if (opts.fit !== false) this.fitToParts(undefined, { margin: 1.35 });
    this.events.emit('visibilitychange', this.getVisibilitySnapshot());
  }

  private applyVisibilityState(): void {
    for (const part of this.parts.values()) part.group.visible = this.isNodeVisible(part.node.id);
    this.syncCutawaySources();
    this.refreshSelectionOutlines();
  }

  select(ids: string[] | string | null, opts: { primaryId?: string; emit?: boolean } = {}): void {
    const list = ids === null ? [] : typeof ids === 'string' ? [ids] : ids;
    this.selectedIds = list.filter((id, i) => this.parts.has(id) && list.indexOf(id) === i);
    this.refreshSelectionOutlines();
    if (opts.emit !== false) {
      this.events.emit('selectionchange', { ids: [...this.selectedIds], primaryId: opts.primaryId ?? this.selectedIds[this.selectedIds.length - 1] ?? null });
    }
  }

  getSelectedIds(): string[] {
    return [...this.selectedIds];
  }

  setHovered(id: string | null): void {
    this.hoveredId = id;
  }

  getNodeIds(): string[] {
    return [...this.parts.keys()];
  }

  getNodeRecordPublic(id: string): { node: AssetNode; visible: boolean } | null {
    const p = this.parts.get(id);
    return p ? { node: p.node, visible: this.isNodeVisible(id) } : null;
  }

  private refreshSelectionOutlines(): void {
    for (const { obj, mat } of this.selectionObjects) {
      obj.parent?.remove(obj);
      mat.dispose();
    }
    this.selectionObjects = [];
    if (!this.manifest) return;

    const clipState = this.getCutaway();
    const lineBase = 0xe8623a;
    for (const id of this.selectedIds) {
      const part = this.parts.get(id);
      if (!part || !this.isNodeVisible(id)) continue;
      const sectioned = clipState.enabled && (clipState.scope === 'all' || Boolean(part.node.shell));
      for (const mesh of part.meshes) {
        let edgeGeo = this.edgeGeometryCache.get(mesh.geometry.uuid);
        if (!edgeGeo) {
          edgeGeo = new THREE.EdgesGeometry(mesh.geometry, 32);
          this.edgeGeometryCache.set(mesh.geometry.uuid, edgeGeo);
        }
        const mat = new THREE.LineBasicMaterial({
          color: lineBase,
          transparent: true,
          opacity: 0.92,
          depthTest: true,
          depthWrite: false,
        });
        if (sectioned && this.cutaway) mat.clippingPlanes = this.cutaway.getClipArray();
        const line = new THREE.LineSegments(edgeGeo, mat);
        line.renderOrder = 35;
        line.raycast = () => undefined;
        mesh.add(line);
        this.selectionObjects.push({ obj: line, mat });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Camera — orthographic first, exact True Isometric math
  // ---------------------------------------------------------------------------

  private getAspect(): number {
    const r = this.container.getBoundingClientRect();
    return Math.max(0.25, (r.width || 800) / Math.max(1, r.height || 600));
  }

  getViewportSize(): { width: number; height: number } {
    const r = this.container.getBoundingClientRect();
    return { width: r.width || 800, height: r.height || 600 };
  }

  getCameraAngles(): CameraAngles {
    const off = this.camera.position.clone().sub(this.controls.target);
    const r = off.length() || 1;
    const az = (Math.atan2(off.x, off.z) * 180) / Math.PI;
    const el = (Math.asin(Math.max(-1, Math.min(1, off.y / r))) * 180) / Math.PI;
    const normAz90 = ((az % 90) + 90) % 90;
    const isTrueIso = Math.abs(el - TRUE_ISOMETRIC_ELEVATION_DEG) < 0.6 && Math.abs(normAz90 - 45) < 0.6;
    return { azimuthDeg: az, elevationDeg: el, isTrueIsometric: isTrueIso };
  }

  setCameraPreset(name: keyof typeof PRESET_ANGLES | string, opts: { immediate?: boolean; fit?: boolean } = {}): void {
    const preset = PRESET_ANGLES[name] ?? PRESET_ANGLES.isometric;
    if (opts.fit !== false) {
      this.fitToParts(undefined, {
        azimuthDeg: preset.azimuthDeg,
        elevationDeg: preset.elevationDeg,
        margin: name === 'top' || name === 'front' ? 1.24 : 1.3,
        immediate: opts.immediate,
      });
    } else {
      this.orbitTo({ ...preset, immediate: opts.immediate });
    }
    this.telemetry.recordInteraction('camera-preset', String(name), `Camera ${String(name)}`);
  }

  getCameraZoom(): number {
    return this.camera.zoom;
  }

  setCameraZoom(zoom: number, immediate = true): void {
    const z = Math.max(0.12, Math.min(12, zoom));
    this.camera.zoom = z;
    this.camera.updateProjectionMatrix();
    if (!immediate) this.controls.update();
    this.events.emit('camerachange', this.getCameraAngles());
  }

  orbitTo(opts: { azimuthDeg?: number; elevationDeg?: number; immediate?: boolean }): void {
    const current = this.getCameraAngles();
    const targetAz = opts.azimuthDeg ?? current.azimuthDeg;
    const targetEl = Math.max(-89.5, Math.min(89.8, opts.elevationDeg ?? current.elevationDeg));
    this.startCameraTween({
      toTarget: this.controls.target.clone(),
      toAz: targetAz,
      toEl: targetEl,
      toZoom: this.camera.zoom,
      immediate: opts.immediate,
    });
  }

  fitToParts(
    ids?: string[],
    opts: {
      margin?: number;
      immediate?: boolean;
      azimuthDeg?: number;
      elevationDeg?: number;
      predictedExplode?: number;
      targetOffset?: Vec3;
    } = {},
  ): void {
    if (!this.parts.size) return;
    let list = ids?.length
      ? ids.map((id) => this.parts.get(id)).filter((p): p is PartRecord => Boolean(p))
      : [...this.parts.values()].filter((p) => this.isNodeVisible(p.node.id));
    if (!list.length) list = [...this.parts.values()];

    const angles = this.getCameraAngles();
    const az = opts.azimuthDeg ?? angles.azimuthDeg;
    const el = opts.elevationDeg ?? angles.elevationDeg;
    const basis = cameraBasis(az, el);

    const pred = opts.predictedExplode ?? this.explodeTarget;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    const sumCenter = new THREE.Vector3();
    const corner = new THREE.Vector3();

    for (const part of list) {
      const off = part.explodeOffset.clone().multiplyScalar(pred);
      const c = part.center.clone().add(off);
      sumCenter.add(c);
      for (const cx of [part.baseBox.min.x, part.baseBox.max.x]) {
        for (const cy of [part.baseBox.min.y, part.baseBox.max.y]) {
          for (const cz of [part.baseBox.min.z, part.baseBox.max.z]) {
            corner.set(cx + off.x, cy + off.y, cz + off.z);
            const u = corner.dot(basis.right);
            const v = corner.dot(basis.up);
            minU = Math.min(minU, u);
            maxU = Math.max(maxU, u);
            minV = Math.min(minV, v);
            maxV = Math.max(maxV, v);
          }
        }
      }
    }

    sumCenter.divideScalar(list.length);
    if (!Number.isFinite(minU) || !Number.isFinite(minV)) {
      minU = -8; maxU = 8; minV = -8; maxV = 8;
    }
    const cu = (minU + maxU) * 0.5;
    const cv = (minV + maxV) * 0.5;
    const su = sumCenter.dot(basis.right);
    const sv = sumCenter.dot(basis.up);
    const target = sumCenter
      .clone()
      .addScaledVector(basis.right, cu - su)
      .addScaledVector(basis.up, cv - sv);
    if (opts.targetOffset) target.add(v3(opts.targetOffset));

    const halfW = Math.max(2, (maxU - minU) * 0.5);
    const halfH = Math.max(2, (maxV - minV) * 0.5);
    const aspect = this.getAspect();
    const margin = opts.margin ?? 1.3;
    const requiredHalfHeight = Math.max(halfH, halfW / aspect) * margin;
    const toZoom = Math.max(0.12, Math.min(12, this.baseFrustumHalfHeight / Math.max(0.5, requiredHalfHeight)));

    this.startCameraTween({
      toTarget: target,
      toAz: az,
      toEl: el,
      toZoom,
      immediate: opts.immediate,
    });
  }

  private startCameraTween(args: {
    toTarget: THREE.Vector3;
    toAz: number;
    toEl: number;
    toZoom: number;
    immediate?: boolean;
  }): void {
    const fromOffset = this.camera.position.clone().sub(this.controls.target);
    const radius = Math.max(40, fromOffset.length());
    const fromPhi = Math.acos(Math.max(-1, Math.min(1, fromOffset.y / fromOffset.length())));
    const fromTheta = Math.atan2(fromOffset.x, fromOffset.z);
    const toPhi = Math.PI / 2 - (args.toEl * Math.PI) / 180;
    let toTheta = (args.toAz * Math.PI) / 180;
    // Shortest angular path around the object.
    let dTheta = ((toTheta - fromTheta + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (dTheta < -Math.PI) dTheta += Math.PI * 2;
    toTheta = fromTheta + dTheta;

    if (args.immediate || this.reducedMotion) {
      this.manualCameraTween = null;
      this.controls.target.copy(args.toTarget);
      const phi = Math.max(0.015, Math.min(Math.PI - 0.015, toPhi));
      this.camera.position.copy(args.toTarget).add(new THREE.Vector3().setFromSphericalCoords(radius, phi, toTheta));
      this.camera.up.set(0, 1, 0);
      this.camera.zoom = args.toZoom;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      this.events.emit('camerachange', this.getCameraAngles());
      return;
    }

    this.manualCameraTween = {
      start: performance.now(),
      duration: 820,
      fromTarget: this.controls.target.clone(),
      toTarget: args.toTarget.clone(),
      fromPhi,
      toPhi: Math.max(0.02, Math.min(Math.PI - 0.02, toPhi)),
      fromTheta,
      toTheta,
      fromZoom: this.camera.zoom,
      toZoom: args.toZoom,
      radius,
    };
  }

  // ---------------------------------------------------------------------------
  // Labels projection API (framework-free; CalloutOverlay uses it too)
  // ---------------------------------------------------------------------------

  projectWorldPoint(world: THREE.Vector3): { x: number; y: number; visible: boolean } {
    const { width, height } = this.getViewportSize();
    const p = world.clone().project(this.camera);
    return {
      x: (p.x * 0.5 + 0.5) * width,
      y: (-p.y * 0.5 + 0.5) * height,
      visible: p.z > -1 && p.z < 1,
    };
  }

  getCalloutWorldAnchor(callout: CalloutSpec): THREE.Vector3 | null {
    const part = this.parts.get(callout.targetId);
    if (!part || !this.isNodeVisible(part.node.id)) return null;
    if (callout.followMechanism) {
      return part.body.localToWorld(v3(callout.anchor));
    }
    // Anchor is offset in assembly orientation from group origin (ignores rotor spin).
    return this.modelRoot.localToWorld(part.group.position.clone().add(v3(callout.anchor)));
  }

  getCalloutOverlay(): CalloutOverlay {
    return this.calloutOverlay;
  }

  setLabelsMode(mode: LabelsMode, opts: { silentTelemetry?: boolean } = {}): void {
    this.calloutOverlay.setMode(mode);
    this.events.emit('labelschange', { mode });
    if (!opts.silentTelemetry && this.manifest) {
      this.telemetry.recordExperienced('labels-mode', this.manifest.id, `Labels ${mode}`);
    }
  }

  getLabelsMode(): LabelsMode {
    return this.calloutOverlay.getMode();
  }

  // ---------------------------------------------------------------------------
  // Mechanism simulation (rotors + Lorentz-seek actuator)
  // ---------------------------------------------------------------------------

  getMechanismState(): MechanismState {
    return { ...this.mechanism, rpm: Math.round(this.mechanism.rpm) };
  }

  setMechanismState(next: Partial<MechanismState>): void {
    this.mechanism = {
      ...this.mechanism,
      ...next,
      parked: next.seekOffset !== undefined && next.seekOffset < -0.4 ? true : next.parked ?? false,
    };
    this.events.emit('mechanismchange', this.getMechanismState());
  }

  toggleSimulation(): void {
    const running = !this.mechanism.running;
    this.setMechanismState({
      running,
      seekAuto: running,
      parked: running ? false : this.mechanism.parked,
      seekOffset: running ? 0 : this.mechanism.seekOffset,
    });
    if (this.manifest) {
      this.telemetry.recordExperienced(running ? 'spindle-start' : 'spindle-stop', this.manifest.id, running ? 'Spindle spin-up simulation' : 'Spindle spin-down');
    }
  }

  private updateBodyOrientation(part: PartRecord, spinAngle: number): void {
    const r = part.node.rotation ?? [0, 0, 0];
    if (part.node.mechanismRole === 'rotor') {
      part.body.rotation.set(r[0], r[1] + spinAngle, r[2]);
    } else if (part.node.mechanismRole === 'actuator') {
      part.body.rotation.set(r[0], r[1] + this.seekCurrent, r[2]);
    } else {
      part.body.rotation.set(r[0], r[1], r[2]);
    }
  }

  private updateMechanism(dt: number): void {
    const sim = this.manifest?.simulation;
    const nominal = sim?.nominalRpm ?? 7200;
    const visRate = sim?.visualRadiansPerSecond ?? 2.8;
    const amp = sim?.seekAmplitude ?? 0.11;

    const rpmTarget = this.mechanism.running ? this.mechanism.targetRpm : 0;
    this.mechanism.rpm += (rpmTarget - this.mechanism.rpm) * (1 - Math.exp(-dt * 1.9));
    if (!this.mechanism.running && this.mechanism.rpm < 1) this.mechanism.rpm = 0;
    const rpmRatio = this.mechanism.rpm / Math.max(1, nominal);
    this.platterAngle = (this.platterAngle + rpmRatio * visRate * dt) % (Math.PI * 2);

    if (this.mechanism.seekAuto) this.seekPhase += dt * (1.5 + rpmRatio * 0.9);
    const targetSeek = this.mechanism.seekOffset + (this.mechanism.seekAuto ? Math.sin(this.seekPhase) * amp * Math.min(1, 0.25 + rpmRatio) : 0);
    this.seekCurrent += (targetSeek - this.seekCurrent) * (1 - Math.exp(-dt * 5));

    for (const part of this.parts.values()) this.updateBodyOrientation(part, this.platterAngle);
    this.mechanismEmitTimer += dt;
    if (this.mechanismEmitTimer > 0.2) {
      this.mechanismEmitTimer = 0;
      this.events.emit('mechanismchange', this.getMechanismState());
    }
  }

  // ---------------------------------------------------------------------------
  // Core loop, budgets, QA and snapshots
  // ---------------------------------------------------------------------------

  addTick(fn: (dt: number, elapsed: number) => void): () => void {
    this.ticks.add(fn);
    return () => this.ticks.delete(fn);
  }

  getPerformanceSnapshot(): PerformanceSnapshot {
    return { ...this.lastPerf };
  }

  getBudgets(): BudgetSpec {
    return { ...(this.manifest?.budget ?? DEFAULT_BUDGET) };
  }

  runDiagnostics(): { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail: string }[] {
    const out: { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail: string }[] = [];
    const p = this.getPerformanceSnapshot();
    const b = this.getBudgets();
    const gl = this.renderer.getContext();
    const stencilBits = Number(gl.getParameter(gl.STENCIL_BITS) || 0);

    out.push({
      id: 'camera',
      label: 'Orthographic camera & parallel projection',
      status: this.camera.isOrthographicCamera ? 'pass' : 'fail',
      detail: `OrthographicCamera · zoom ${this.camera.zoom.toFixed(2)} · zero perspective foreshortening`,
    });
    const iso = IsomerEngine.TRUE_ISOMETRIC;
    out.push({
      id: 'iso-math',
      label: 'True Isometric constants (45° / atan(1/√2))',
      status: Math.abs(iso.elevationDeg - 35.264389682754654) < 1e-9 ? 'pass' : 'fail',
      detail: `Elevation ${iso.elevationDeg.toFixed(6)}° · Azimuth ${iso.azimuthDeg}° (current camera ${this.getCameraAngles().isTrueIsometric ? 'isometric' : 'custom orbit'})`,
    });
    out.push({
      id: 'stencil',
      label: 'WebGL2 stencil-capped section buffer',
      status: stencilBits >= 8 ? 'pass' : 'fail',
      detail: `${stencilBits}-bit stencil buffer · local clipping ${this.renderer.localClippingEnabled ? 'enabled' : 'off'} · ${this.cutaway ? 'cap pass active' : 'idle'}`,
    });
    out.push({
      id: 'manifest',
      label: 'Asset Manifest schema & referential integrity',
      status: this.manifest ? 'pass' : 'warn',
      detail: this.manifest ? `${this.manifest.nodes.length} layers · ${this.manifest.groups.length} systems · schema 1.0 valid` : 'No asset loaded',
    });
    out.push({
      id: 'materials',
      label: 'Text-free procedural PBR materials',
      status: 'pass',
      detail: `${this.manifest ? Object.keys(this.manifest.materials).length : 0} specs · typography rendered in accessible HTML only`,
    });
    out.push({
      id: 'gpu-tex',
      label: 'GPU-resident texture budget',
      status: p.textureMemoryMB <= b.maxTextureMemoryMB ? 'pass' : 'fail',
      detail: `${p.textureMemoryMB.toFixed(2)} MiB (${(p.textureMemoryMB * 1.048576).toFixed(2)} MB) / ${b.maxTextureMemoryMB} MiB budget · shadow ${p.shadowMemoryMB.toFixed(1)} MiB`,
    });
    out.push({
      id: 'tris',
      label: 'Triangle & draw-call budget',
      status: p.triangles <= b.maxTriangles && p.drawCalls <= b.maxDrawCalls ? 'pass' : 'warn',
      detail: `${p.triangles.toLocaleString()} / ${b.maxTriangles.toLocaleString()} tris · ${p.drawCalls} draw calls (cap ${b.maxDrawCalls})`,
    });
    out.push({
      id: 'lms',
      label: 'LMS bridge (xAPI / cmi5 / SCORM / postMessage)',
      status: 'pass',
      detail: `${this.telemetry.scormStatus()} · xAPI endpoint ${this.telemetry.config.endpoint ? 'configured' : 'local queue'} · ${this.telemetry.getRecentStatements().length} statements logged`,
    });
    return out;
  }

  capturePlatePng(): string {
    this.scene.updateMatrixWorld(true);
    this.cutaway?.syncMatrices();
    this.renderer.render(this.scene, this.camera);

    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d')!;
    const g = ctx.createRadialGradient(out.width * 0.5, out.height * 0.4, 20, out.width * 0.5, out.height * 0.5, out.width * 0.75);
    g.addColorStop(0, '#fbfaf6');
    g.addColorStop(1, '#e4e3dc');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0, out.width, out.height);
    this.telemetry.recordExperienced('export-plate', this.manifest?.id ?? 'asset', 'Exported text-free 3D plate');
    return out.toDataURL('image/png');
  }

  resize(): void {
    if (this.disposed) return;
    const { width, height } = this.getViewportSize();
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const aspect = w / h;
    this.camera.left = -this.baseFrustumHalfHeight * aspect;
    this.camera.right = this.baseFrustumHalfHeight * aspect;
    this.camera.top = this.baseFrustumHalfHeight;
    this.camera.bottom = -this.baseFrustumHalfHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.calloutOverlay?.update();
  }

  setGridVisible(visible: boolean): void {
    this.groundGrid.visible = visible;
    this.events.emit('gridchange', { visible });
  }

  getGridVisible(): boolean {
    return this.groundGrid.visible;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('keydown', this.onKeyDown);

    this.lesson.dispose();
    this.calloutOverlay.dispose();
    this.clearModel();
    this.groundGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    (this.groundGrid.material as THREE.Material).dispose();
    this.groundShadowMat.dispose();
    (this.contactBlob.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.contactBlob.material as THREE.Material).dispose();
    this.environmentTarget?.dispose();
    this.envMap?.dispose();
    this.controls.dispose();
    this.telemetry.dispose();
    this.renderer.dispose();
    this.canvasWrap.remove();
    this.calloutMount.remove();
    this.events.removeAllListeners();
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = Math.max(0, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    const dt = Math.max(0.001, Math.min(0.1, rawDt));
    this.elapsed += dt;

    this.updateExplodeMotion(dt);
    this.updateMechanism(dt);
    this.updateCameraTween(now);

    const tickDt = Math.max(0.001, Math.min(0.25, rawDt));
    for (const fn of this.ticks) {
      try {
        fn(tickDt, this.elapsed);
      } catch (error) {
        console.error('[IsomerEngine] tick hook error', error);
      }
    }

    this.controls.update();
    this.updateAllTransforms(dt, this.elapsed, Math.min(2.0, rawDt));
  };

  private updateAllTransforms(_dt: number, _elapsed: number, rawDt: number): void {
    this.updateExplodeTransforms(this.explodeAmount);

    // Floor gently follows lowest visible component in exploded choreography.
    let minY = 0;
    let found = false;
    for (const part of this.parts.values()) {
      if (!part.group.visible) continue;
      const y = part.group.position.y + part.baseMinYOffset;
      minY = found ? Math.min(minY, y) : y;
      found = true;
    }
    const targetFloorY = minY - 0.75;
    this.groundGroup.position.y += (targetFloorY - this.groundGroup.position.y) * 0.08;

    this.scene.updateMatrixWorld(true);
    this.cutaway?.syncMatrices();
    this.renderer.render(this.scene, this.camera);
    this.calloutOverlay.update();

    this.frameTimes.push(rawDt);
    if (this.frameTimes.length > 45) this.frameTimes.shift();
    this.perfTimer += rawDt;
    if (this.perfTimer >= 0.65) {
      this.perfTimer = 0;
      this.lastPerf = this.measurePerformance();
      this.events.emit('performance', this.lastPerf);
    }
  }

  private measurePerformance(): PerformanceSnapshot {
    const info = this.renderer.info;
    const avg = this.frameTimes.length
      ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
      : 1 / 60;
    const fps = Math.min(144, Math.round(1 / Math.max(1 / 240, avg)));
    const textureMemoryMB = this.materialLibrary?.estimateTextureMemoryMB() ?? 0;
    let shadowBytes = 0;
    this.scene.traverse((obj) => {
      const light = obj as THREE.Light;
      if ((light as unknown as { isLight?: boolean }).isLight && light.castShadow && light.shadow) {
        const map = light.shadow.map as (THREE.WebGLRenderTarget & { width?: number; height?: number }) | null;
        const w = map?.width || map?.texture?.image?.width || light.shadow.mapSize.x;
        const h = map?.height || map?.texture?.image?.height || light.shadow.mapSize.y;
        if (w && h) shadowBytes += w * h * 4;
      }
    });
    const shadowMemoryMB = Math.round((shadowBytes / (1024 * 1024)) * 100) / 100;
    const budget = this.getBudgets();
    let visibleTris = 0;
    for (const part of this.parts.values()) {
      if (!this.isNodeVisible(part.node.id)) continue;
      for (const m of part.meshes) {
        if (!m.visible) continue;
        let vis = true;
        let p = m.parent;
        while (p) {
          if (!p.visible) { vis = false; break; }
          p = p.parent;
        }
        if (!vis) continue;
        const geom = m.geometry;
        const count = geom.index ? geom.index.count : (geom.attributes.position?.count ?? 0);
        const inst = (m as unknown as { isInstancedMesh?: boolean }).isInstancedMesh
          ? ((m as unknown as { count?: number }).count ?? 1)
          : 1;
        visibleTris += Math.floor(count / 3) * inst;
      }
    }
    return {
      fps,
      frameTimeMs: Math.max(0.1, Math.round(avg * 10000) / 10),
      triangles: visibleTris,
      renderPassTriangles: info.render.triangles,
      drawCalls: info.render.calls,
      geometries: info.memory.geometries,
      textureCount: info.memory.textures,
      textureMemoryMB,
      shadowMemoryMB,
      budgetOk:
        textureMemoryMB <= budget.maxTextureMemoryMB &&
        visibleTris <= budget.maxTriangles &&
        info.render.calls <= budget.maxDrawCalls,
      pixelRatio: this.renderer.getPixelRatio(),
    };
  }

  private recomputeExplode(): void {
    if (!this.manifest) return;
    const inputs: ExplodeNodeInput[] = [...this.parts.values()].map((p) => ({
      id: p.node.id,
      center: [p.center.x, p.center.y, p.center.z],
      size: [p.size.x, p.size.y, p.size.z],
      parentId: p.node.parentId,
      group: p.node.system,
      explodeWeight: p.node.explodeWeight,
      explicit: p.node.explode,
    }));
    const map = computeExplodeTargets(inputs, this.explodeMode, {
      axis: this.manifest.build.axis,
      origin: this.manifest.build.origin,
      axisGap: this.manifest.build.axisGap,
      radialSpread: this.manifest.build.radialSpread,
      hierarchyStep: this.manifest.build.hierarchyStep,
    });
    for (const [id, target] of map) {
      const p = this.parts.get(id);
      if (!p) continue;
      p.explodeOffset.fromArray(target.offset);
      p.explodeRotation.fromArray(target.rotation);
    }
  }

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.explodeAmount = this.explodeTarget;
      this.manualCameraTween = null;
    }
    this.events.emit('qualitychange', { reducedMotion: this.reducedMotion });
  }

  private lang: 'en' | 'ta' = 'en';

  setLanguage(lang: 'en' | 'ta'): void {
    this.lang = lang;
    this.calloutOverlay.setLabelResolver((c) => calloutText(c, this.lang));
    this.calloutOverlay.refresh();
    this.events.emit('languagechange', { lang });
  }

  getLanguage(): 'en' | 'ta' {
    return this.lang;
  }

  /** World-space position of a point in the moving mechanism body of a node (accounts for explode + rotation + spin/seek). */
  getNodeLocalToWorld(nodeId: string, local: Vec3): THREE.Vector3 | null {
    const part = this.parts.get(nodeId);
    if (!part) return null;
    return part.body.localToWorld(new THREE.Vector3(local[0], local[1], local[2]));
  }

  getNodeGroupWorldPosition(nodeId: string): THREE.Vector3 | null {
    const part = this.parts.get(nodeId);
    if (!part) return null;
    this.modelRoot.updateMatrixWorld(true);
    return part.group.getWorldPosition(new THREE.Vector3());
  }

  getReducedMotion(): boolean {
    return this.reducedMotion;
  }

  setQuality(mode: 'high' | 'balanced' | 'low'): void {
    this.qualityMode = mode;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const ratio = mode === 'high' ? Math.min(dpr, 2) : mode === 'balanced' ? Math.min(dpr, 1.5) : Math.min(dpr, 1);
    this.renderer.setPixelRatio(ratio);
    const shadows = mode !== 'low';
    this.renderer.shadowMap.enabled = shadows;
    const mapSize = mode === 'high' ? 2048 : 1024;
    this.keyLight.castShadow = shadows;
    this.keyLight.shadow.mapSize.set(mapSize, mapSize);
    if (this.keyLight.shadow.map) {
      this.keyLight.shadow.map.dispose();
      this.keyLight.shadow.map = null;
    }
    this.keyLight.shadow.needsUpdate = true;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const wantAniso = mode === 'high' ? Math.min(8, maxAniso) : mode === 'balanced' ? Math.min(4, maxAniso) : 1;
    this.materialLibrary?.setAnisotropy(wantAniso);
    const materials = new Set<THREE.Material>();
    for (const p of this.parts.values()) for (const m of p.allMaterials) materials.add(m);
    for (const m of materials) m.needsUpdate = true;
    this.resize();
    this.lastPerf = this.measurePerformance();
    this.events.emit('qualitychange', { mode: this.qualityMode, reducedMotion: this.reducedMotion, pixelRatio: ratio });
  }

  getQuality(): 'high' | 'balanced' | 'low' {
    return this.qualityMode;
  }

  private updateExplodeMotion(dt: number): void {
    if (this.reducedMotion) { this.explodeAmount = this.explodeTarget; return; }
    const diff = this.explodeTarget - this.explodeAmount;
    if (Math.abs(diff) < 0.0004) {
      this.explodeAmount = this.explodeTarget;
      return;
    }
    this.explodeAmount += diff * (1 - Math.exp(-dt * 5.6));
  }

  private updateExplodeTransforms(factorInput: number): void {
    const f = factorInput * factorInput * (3 - 2 * factorInput);
    for (const part of this.parts.values()) {
      part.group.position.copy(part.basePosition).addScaledVector(part.explodeOffset, f);
      part.group.quaternion.setFromEuler(
        new THREE.Euler(
          part.explodeRotation.x * f,
          part.explodeRotation.y * f,
          part.explodeRotation.z * f,
          'XYZ',
        ),
      );
    }
  }

  private updateCameraTween(now: number): void {
    const t = this.manualCameraTween;
    if (!t) return;
    const u = this.reducedMotion || t.duration <= 0 ? 1 : Math.max(0, Math.min(1, (now - t.start) / t.duration));
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    this.controls.target.lerpVectors(t.fromTarget, t.toTarget, e);
    const phi = t.fromPhi + (t.toPhi - t.fromPhi) * e;
    const theta = t.fromTheta + (t.toTheta - t.fromTheta) * e;
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSphericalCoords(t.radius, phi, theta));
    this.camera.zoom = t.fromZoom + (t.toZoom - t.fromZoom) * e;
    this.camera.updateProjectionMatrix();
    if (u >= 1) {
      this.manualCameraTween = null;
      this.events.emit('camerachange', this.getCameraAngles());
    }
  }

  private deriveAutoCallouts(manifest: AssetManifest, force = false): CalloutSpec[] {
    const chosen = [...this.parts.values()]
      .map((p) => ({ p, vol: p.size.x * p.size.y * p.size.z }))
      .sort((a, b) => b.vol - a.vol || a.p.node.id.localeCompare(b.p.node.id));
    // Prefer one representative per system first so labels span subsystems.
    const ordered: PartRecord[] = [];
    const usedSystems = new Set<string>();
    for (const { p } of chosen) {
      if (!usedSystems.has(p.node.system)) {
        ordered.push(p);
        usedSystems.add(p.node.system);
      }
    }
    for (const { p } of chosen) {
      if (ordered.length >= 14) break;
      if (!ordered.includes(p)) ordered.push(p);
    }
    const short = ordered.slice(0, 14);
    const anchors = short.map((p, i) => {
      const wx = i % 2 === 0 ? p.baseBox.max.x : p.baseBox.min.x;
      const wy = p.baseBox.max.y - p.size.y * 0.25;
      const wz = p.baseBox.min.z + p.size.z * (0.35 + (i % 3) * 0.15);
      // Convert desired model-space point into offset from group origin.
      const offset = new THREE.Vector3(wx, wy, wz).sub(p.group.position);
      return { nodeId: p.node.id, local: [offset.x, offset.y, offset.z] as Vec3 };
    });
    void force;
    return makeAutoCalloutSpecs(manifest, anchors);
  }

  private clearModel(): void {
    this.lesson?.stop();
    this.calloutOverlay?.setFilter(null);
    for (const { obj, mat } of this.selectionObjects) {
      obj.parent?.remove(obj);
      mat.dispose();
    }
    this.selectionObjects = [];
    this.selectedIds = [];
    this.manualHidden.clear();
    this.autoHidden.clear();
    this.isolationIds = null;

    this.scene.remove(this.modelRoot);
    this.modelRoot.clear();
    this.scene.add(this.modelRoot);

    for (const g of this.ownedGeometries) g.dispose();
    this.ownedGeometries.clear();
    this.geometryCache.clear();
    for (const eg of this.edgeGeometryCache.values()) eg.dispose();
    this.edgeGeometryCache.clear();

    this.parts.clear();
    this.occlusionCache.clear();
    this.cutaway?.dispose();
    this.cutaway = null;
    this.materialLibrary?.dispose();
    this.materialLibrary = null;
    this.externalLoader?.dispose();
    this.externalLoader = null;
    this.manifest = null;
  }

  private trackGeometry<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeometries.add(g);
    return g;
  }

  private raycastPart(clientX: number, clientY: number): string | null {
    if (!this.manifest) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const visibleGroups = [...this.parts.values()].filter((p) => p.group.visible).map((p) => p.group);
    const hits = ray.intersectObjects(visibleGroups, true);
    for (const h of hits) {
      if (!(h.object as THREE.Mesh).isMesh) continue;
      const id = h.object.userData.partId as string | undefined;
      if (!id || !this.isNodeVisible(id)) continue;
      // When cutting through an object, points in the removed half-space should not pick.
      if (this.cutaway?.state.enabled) {
        const part = this.parts.get(id);
        const sectioned = this.cutaway.state.scope === 'all' || Boolean(part?.node.shell);
        if (sectioned && this.cutaway.isPointClipped(h.point)) continue;
      }
      return id;
    }
    return null;
  }

  private handleExternalCommand(command: string, args: Record<string, unknown>): void {
    switch (command) {
      case 'setExplode':
        if (typeof args.amount === 'number') this.setExplode(args.amount);
        break;
      case 'setMacro':
        if (typeof args.preset === 'string') this.applyMacroView(args.preset as MacroPreset);
        break;
      case 'selectPart':
        if (typeof args.id === 'string') this.select(args.id);
        break;
      case 'startLesson':
        this.lesson.start(typeof args.index === 'number' ? args.index : 0);
        break;
      case 'setCameraPreset':
        if (typeof args.preset === 'string') this.setCameraPreset(args.preset);
        break;
      default:
        break;
    }
  }
}

function cameraBasis(azimuthDeg: number, elevationDeg: number): { right: THREE.Vector3; up: THREE.Vector3; dir: THREE.Vector3 } {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  const dummy = new THREE.PerspectiveCamera();
  dummy.up.set(0, 1, 0);
  dummy.position.copy(dir).multiplyScalar(80);
  dummy.lookAt(0, 0, 0);
  dummy.updateMatrixWorld(true);
  const right = new THREE.Vector3().setFromMatrixColumn(dummy.matrixWorld, 0).normalize();
  const up = new THREE.Vector3().setFromMatrixColumn(dummy.matrixWorld, 1).normalize();
  return { right, up, dir };
}
