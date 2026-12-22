import type { Lang } from '../core/helpers';

export const UI_STRINGS: Record<string, { en: string; ta: string }> = {
  // Topbar & static index.html data-i18n keys (all 41 keys covered):
  crumbCategory: { en: 'Mechanics', ta: 'இயந்திரம்' },
  texLabel: { en: 'tex', ta: 'tex' },
  importShort: { en: 'Import', ta: 'இறக்குமதி' },
  autoLesson: { en: 'Auto Lesson', ta: 'தானியங்கு பாடம்' },
  assetManifest: { en: 'ASSET MANIFEST', ta: 'சொத்து பட்டியல்' },
  layersLabel: { en: 'layers', ta: 'அடுக்குகள்' },
  systemsLabel: { en: 'systems', ta: 'அமைப்புகள்' },
  trisLabel: { en: 'tris', ta: 'முக்கோணம்' },
  structureLabel: { en: 'STRUCTURE', ta: 'கட்டமைப்பு' },
  showAll: { en: 'Show all', ta: 'அனைத்தும் காட்டு' },
  explodeLogic: { en: 'EXPLODE LOGIC', ta: 'பிரித்தல் முறை' },
  modeHierarchy: { en: 'Hierarchy', ta: 'படிநிலை' },
  modeAxial: { en: 'Axial', ta: 'அச்சு' },
  modeRadial: { en: 'Radial', ta: 'ஆரம்' },
  mechTitle: { en: 'Spindle mechanism', ta: 'ஸ்பிண்டில் இயக்கம்' },
  mechIdle: { en: 'Stopped · heads off ramp', ta: 'நிறுத்தம்' },
  viewportHint: { en: 'Drag to orbit · Scroll to zoom · Shift-click to multi-select', ta: 'சுழற்ற இழுக்கவும் · சூம் செய்ய உருட்டவும்' },
  trueIso: { en: 'True Isometric', ta: 'உண்மை ஐசோமெட்ரிக்' },
  macroAssembled: { en: 'Assembled', ta: 'ஒருங்கிணைந்த' },
  macroCutaway: { en: 'Cutaway', ta: 'வெட்டுத் தோற்றம்' },
  macroExploded: { en: 'Exploded', ta: 'விரிவடைந்த' },
  macroRadial: { en: 'Radial', ta: 'ஆர வெடிப்பு' },
  calloutPins: { en: 'CALLOUT LABELS', ta: 'விளக்கக் குறிப்புகள்' },
  labelsKey: { en: 'Key callouts (uncluttered)', ta: 'முக்கிய குறிப்புகள்' },
  labelsAll: { en: 'All callouts', ta: 'எல்லா குறிப்புகள்' },
  labelsOff: { en: 'Hide labels', ta: 'மறை' },
  autoCurateLabels: { en: 'Auto-curate pins from geometry', ta: 'தானியங்கு குறிப்புகள் உருவாக்கு' },
  explodeWord: { en: 'Explode', ta: 'விரிவு' },
  fitShort: { en: 'Fit', ta: 'பொருத்து' },
  sectionWord: { en: 'Section', ta: 'வெட்டுத் தளம்' },
  viewWord: { en: 'VIEW', ta: 'கோணம்' },
  tabInspect: { en: 'Inspect', ta: 'ஆய்வு' },
  tabLesson: { en: 'Lesson', ta: 'பாடம்' },
  tabQa: { en: 'Engine QA', ta: 'இயந்திர தரம்' },
  assetAsData: { en: 'ASSET-AS-DATA', ta: 'தரவாக உருவகம்' },
  manifestStudio: { en: 'Asset Manifest Studio', ta: 'சொத்து பட்டியல் பட்டு' },
  mTabOverview: { en: 'Overview & Autonomy', ta: 'மேலோட்டமும் தானியங்கும்' },
  copyJson: { en: 'Copy JSON', ta: 'JSON நகல்' },
  shortcutsTitle: { en: 'Controls & shortcuts', ta: 'கட்டுப்பாடுகள் & விசைப்பொறிகள்' },

  // Dynamic inspector & panels:
  searchPlaceholder: { en: 'Filter components…', ta: 'உறுப்புகளைத் தேடு…' },
  noMatches: { en: 'No matching components', ta: 'பொருத்தமான உறுப்புகள் இல்லை' },
  overviewKicker: { en: 'COMPONENT INSPECTOR', ta: 'உறுப்பு ஆய்வு' },
  inspectorEmptyTitle: { en: 'Explore the drive from any angle', ta: 'உள்ளே பாருங்கள்' },
  inspectorEmptyBody: {
    en: 'Click any part in the 3D view, structure tree or an HTML label pin to read its engineering role, specs and textbook facts.',
    ta: 'எந்த உறுப்பைச் சொடுக்கினாலும் அதன் வேலை, அளவுகள் மற்றும் கருத்துகளை இங்கே படிக்கலாம்.',
  },
  keySpecs: { en: 'KEY SPECS', ta: 'முக்கிய விவரங்கள்' },
  didYouKnow: { en: 'Did you know?', ta: 'உங்களுக்குத் தெரியுமா?' },
  isolatePart: { en: 'Isolate', ta: 'தனிமைப்படுத்து' },
  unhidePart: { en: 'Show layer', ta: 'காட்டு' },
  hidePart: { en: 'Hide layer', ta: 'மறை' },
  isolateSubsystem: { en: 'Isolate subsystem', ta: 'அமைப்பை மட்டும் காட்டு' },
  partHiddenNote: { en: 'Layer currently hidden', ta: 'இது தற்போது மறைக்கப்பட்டுள்ளது' },
  exitIsolation: { en: 'Exit isolation', ta: 'தனிமையை நீக்கு' },
  selectedCount: { en: 'layers selected', ta: 'அடுக்குகள் தேர்ந்தெடுக்கப்பட்டன' },
  clearSelection: { en: 'Clear', ta: 'அழி' },
  isolatedLabel: { en: 'Isolated', ta: 'தனிமையில்' },
  layerSystem: { en: 'Subsystem', ta: 'அமைப்பு' },
  materialLabel: { en: 'Material finish', ta: 'மேற்பரப்பு' },
  factoryNotes: { en: 'Explode to separate', ta: 'பிரித்துக் காட்டு' },
  suggestionTitle: { en: 'Or inspect a highlight layer', ta: 'ஒரு அடுக்கைத் தேர்வு செய்யவும்' },

  // Lesson strings:
  heroKicker: { en: 'GUIDED STORY · SELF-PACED AUTOPILOT', ta: 'வழிகாட்டும் கதை · தானியங்கு' },
  lessonHeroTitle: { en: 'Inside a Hard Disk Drive', ta: 'ஹார்டு டிஸ்க் உள்ளே' },
  lessonHeroBody: {
    en: 'Eight choreographed plates move from outside to magnetic bits — each step sets the camera, cutaway, explode, callouts and mechanism for you.',
    ta: 'வெளியுறையில் இருந்து காந்த தரவு வரை எட்டு படிநிலைகள் — ஒவ்வொரு படிநிலையும் கேமரா, வெட்டு, விரிவு குறிப்புகளைத் தானாக அமைக்கும்.',
  },
  lessonHeroBodyAuto: {
    en: 'Choreographed steps walk from system overview through each subsystem — every step sets the camera, cutaway, explode and callouts for you.',
    ta: 'அமைப்பு மேலோட்டத்திலிருந்து ஒவ்வொரு துணை அமைப்புக்கும் செல்லும் படிநிலைகள் — ஒவ்வொரு படிநிலையும் கேமரா, வெட்டு, விரிவு மற்றும் குறிப்புகளைத் தானாக அமைக்கும்.',
  },
  startLesson: { en: 'Start auto lesson', ta: 'பாடத்தைத் தொடங்கு' },
  restartLesson: { en: 'Replay lesson', ta: 'மீண்டும் பாடம்' },
  roadmapLabel: { en: 'LESSON ROADMAP', ta: 'பாட வரைபடம்' },
  whatYouWillLearn: { en: 'By the end you can…', ta: 'இப்பாடத்தின் முடிவில்…' },
  autopilot: { en: 'Autopilot', ta: 'தானியங்கு' },
  pausedLabel: { en: 'Paused', ta: 'இடைநிறுத்தம்' },
  prevStep: { en: 'Prev', ta: 'முந்தைய' },
  nextStep: { en: 'Next', ta: 'அடுத்து' },
  pauseLesson: { en: 'Pause', ta: 'இடைநிறுத்து' },
  playLesson: { en: 'Play', ta: 'இயக்கு' },
  exitLesson: { en: 'Exit guided mode (keep current view)', ta: 'வழிகாட்டுதலில் இருந்து வெளியேறு' },
  relatedParts: { en: 'In view', ta: 'காணும் உறுப்புகள்' },
  completeTitle: { en: 'Lesson complete!', ta: 'பாடம் முடிந்தது!' },
  completeBody: { en: 'You traced a command from SATA to magnetic platters and back. Check your understanding below.', ta: 'SATA முதல் காந்த வட்டு வரை முழு பாதையையும் படித்தீர்கள்!' },
  replayBtn: { en: 'Replay from start', ta: 'மீண்டும் தொடங்கு' },
  quizTitle: { en: 'CHECKPOINT · TEST YOURSELF', ta: 'அறிவுச் சோதனை' },
  quizSubmitNote: { en: 'Choose an answer for instant feedback.', ta: 'உடனுக்குடன் பதிலை அறிய ஒரு விடையைத் தேர்வு செய்யவும்.' },
  correctMsg: { en: 'Correct! Nicely spotted.', ta: 'சரியான விடை! அருமை.' },
  wrongMsg: { en: 'Not quite — try another choice.', ta: 'மீண்டும் முயற்சிக்கவும்.' },
  quizScoreLabel: { en: 'Quiz score', ta: 'மதிப்பெண்' },
  nextQuestion: { en: 'Next question', ta: 'அடுத்த கேள்வி' },
  finishQuiz: { en: 'See results', ta: 'முடிவைக் காணு' },
  topLessonPause: { en: 'Pause Lesson', ta: 'இடைநிறுத்து' },
  topLessonContinue: { en: 'Resume Lesson', ta: 'தொடர்ந்து படி' },
  topLessonStart: { en: 'Auto Lesson', ta: 'தானியங்கு பாடம்' },

  // Mechanism:
  mechRun: { en: 'Simulate', ta: 'இயக்கு' },
  mechStop: { en: 'Stop', ta: 'நிறுத்து' },
  mechRunningText: { en: 'Spinning · voice-coil seeking tracks', ta: 'சுழல்கிறது · காந்த இயக்கம்' },
  mechSpunDownParked: { en: 'Spun down · sliders parked on ramp', ta: 'நிறுத்தப்பட்டு பாதுகாப்பாக உள்ளது' },
  simulate2DNote: { en: 'Schematic mode (no WebGL)', ta: '2D வரைபடம்' },

  // QA & LMS:
  fpsLabel: { en: 'FPS', ta: 'FPS' },
  frameMsLabel: { en: 'ms / frame', ta: 'ms' },
  callsLabel: { en: 'draw calls', ta: 'அழைப்புகள்' },
  triCountLabel: { en: 'triangles', ta: 'முக்கோணம்' },
  texCountLabel: { en: 'textures', ta: 'தொகுப்புகள்' },
  vramLabel: { en: 'tex MiB', ta: 'tex MiB' },
  budgetBudget: { en: 'TEXTURE & DRAW BUDGET', ta: 'வரைகலை வரம்பு' },
  budgetQuality: { en: 'RENDER QUALITY', ta: 'தரம்' },
  qualityHigh: { en: 'High', ta: 'உயர்' },
  qualityBalanced: { en: 'Balanced', ta: 'சமச்சீர்' },
  qualityLow: { en: 'Low', ta: 'குறைந்த' },
  adaptiveQuality: { en: 'Adaptive pixel-ratio', ta: 'தானியங்கு தரம்' },
  reducedMotionLabel: { en: 'Reduced motion (instant cuts)', ta: 'இயக்கத்தைக் குறை' },
  vramTitle: { en: 'VRAM > DOWNLOAD SIZE', ta: 'GPU நினைவகம்' },
  diagnosticsTitle: { en: 'DIAGNOSTICS', ta: 'கணிப்பீடுகள்' },
  runChecksBtn: { en: 'Re-run checks', ta: 'மீண்டும் சோதி' },
  lmsTitle: { en: 'LMS & TELEMETRY', ta: 'கற்றல் தளம்' },
  lmsConnectBtn: { en: 'Run handshake', ta: 'இணைப்பு சோதனை' },
  exportJsonlBtn: { en: 'Export JSONL', ta: 'JSONL பதிவு' },
  exportManifestBtn: { en: 'Download Manifest JSON', ta: 'Manifest பதிவிறக்கு' },
  exportGlbBtn: { en: 'Export assembled .glb', ta: '.glb பதிவிறக்கு' },
  importModelBtn: { en: 'Import model (.glb / .obj / .json)', ta: 'உருவகம் இறக்குமதி' },
  loadGearboxDemoBtn: { en: 'Try auto-curated planetary gearbox', ta: 'தானியங்கு கியர் பெட்டி மாதிரி' },
  ltiPlaceholderInfo: { en: 'LTI 1.3 & Deep Linking hooks ready. No live LMS grade passback claimed outside an LMS launch.', ta: 'LTI 1.3 குறுக்கீட்டு வசதி தயார்' },

  // Modal & autonomy:
  manifestBoxTitle: { en: 'One validated JSON drives everything', ta: 'ஒரே JSON அனைத்தையும் இயக்கும்' },
  importDropTitle: { en: 'Drop .glb, .gltf, .obj or manifest .json', ta: '.glb, .obj அல்லது .json இழுத்துப் போடவும்' },
  importDropSub: { en: 'Auto-normalizes bounds, groups parts & generates labels + lesson.', ta: 'தானாக அளவு, குழு, குறிப்புகள் & பாடம் உருவாகும்' },
  chooseFileBtn: { en: 'Choose file…', ta: 'கோப்பைத் தேர்வு…' },
  autonomyDemoTitle: { en: 'See full autonomy on a brand-new object', ta: 'புதிய உருவகத்தில் முழு தானியங்கு' },
  autonomyDemoBody: {
    en: 'Load the planetary gearbox — authored only as primitive JSON with zero callouts and zero lesson steps. The engine derives its labels and curriculum from geometry.',
    ta: 'கியர் பெட்டி மாதிரியை ஏற்றவும் — குறிப்புகளோ பாடமோ இல்லாமல் எழுதப்பட்டது; இயந்திரமே அவற்றை உருவாக்கும்.',
  },
  loadGearboxBtn: { en: 'Load gearbox (auto-curate)', ta: 'கியர் பெட்டியை ஏற்று' },
  reloadHddBtn: { en: 'Reload flagship HDD sample', ta: 'ஹார்டு டிஸ்க் மாதிரியை மீட்டெடு' },
  exportPlateTitle: { en: 'Download text-free 3D plate PNG', ta: '3D படத்தைப் பதிவிறக்கு' },
  labelsMenuLabels: { en: 'Labels', ta: 'குறிப்புகள்' },

  // Simulation HUD:
  lbaWord: { en: 'LBA', ta: 'LBA' },
  cylWord: { en: 'C', ta: 'C' },
  headWord: { en: 'H', ta: 'H' },
  secWord: { en: 'S', ta: 'S' },
  readMode: { en: 'READ', ta: 'வாசி' },
  writeMode: { en: 'WRITE', ta: 'எழுது' },
  pathWord: { en: 'SATA → SoC → VCM → head → track', ta: 'SATA → சிப் → வாய்ஸ் காயில் → ஹெட் → டிராக்' },
};

export function t(lang: Lang, key: string): string {
  const entry = UI_STRINGS[key];
  if (!entry) return key;
  return lang === 'ta' ? entry.ta : entry.en;
}

export function applyStaticI18n(root: ParentNode, lang: Lang): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n || '';
    if (UI_STRINGS[key]) el.textContent = t(lang, key);
  });
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder') || '';
    el.placeholder = t(lang, key);
  });
  if (typeof document !== 'undefined' && root === document) {
    document.documentElement.lang = lang;
  }
}
