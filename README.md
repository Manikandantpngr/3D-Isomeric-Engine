# Isomer 3D LMS Engine

Framework-free, manifest-driven **orthographic 3D cutaway, exploded-view and interactive lesson engine** built with TypeScript, Three.js (`OrthographicCamera`, `OrbitControls`) and Vite.

It renders technical objects as true-isometric 3D models with stencil-capped cutaways, hierarchical / axial / radial explode views, raycast-occlusion-aware HTML callout pins, a spindle simulation HUD with live LBA / C·H·S addressing, self-paced autopilot lessons and quizzes in **English and Tamil (தமிழ்)**.

---

## Quick start

```bash
npm install

# Development server (binds to 0.0.0.0:5173)
npm run dev

# Unit tests (Vitest, 26 tests in tests/*.test.ts)
npm test

# Type check + production build (outputs index.html and element-demo.html to dist/)
npm run build

# Vitest + typecheck + production build
npm run qa

# Production preview (0.0.0.0:4173)
npm run preview

# Playwright end-to-end suite (24 browser tests, uses the `playwright` package directly)
npm run test:e2e
```

`npm run test:e2e` reuses a dev server already listening at `http://localhost:5173`, or starts Vite on `5173` itself and shuts it down on completion. It launches Chromium via Playwright with SwiftShader WebGL flags so it also runs on GPU-less machines; if Playwright browsers are not yet installed on a fresh machine, run `npx playwright install chromium` first.

`dist/` contains both entry points (`dist/index.html` and `dist/element-demo.html`) plus the Draco decoders (`dist/draco/gltf/`) and KTX2/Basis transcoders (`dist/basis/`).

---

## What ships in the box

### 1. Flagship 3.5-inch HDD (`src/assets/hddManifest.ts`, `src/assets/hddBuilders.ts`)
- **19 nodes** across **5 systems** (Enclosure & clean air, Magnetic platters, Spindle & voice-coil drive, Actuator assembly / read-write actuator, Electronics — see Structure tree in the left sidebar).
- **244,392 triangles** total on all 19 part meshes (`measurePerformance().triangles = 244,392` in assembled and exploded views), below the `budget.maxTriangles` cap of **300,000**. Default cutaway shows **231,192** mesh triangles because `top-cover` is hidden by the cutaway macro.
- **15 authored callout specs** (9 marked `key`), all with valid `targetId`s and English + Tamil labels.
- **8 authored lesson steps**, each with `i18n.ta` (title, kicker, narration, fact), plus a **6-question checkpoint quiz** with English/Tamil options and explanations (`src/ui/curriculum.ts`).
- Rich `metadata`, `simulation` (7,200 RPM nominal spindle, seek oscillation, head park), `section` defaults (cutaway camera azimuth `-45°` / `315°` badge, elevation `35.264°`), and `budget` limits (`maxTriangles: 300000`, `maxDrawCalls: 420`, `maxTextureMemoryMB: 64`).
- Procedural PBR materials on a dark-studio PMREM environment, `MeshBatch` geometry merging (`src/assets/geometryUtils.ts`), and text-free 3D meshes (all typography lives in accessible HTML, which the built-in QA diagnostic checks).

### 2. Planetary gearbox auto-curation sample (`src/assets/gearboxSample.ts`)
- **11 nodes**, **4 systems**, ~19.3k mesh triangles — the source manifest intentionally exports **`callouts: []` and `lesson: []`** (asserted by unit tests).
- When loaded at runtime (`engine.loadManifest(...)` or the **Planetary gearbox (auto-curate)** button in Manifest Studio), the engine clones the manifest and derives everything from JSON + assembled geometry:
  - **11 callout pins** (`deriveAutoCallouts` — chosen from part bounding-box volumes, preferring coverage of functional systems), each targeting a valid node;
  - **6 lesson steps** (`generateAutoLesson` — system overview + 4 subsystem steps + integration recap = `lessonSteps.length === 6`, with Tamil `i18n.ta` on steps);
  - **6-question checkpoint quiz** derived by `getQuizBank` (`answerIndices` `[0, 3, 2, 1, 0, 3]`).
- Because `loadManifest` works on `structuredClone(input)` and stores `lessonSteps` on the engine, the source `gearboxManifest.lesson` and `gearboxManifest.callouts` arrays remain `[]`.
- Non-HDD lesson intros use dedicated generic copy (`lessonHeroBodyAuto` in `src/ui/i18n.ts`) instead of HDD-specific text.

---

## Views, layout & measured results

- **Macro presets:** `assembled`, `cutaway`, `exploded`, `radial` (`applyMacroView` / stage macro bar / keys `1–4`).
- **True isometric constants:** azimuth `45°`, elevation `atan(1/√2) = 35.26438968°` (`TRUE_ISOMETRIC_AZIMUTH_DEG`, `TRUE_ISOMETRIC_ELEVATION_DEG`). Perspective camera is never used for orthographic presets; camera controls use `OrbitControls`. Camera preset chips (`[data-cam-preset]`) offer `isometric` (Iso), `top` (Top), `front` (Front) and `right` (Right).
- **Explode modes:** `'hierarchical'`, `'axial'`, `'radial'` via `computeExplodeTargets` (`src/core/explode.ts`). All HDD hierarchical `explodeOffset` vectors have `explodeRotation` `[0,0,0]`, and `part.group.position` at factor `0` is always `part.basePosition`.
- **Cutaway (`src/core/CutawayManager.ts`):** WebGL2 stencil-capped section planes (8-bit stencil check in QA panel; solid `#e67850` cut caps on enclosure/base), axes `x`, `y`, `z` and oblique `45°` (`diagonal`), position slider, flip (`flipped`), scope toggle (`'all'` full vs `'shell'` casing-only) and power toggle.
- **Callouts (`src/core/CalloutOverlay.ts`, `src/core/calloutLayout.ts`):**
  - `key` / `all` / `off` modes; `key` shows specs with `key !== false && (priority ?? 1) <= 6` or `key === true` (priority-ordered on lanes).
  - Left/right lanes with relaxation (`minGap: 8`), pill height `28px`, stage margins `16px`, and reserved HUD/dock safe insets `{ top: 118, bottom: 290 }` (set in `src/main.ts` via `setSafeInsets`).
  - Lane slice-drop keeps at most **11** pills per lane (`(32 + 8) * count <= 472` usable height).
  - Only unoccluded, non-sectioned, in-frustum anchors on visible nodes get pins (`isCalloutOccluded` raycasting against fresh mesh matrices with a 120 ms cache, `isCalloutAnchorSectioned`, `isNodeVisible`). In assembled view internal parts sit inside the closed top cover, so real raycasting naturally leaves only `c-cover` (`Stamped top cover`) unoccluded.

Live-verified at `1440×940` on a fresh page (explicit `updateAllTransforms` + `setExplode(target,{immediate:true})` + `scene.updateMatrixWorld(true)` + `occlusionCache.clear()`, and re-checked after screenshot):

| Macro preset | Labels mode | Pills shown | Left / Right | Pill overlaps | Occluded key targets |
|---|---|---:|---|---:|---|
| `cutaway` | `key` | 8 | 3 L / 5 R | 0 | `c-pivot`, `c-ramp`, `c-flex` (`c-cover` hidden with cover) |
| `cutaway` | `all` | 10 | 3 L / 7 R | 0 | `c-pivot`, `c-ramp`, `c-flex` |
| `exploded` | `key` | 9 | 4 L / 5 R | 0 | none |
| `exploded` | `all` | 15 | 6 L / 9 R | 0 | none |
| `radial` | `key` | 7 | 3 L / 4 R | 0 | `c-base`, `c-spindle`, `c-pivot` |
| `assembled` (after exploded) | `key` | 1 (`c-cover`) | 1 L / 0 R | 0 | all internal callouts behind the closed cover |

Other live-measured facts:
- Switching from exploded (100%) back to `assembled` yields `maxGroupDeltaFromBase = 0` (every part group returns exactly to `basePosition`).
- `renderer.info.render.calls` measured `102` in exploded view, `248` in cutaway view and `83` in assembled view (budget cap `420`); GPU texture memory measured `~3.08 MiB` (budget cap `64`).
- Five toggles between cutaway and exploded reached a flat geometry-memory plateau (`renderer.info.memory.geometries` = `[87, 87, 87, 87, 87, 87]` once warmed up; `82` in cutaway before first non-cutaway warm-up).
- LBA HUD card (`.sim-hud-card`) shows live comma-formatted `LBA`, `C`, `H`, `S` values with `overflow` clear (`scrollWidth === clientWidth`, `text-overflow: clip`) and does not overlap callout pills or the bottom control dock.
- Left-dock hint `"Drag to orbit · Scroll to zoom · Shift-click to multi-select"` is fully visible (`scrollWidth === clientWidth = 247`, bottom at `932px` in the `940px` viewport).

---

## QA diagnostics & performance budgets

The **Engine QA** tab in the right sidebar and `IsomerEngine.runDiagnostics()` run live checks on:
- `OrthographicCamera` (`zero perspective foreshortening`);
- True isometric constants (`45°` / `atan(1/√2)`);
- WebGL2 stencil-capped section buffer (`stencilBits >= 8`, local clipping enabled);
- Asset Manifest schema & node/system referential integrity (`validateManifest` in `src/core/schema.ts`);
- Text-free procedural PBR materials;
- GPU texture budget (`textureMemoryMB <= budget.maxTextureMemoryMB`);
- Triangle & draw-call budget (`measurePerformance()` counts triangles of meshes visible in the scene graph, including instancing `count`);
- LMS bridge status (SCORM status, whether an xAPI endpoint is configured or statements stay in the local queue, and number of statements logged).

`measurePerformance()` also returns `budgetOk` (`textureMemoryMB <= budget.maxTextureMemoryMB && triangles <= budget.maxTriangles && drawCalls <= budget.maxDrawCalls`).

---

## Manifest JSON, import, export & glTF optimization

### Asset Manifest schema
- Schema file: `src/assets/manifest.schema.json`; runtime validator: `validateManifest` (`src/core/schema.ts`) checks node count/fields, `builder` references, callout `targetId` referential integrity, lesson structure, section ranges and budgets.
- `IsomerEngine.loadManifest` runs `validateManifest` **before** clearing the current model, clones input via `structuredClone`, verifies every `node.builder` is registered in `BuilderRegistry`, and auto-derives `callouts` (`deriveAutoCallouts`) or `lessonSteps` (`generateAutoLesson`) whenever `manifest.callouts` or `manifest.lesson` is empty.
- Invalid imports **keep the current model loaded** and surface friendly validation errors in Manifest Studio and a toast (never a crash).

### Importing files
Via **Import** (`#btn-top-import`), Manifest Studio drag-and-drop dropzone (`#manifest-dropzone`), or the file picker (`#manifest-file-input`):
- `.json` — an Asset Manifest JSON file;
- `.glb` / `.gltf` — loaded with `GLTFLoader` (`src/core/importAsset.ts`), with Draco decoder path `./draco/gltf/` (`DRACOLoader`); external `external/gltf` nodes in a manifest also use `ExternalModelLoader` (`src/core/ExternalModels.ts`) with Draco and KTX2/Basis (`KTX2Loader` at `./basis/`) support;
- `.obj` — loaded with `OBJLoader`.

Imported 3D meshes are converted into an `AssetManifest` whose parts get pure JSON positions, bounds and material keys, so labels, explode, cutaway, lessons and quizzes work on imported assets just like built-in ones.

### Exports (Manifest Studio overview tab + stage toolbar)
- **Manifest JSON** download (`${id}-manifest.json`) and **Copy JSON** button on the JSON tab;
- **PNG / SVG plate** download (`isomer-plate-*.png` or `.svg`; text-free 3D plate PNG via `#btn-export-plate` / `capturePlatePng()`);
- **Assembled `.glb`** export (`${id}-assembled.glb`) via Three.js `GLTFExporter`.

### Offline glTF optimizer CLI (`npm run optimize:asset` / `tools/optimize-asset.mjs`)
Uses `@gltf-transform/core` + `functions` + `meshoptimizer` + `draco3dgltf`, then **round-trip verifies** the compressed output by decoding it back with `NodeIO` before printing success:

```bash
npm run optimize:asset -- input.glb [output.glb] [--mode=draco|meshopt|none] [--no-quantize] [--simplify=0.5]
```
- Default mode is `draco`; `--simplify` is **off by default**.
- **Honest limitation:** `toktx` and `sharp` are not installed here, so the tool does **not** fake or silently skip KTX2/Basis texture compression — it prints exact external commands for you to run.

---

## `<isomer-viewer>` custom element

Source: `src/elements/isomer-viewer.ts`. Live demo: `element-demo.html` (also built to `dist/element-demo.html`, served in dev at `http://localhost:5173/element-demo.html`).

It is framework-free and renders into **light DOM** (`el.querySelector('canvas')` and `el.querySelectorAll('.isomer-callout')` work). The element carries its own scoped-style class selectors (`CE_STYLES` injected as a `<style>` child of the element) and cleans them up along with the engine on disconnect.

### Basic usage in a Vite/ESM page

```html
<isomer-viewer id="viewer" lang="en" src="/manifests/my-part.json" style="height: 560px;"></isomer-viewer>
<script type="module">
  import '/src/elements/isomer-viewer.ts'; // side-effect registers <isomer-viewer>
</script>
```

Or assign manifest data directly in JavaScript:

```js
import { hddManifest } from './src/assets/hddManifest.ts';
import './src/elements/isomer-viewer.ts';

const viewer = document.querySelector('isomer-viewer');
viewer.manifest = hddManifest; // AssetManifest object, JSON string starting with '{', or URL string
viewer.setMacro('exploded');   // 'assembled' | 'cutaway' | 'exploded' | 'radial'
viewer.setLanguage('ta');      // 'en' | 'ta' (also updates the `lang` attribute)
```

### API & events
- **Properties / attributes:**
  - `.manifest` property — object, JSON string, or URL string;
  - `src` attribute — manifest URL fetched with `fetch` (`observedAttributes: ['src', 'lang']`); `AbortController` cancels in-flight fetches if disconnected;
  - `lang` attribute — `'en'` or `'ta'`;
  - `.engine` getter — underlying `IsomerEngine`, `FallbackEngine` (in 2D mode) or `null` while disposed.
- **Methods:** `setMacro(macro)`, `setLanguage(lang)`. Calls made before boot are remembered (`pendingMacro`, `langValue`) and applied once the engine is ready.
- **Events (`CustomEvent`):**
  - `isomer-ready` (`detail.manifest`) — fired after a manifest finishes loading;
  - `isomer-error` (`detail.message`) — fired on fetch failure, HTTP error, invalid manifest or load failure;
  - `isomer-selection` (`detail` selection payload) — forwarded from engine `selectionchange`;
  - `isomer-lesson` (`detail` lesson state) — forwarded from engine `lessonchange`.
- **Lifecycle safety:**
  - `disconnectedCallback` aborts in-flight fetches, disconnects `ResizeObserver`, unsubscribes engine event listeners, calls `engine.dispose()` (which disposes WebGL resources and `TelemetryBridge`), clears its mount DOM and resets `booted` / `loading` flags (`el.engine` becomes `null`).
  - Re-appending the same element (`host.appendChild(viewer)` after `viewer.remove()`) creates a fresh engine cleanly and fires `isomer-ready` again. This exact detach/re-attach flow is tested in E2E.
  - With `?forceNoWebGL=1` in the page URL (or if `new IsomerEngine(...)` throws because WebGL is unavailable), `<isomer-viewer>` boots `FallbackEngine` instead.

---

## 2D schematic fallback when WebGL is unavailable (`?forceNoWebGL=1`)

`FallbackEngine` (`src/ui/fallbackEngine.ts`) is a **labeled 2D isometric SVG schematic** (`svg.fallback-svg`, plus HTML `.isomer-callout` pins), **not** a dead error screen.

It uses the **same `LessonDirector` and `TelemetryBridge` classes** as the 3D engine and supports:
- the 4 macro presets (`assembled`, `cutaway`, `exploded`, `radial`), explode amounts and radial/axial/hierarchical offset computation;
- cutaway state toggles (`section` enabled/axis/position/flip/scope) and 2D redraw;
- labels (`key` / `all` / `off`) and clicking pins to select parts;
- tree selection, visibility toggles, isolation, EN/Tamil switching, `regenerateCallouts` / `regenerateLesson`;
- full lessons and quizzes with local telemetry.

It activates when `?forceNoWebGL=1` is in the URL on either `index.html` or `element-demo.html`, or automatically as a `try/catch` fallback if WebGL context creation in `IsomerEngine` fails. The badge/HUD indicates `2D VECTOR SCHEMATIC` and `document.body.dataset.engineMode` is `'2d'` (versus `'webgl'`).

---

## Bilingual English & Tamil (தமிழ்)

Switch with the top-bar `EN` / `தமிழ்` buttons (`[data-lang]`).

- UI strings: `src/ui/i18n.ts` (`applyStaticI18n`, `tx`).
- HDD curated Tamil glossary: `src/ui/hddGlossaryTa.ts` provides `localizeSpecLabel`, `localizeSpecValue`, `localizeFact`, `descriptionFor`, `objectivesFor`, `localizeCategory` used by Inspector, lessons and curriculum; HDD node names/taglines/summaries and lesson steps carry `i18n.ta` (`src/core/helpers.ts` `nodeText`, `lessonText`).
- Callout pins get Tamil labels (`taLabel`) via `setLabelResolver` and `calloutText`.
- Auto-curated lessons (`generateAutoLesson`) generate Tamil `i18n.ta` for titles, kickers, narration and facts from node/group Tamil names, summaries and facts.
- Fonts include `@fontsource/noto-sans-tamil` alongside Manrope, Newsreader and JetBrains Mono.

Audited in a bundled runtime script across all HDD and auto-curated gearbox lesson/node/spec/fact/objective/category strings and both quiz banks (`'ta'` and `'en'`): **`latinHits count: 0`** (only standard technical abbreviations/units from an explicit allowlist such as `RPM`, `BLDC`, `LBA`, `F = B · I · L` are exempted). `Sintered NdFeB` renders in Tamil as `நெயோடைமியம் போரான் காந்தம்` (without a Latin `(NdFeB)` suffix). Quiz `answerIndices` are language-independent: HDD `[2, 3, 0, 1, 2, 3]`, gearbox `[0, 3, 2, 1, 0, 3]`.

---

## LMS integration & telemetry — what is local, and what needs a host LMS

**Read this section carefully.** By default this app runs **standalone and keeps learning records locally in memory only** — it does not pretend to talk to an LMS server.

### 1. Default standalone mode (no query parameters, not in an LMS iframe)
- `TelemetryBridge` (`src/core/TelemetryBridge.ts`) keeps two **in-memory ring buffers**:
  - `getRecentStatements()` — last **40** xAPI 1.0.3-shaped statements (`experienced`, `interacted`, `progressed`, `scored`, `completed` verbs, ADL verb IRIs, `context.registration`, `cmi5` category contextActivity and session ID extension);
  - `getRecentEnvelopes()` — last **20** bridge envelopes (`instanceId`, `sessionId`, timestamps, event payloads).
- Nothing is written to `localStorage`, `sessionStorage` or `IndexedDB` (none are used in `src/`), so **these local logs reset on page reload**.
- **No external xAPI / LRS network delivery happens by default:** `postXapi()` is only called when `telemetry.config.endpoint` is non-empty (it is `undefined` in standalone runs). Verified in E2E: **0 requests outside `http://localhost:5173`** on all pages.
- No SCORM API is present by default: `scormStatus()` returns `'Standalone (no SCORM API)'`, and all `scormSetValue` / `scormCommit` calls no-op cleanly.
- LTI status is reported honestly by `LtiBridge.getStatus()`:
  - `mode: 'standalone'`, `badge: 'Standalone — local learning log'`;
  - `lti.postToParent(...)` returns `false` in standalone (`window.parent === window`).

### 2. Quiz scoring & SCORM pass threshold (pass >= 60)
- `LessonPlayer` quiz uses a 6-question bank from `getQuizBank(manifest, lessonSteps, lang)`. Each question has one `answerIndex`; the learner picks an option (`[data-quiz-opt]`), sees instant feedback/explanation, and advances with `#btn-quiz-next`.
- On finishing question 6:
  - It records an xAPI `scored` statement with `context` `event-kind: 'checkpoint-quiz'`, `result.completion: true`, `result.success: pct >= 60` and `score: { raw, min: 0, max: 100, scaled }`.
  - It calls `telemetry.recordCompleted(seconds, pct)` (`recordCompleted` rounds duration to `PTnS` and sets `completion: true`).
  - Result card (`#quiz-result-card` / `#quiz-final-score`) displays the score and states that it was logged to local telemetry. Retaking (`#btn-quiz-retry`) resets score and questions.
- **SCORM bridge (only active when a host SCORM API exists on `window`, `window.parent` or `window.opener`):**
  - Detects `API_1484_11` (SCORM 2004) or `API` (SCORM 1.2), calls `Initialize`/`LMSInitialize` once per API object, and commits.
  - `scormTouch()` runs on lesson start and macro changes.
  - On `recordCompleted(durationSec, score)` with a numeric score: pass threshold is **`score >= 60`** (`scormSetCompletion(score, score >= 60)`):
    - **SCORM 2004:** sets `cmi.completion_status = 'completed'`, `cmi.success_status = 'passed'` when `score >= 60` (else `'failed'`), and `cmi.score.raw = String(score)`, then `Commit`.
    - **SCORM 1.2:** sets `cmi.core.lesson_status = 'passed'` when `score >= 60` (else `'completed'`, matching SCORM 1.2's two-level status convention) and `cmi.core.score.raw = String(score)`, then `LMSCommit`.
  - When the lesson finishes by stepping through all slides (`LessonDirector.complete()`), it calls `recordCompleted(totalTime, 100)`.
  - In E2E we inject a mock `window.API_1484_11` and verify `59` produces `cmi.success_status='failed'` (`cmi.score.raw='59'`) while `60` produces `cmi.success_status='passed'` (`cmi.score.raw='60'`). Without the host API, nothing is claimed as passed on an LMS.

### 3. Configuring an external xAPI LRS endpoint (explicit opt-in only)
If a host supplies an endpoint via constructor/manifest telemetry options, URL query `?xapiEndpoint=...`, or an allowlisted `ISOMER_INIT` message, then `track()` also runs `fetch(`${endpoint}/statements`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Experience-API-Version': '1.0.3', Authorization? }, ... })` (optionally with `xapiAuth` / `authToken`).
Even when a LRS endpoint IS configured, the statements array is still kept locally and `postXapi` catches network failures gracefully (emitting a bridge message like `xAPI endpoint unreachable: ...` to SCORM listeners rather than crashing). Note this bridge implements statement posting, not a full LRS or state store.

### 4. `postMessage` security — never `postMessage('*')`
- Outbound `postMessage` calls occur in only two places in the entire `src/` tree, both guarded with an explicit non-`*` target origin:
  - `TelemetryBridge.send`: `parent.postMessage(env, targetOrigin)` only when embedded (`window.parent !== window`) **and** `targetOrigin` is an explicit non-`*` entry of `config.allowedOrigins`;
  - `LtiBridge.postToParent`: `window.parent.postMessage(message, origin)` only when embedded **and** `origin` is an allowlisted origin (`parentTargetOrigin()` returns `null` if none is allowlisted, aborting the send).
- `'*'` is **never** added to `allowedOrigins` (`computeAllowedOrigins` in `src/main.ts` rejects `o === '*'`; `TelemetryBridge` filters `allowedOrigins.filter((o) => o !== '*')`; `LtiBridge.isOriginAllowed` uses strict `Set.has(origin)`).
- Inbound `postMessage` handlers check `event.source === window.parent` (immediate parent frame only) **and** `event.origin` exact membership in `allowedOrigins` (LTI also checks `document.referrer` origin; `TelemetryBridge` checks `config.allowedOrigins`). Rejected envelopes/data are ignored and recorded locally as `security.originRejected`.
- Allowlisted origins can be passed via `?ltiOrigin=https://lms.example.org` or `?parentOrigin=https://lms.example.org` URL parameters (explicit HTTPS/http origin strings, normalized via `new URL(raw).origin`).
- Protocol support in `TelemetryBridge`: `source: 'isomer-lms-host'`, types `ISOMER_INIT` (supplies endpoint/auth/actor within origin check) and `ISOMER_COMMAND` (forwards to engine command handler such as macro/camera commands), plus handshake `ISOMER_HANDSHAKE` / `ISOMER_READY`.

### 5. LTI 1.3 scope (`src/core/lti.ts`)
`LtiBridge` provides client-side iframe helpers only:
- `lti.frameResize` auto-resize messages to an allowlisted parent origin;
- origin/source-checked host messages and `lti_message_type` URL deep-link parameter detection;
- `buildDeepLinkingResponse(items)` returns an **unsigned preview** `LtiDeepLinkingResponse` JSON payload — its own `note` field states that JWT signing must happen on the platform's trusted backend, never in client JS with secrets;
- its status badge explicitly reads `'LTI frame bridge active — grades not passbacked by this client'` when active (and `'Standalone — local learning log'` otherwise).

**It does not implement** LMS-side LTI 1.3 OIDC login, JWT/JWK verification, launch token issuance, Deep Linking form POST delivery, or AGS (Assignment and Grade Services) score/grade passback to a gradebook.

---

## Keyboard shortcuts (handled in `src/main.ts`)

| Key | Action |
|---|---|
| `1` / `2` / `3` / `4` | Macro view: `assembled` / `cutaway` / `exploded` / `radial` |
| `L` | Cycle label mode (`key` → `all` → `off` → `key`) |
| `C` | Toggle cutaway section plane |
| `E` | Toggle explode (`0` ↔ `0.8`) |
| `S` | Start/stop spindle & actuator mechanism simulation |
| `R` | Reset to isometric camera preset |
| `F` | Fit camera to selected parts (or all visible parts if none selected) |
| `Space` | Toggle lesson autoplay / play-pause |
| `/` | Focus and select structure-tree search box |
| `?` | Open keyboard shortcuts modal |
| `Esc` | Close modal/popover/drawers, or clear isolation and selection |
| Arrow keys | Orbit camera (`±8°` azimuth, `±6°` elevation) |
| `+` / `=` / `-` | Zoom in / out (`setCameraZoom`) |
| `Shift-click` (tree row) | Multi-select additional component in the tree |

Shortcuts are ignored while typing in `INPUT`, `TEXTAREA`, `SELECT` or content-editable fields (except `Esc`).

---

## Project layout

```
src/
  main.ts                       Full app shell wiring: UI panels, HUD, keyboard shortcuts, i18n, public handle
  styles/main.css               App layout, HUD card, dock, sidebars, modal & callout styles
  assets/
    hddManifest.ts              19-node HDD manifest (en/ta i18n, budgets, section, simulation, callouts, lesson)
    hddBuilders.ts              HDD procedural builders (platters, hub, VCM, housing, screws, PCB…)
    gearboxSample.ts            11-node planetary gearbox sample (callouts: [], lesson: [] in source)
    manifest.schema.json        JSON Schema for Asset Manifest
    geometryUtils.ts            MeshBatch geometry batching & profile helpers
  core/
    IsomerEngine.ts             Orthographic engine, OrbitControls, explode, fit, raycast occlusion, diag metrics
    CutawayManager.ts           Stencil-capped section plane management
    Materials.ts                Procedural PBR material library
    ExternalModels.ts           GLTFLoader (Draco + KTX2/Basis) and OBJLoader for external model nodes
    importAsset.ts              File (.json/.glb/.gltf/.obj) → AssetManifest conversion & validation errors
    explode.ts                  hierarchical / axial / radial explode target math
    calloutLayout.ts            Pure left/right lane layout, relaxation and leader routing
    CalloutOverlay.ts           HTML/SVG callout overlay, safe insets, occlusion & section filtering
    LessonDirector.ts           Lesson playback state machine (steps, play/pause, next/prev, completion)
    autoCurate.ts               generateAutoLesson & makeAutoCalloutSpecs from arbitrary manifests
    TelemetryBridge.ts          xAPI/cmi5-shaped statements, local buffers, SCORM RTE bridge, postMessage protocol
    lti.ts                      LTI 1.3 client iframe helpers (resize, deep-link JSON builder, strict origin checks)
    schema.ts                   Manifest validator (validateManifest)
  elements/isomer-viewer.ts     <isomer-viewer> light-DOM custom element with clean disposal & rebuild
  ui/
    HudOverlay.ts               LBA / C·H·S HUD card + data-flow packet visuals
    TreeView.ts                 Component structure tree, eyes, multi-select, Show all
    InspectorPanel.ts           Localized node details, specs, facts, related chips
    LessonPlayer.ts             Lesson hero/roadmap, autopilot controls, completion card, quiz UI
    ManifestModal.ts            Manifest Studio (overview/JSON/schema tabs, import/export, GLB exporter)
    QaPanel.ts                  Engine QA diagnostics & LMS/SCORM/LTI badges
    fallbackEngine.ts           2D SVG schematic fallback with real LessonDirector & TelemetryBridge
    hddGlossaryTa.ts            Tamil glossary for spec labels/values, facts, descriptions, objectives
    i18n.ts                     EN/TA UI strings (incl. lessonHeroBody & generic lessonHeroBodyAuto)
    curriculum.ts               Quiz bank builder (EN/TA, fixed answerIndices)
tests/
  explode-callout-math.test.ts  11 unit tests (explode math & callout layout)
  manifest-iso.test.ts          7 unit tests (manifest invariants & true-isometric constants)
  telemetry-lesson-lti.test.ts  8 unit tests (telemetry, lesson director, LTI origin logic)
scripts/e2e.mjs                 24 Playwright end-to-end checks (run via `npm run test:e2e`)
tools/optimize-asset.mjs        glTF optimizer CLI with decode-verification
public/draco/gltf/              Draco decoder JS/WASM + wrapper for runtime glTF loading
public/basis/                   Basis Universal transcoder JS/WASM for KTX2 textures
index.html                      Full application shell (19-node HDD default)
element-demo.html               Live demo page for <isomer-viewer> (including detach/re-attach button)
```

`window.__isomer` (also aliased `window.__ISOMER__`) exposes a small inspection handle `{ engine, isFallback, getLanguage, setLanguage, openTab, loadManifest, loadGearbox, reloadHdd, setMacro, lti, version }` for E2E and host integrations.

---

## Test & verification summary

Latest clean runs on this codebase:

- **`npx tsc --noEmit`** — exit code `0`.
- **`npx vitest run` (`npm test`)** — **26/26 tests passed** across 3 test files (`explode-callout-math.test.ts` 11, `manifest-iso.test.ts` 7, `telemetry-lesson-lti.test.ts` 8).
- **`npm run build` / `npm run qa`** — exit code `0` (builds both `index.html` and `element-demo.html`, copies `draco/` and `basis/` decoders to `dist/`).
- **`npm run test:e2e`** — **24/24 browser E2E checks passed (`0 failed`)** with **0 `console.error`, 0 `pageerror`, and 0 external network requests** across:
  - the WebGL app (boot, budgets, macro UI, keyboard shortcuts, explode/cutaway controls, 5-toggle geometry plateau, selection, Tamil UI & glossary, HDD lesson + quiz + local logs, origin-checked `postMessage`, SCORM `>=60` boundary against mock RTE, Manifest Studio tabs, valid/invalid JSON file import, 11-node gearbox auto-curation + quiz, HDD reload);
  - `<isomer-viewer>` on `element-demo.html` (boot, macro/lang, custom events, detach/re-attach rebuild, programmatic gearbox manifest, `src` URL fetch and invalid-manifest `isomer-error` event);
  - `?forceNoWebGL=1` 2D SVG fallback on both the main app and `<isomer-viewer>`.
- Tamil string audit (`ta-verify` bundle of manifests, glossary, auto-lesson and quiz banks) — **`latinHits count: 0`**.
- `qa-artifacts/final-*.png` — six fresh `1440×940` screenshots (`final-cut-key`, `final-cut-all`, `final-exp-key`, `final-exp-all`, `final-rad-key`, `final-asm-after-exp`) captured from real WebGL views with the counts and overlap checks listed above.
