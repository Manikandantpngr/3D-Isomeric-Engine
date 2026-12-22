import type { AssetManifest, LessonStep } from '../core/types';
import { lessonText, nodeText, type Lang } from '../core/helpers';

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

const HDD_QUIZ: {
  q: { en: string; ta: string };
  options: { en: string; ta: string }[];
  answer: number;
  why: { en: string; ta: string };
}[] = [
  {
    q: {
      en: 'How do read/write heads stay nanometres above spinning platters without touching them?',
      ta: 'ஹெடுகள் சுழலும் தட்டுகளைத் தொடாமல் நானோமீட்டர் உயரத்தில் எப்படி பறக்கின்றன?',
    },
    options: [
      { en: 'Air pressure under the air-bearing slider balances suspension preload', ta: 'ஸ்லைடருக்குக் கீழுள்ள காற்று அழுத்தம் இடைநீக்கு விசையைச் சமன் செய்கிறது' },
      { en: 'Magnetic repulsion lifts the arm off the disk', ta: 'காந்த விலக்கு விசை ஆர்மை மேலே தள்ளுகிறது' },
      { en: 'Vacuum suction holds them apart', ta: 'வெற்றிட இழுவை இவற்றை பிரிக்கிறது' },
      { en: 'A liquid oil layer lifts the heads', ta: 'எண்ணெய் அடுக்கு ஹெடுகளை மிதக்கவைக்கிறது' },
    ],
    answer: 0,
    why: {
      en: 'Air dragged by the spinning platter creates positive pressure beneath the slider that balances the suspension’s spring preload — a cushion of air, not magnetic lift.',
      ta: 'சுழலும் டிஸ்க் இழுக்கும் காற்று ஸ்லைடரின் கீழ் அழுத்தத்தை உருவாக்கி, இடைநீக்கு சுருளின் அழுத்தத்தைச் சமநிலைப்படுத்துகிறது — அது காற்றின் மேலோட்டு.',
    },
  },
  {
    q: {
      en: 'What physical force positions the actuator over a specific data track?',
      ta: 'ஆக்டுவேட்டரைக் குறிப்பிட்ட தரவுப் பாதைக்கு நகர்த்தும் இயற்பியல் விசை எது?',
    },
    options: [
      { en: 'Lorentz force (F = B · I · L) on current in the voice coil', ta: 'வாய்ஸ் காயிலில் ஓட்டும் மின்னோட்டத்தின் மீது செயல்படும் லோரென்ட்ஸ் விசை (F = B · I · L)' },
      { en: 'Steam pressure in a sealed piston', ta: 'மூடிய பிஸ்டனில் உள்ள நீராவி அழுத்தம்' },
      { en: 'Gravity pulling brass weights', ta: 'பித்தளை எடைகளின் மீது ஈர்ப்புச் சக்தி' },
      { en: 'Electrostatic charge between SATA pins', ta: 'SATA பின்களுக்கிடையே உள்ள நிலைமின்சாரம்' },
    ],
    answer: 0,
    why: {
      en: 'Current flowing through the copper voice-coil loop inside the permanent magnet field experiences Lorentz force, rotating the coil around its pivot.',
      ta: 'நிரந்தரக் காந்தப்புலத்தின் உள்ளே உள்ள தாமிர வாய்ஸ் காயிலில் மின்னோட்டம் செல்லும்போது லோரென்ட்ஸ் விசை ஏற்படும் — அவ்விசை அதைப் பிவாட் சுற்றிச் சுழற்றும்.',
    },
  },
  {
    q: {
      en: 'Where do modern HDDs park their heads when the spindle stops spinning?',
      ta: 'ஸ்பிண்டில் நிறுத்தும்போது நவீன ஹார்டு டிஸ்குகள் தங்கள் ஹெடுகளை எங்கு நிறுத்தும்?',
    },
    options: [
      { en: 'Unloaded off the platters onto an outer ramp', ta: 'டிஸ்குகளிலிருந்து வெளியே ஒரு சரிவு பகுதியில் (ராம்ப்)' },
      { en: 'Directly on the outer data track', ta: 'வெளிப்பகுதித் தரவுப் பாதையின் மேல் நேரடியாக' },
      { en: 'Inside the PCB connector slot', ta: 'PCB இணைப்பு பள்ளத்துக்குள்' },
      { en: 'Pressed between the two magnets', ta: 'இரண்டு காந்தங்களுக்கும் இடையில் அழுத்தி' },
    ],
    answer: 0,
    why: {
      en: 'Ramp unload parking prevents head-to-disk stiction and magnetic surface wear when spin-down occurs — try “Simulate” off to watch seekOffset move to the park ramp.',
      ta: 'ராம்ப் முறை ஸ்பிண்டில் நிறுத்தும்போது ஹெட்–டிஸ்க் உராய்வு, நிலையுராய்வு ஆகியவற்றைத் தடுக்கிறது.',
    },
  },
  {
    q: {
      en: 'What is the main job of the logic PCB and its system-on-chip (SoC)?',
      ta: 'லாஜிக் PCB மற்றும் அதன் SoC சிப் பிரதான வேலை என்ன?',
    },
    options: [
      { en: 'Servo control, ECC error correction, cache & SATA host interface', ta: 'சர்வோ கட்டுப்பாடு, ECC தரவு சீரமைப்பு, கேஷ் மற்றும் SATA கணினி இணைப்பு' },
      { en: 'Cooling the platters with pumped air from outside', ta: 'வெளியே இருந்து காற்றை உறிஞ்சித் தட்டுகளைக் குளிர்ப்பிக்கும்' },
      { en: 'Physically polishing platter coatings', ta: 'டிஸ்குகளின் மேற்பூச்சை நேரடியாகச் சீர்படுத்தும்' },
      { en: 'Generating the permanent magnet field', ta: 'நிரந்தரக் காந்தப்புலத்தை உருவாக்கும்' },
    ],
    answer: 0,
    why: {
      en: 'The logic board is the controller, not a storage platter: it talks SATA to the computer, runs spindle/servo loops and corrects bit errors with ECC.',
      ta: 'லாஜிக் போர்டு தரவைச் சேமிப்பதில்லை; கணினியுடன் SATA மூலம் பேசுவதும், ஸ்பிண்டில்/சர்வோ கட்டுப்பாட்டை நடத்துவதும் அதன் வேலை.',
    },
  },
  {
    q: {
      en: 'Where are bits physically recorded on a hard-disk platter?',
      ta: 'ஹார்டு டிஸ்க் தட்டில் தரவுப் பிட்கள் இயற்பியல் ரீதியாக எங்கு பதிவு செய்யப்படுகின்றன?',
    },
    options: [
      { en: 'In billions of tiny magnetic grains aligned along concentric tracks (CoCrPt layer)', ta: 'ஒரு மையத்தைச் சுற்றியுள்ள பாதைகளில் அமைந்த பில்லியன் கணக்கான சிறிய காந்தத் துகள்களில் (CoCrPt அடுக்கு)' },
      { en: 'As physical holes punched into aluminum', ta: 'அலுமினியத்தில் துளைகளைப் போடும் முறையில்' },
      { en: 'Painted in colored ink on glass', ta: 'கண்ணாடியில் வண்ண நிறத்தால் வரைவதன் மூலம்' },
      { en: 'In grooves carved on the top steel cover', ta: 'மேல் எஃகு மூடியில் செதுக்கப்பட்ட வளைவுகளில்' },
    ],
    answer: 0,
    why: {
      en: 'A thin CoCrPt magnetic film has billions of grains whose magnetic orientation encodes 0 and 1 bits along tracks and sectors.',
      ta: 'மெல்லிய CoCrPt காந்தப் படலத்தின் காந்தத் துகள்கள் தங்கள் திசை மாற்றத்தின் மூலம் 0 மற்றும் 1 பிட்களைச் சேமிக்கின்றன.',
    },
  },
  {
    q: {
      en: 'Why must HDD internals stay clean of dust when opened?',
      ta: 'ஹார்டு டிஸ்கின் உள்ளே தூசி படக்கூடாது என்பதற்கு முக்கியக் காரணம் என்ன?',
    },
    options: [
      { en: 'A 10 µm dust speck is thousands of times larger than ~3–10 nm flying clearance', ta: '10 µm தூசித் துகள், சுமார் 3–10 nm மிதக்கும் இடைவெளியைவிட ஆயிரக்கணக்கான மடங்கு பெரியது' },
      { en: 'Dust changes the SATA pin voltage to 5V', ta: 'தூசி SATA வோல்டேஜை மாற்றும்' },
      { en: 'Dust melts the copper voice coil', ta: 'தூசி தாமிர காயிலை உருக்கும்' },
      { en: 'Dust permanently charges the aluminum base', ta: 'தூசி அலுமினிய தளத்தில் நிரந்தர மின்சாரம் ஏற்றும்' },
    ],
    answer: 0,
    why: {
      en: 'Clearance is nanometres (~3–10 nm), so micron-sized dust is like a mountain on a runway — the head can crash into the platter.',
      ta: 'ஹெட் மிதக்கும் இடைவெளி நானோமீட்டர் அளவு (3–10 nm); மைக்ரான் அளவு தூசி ரன்வேயில் மலைபோல — அது தட்டுக்கு மோதலாம்.',
    },
  },
];

/** Curated HDD quiz when HDD is loaded; otherwise builds bilingual-choice-free questions from the lesson steps themselves. */
export function getQuizBank(manifest: AssetManifest, steps: LessonStep[], lang: Lang): QuizQuestion[] {
  const isHdd = manifest.id === 'hdd-3p5-rev-c' || manifest.nodes.some((n) => n.builder === 'hdd/platter');
  if (isHdd && steps.length > 0 && manifest.lesson.length > 0 && steps[0].id === manifest.lesson[0].id) {
    return HDD_QUIZ.map((item, i) => {
      const len = item.options.length;
      const sh = (i * 3 + 2) % len;
      const ordered = item.options.map((_, idx) => item.options[(idx + sh) % len]);
      const answerIndex = ordered.indexOf(item.options[item.answer]);
      return {
        id: `q-${i + 1}`,
        question: item.q[lang],
        options: ordered.map((o) => o[lang]),
        answerIndex,
        explanation: item.why[lang],
      };
    });
  }

  const out: QuizQuestion[] = [];
  const pool = steps.filter((s) => s.fact && s.title);
  if (pool.length >= 4) {
    for (let i = 0; i < Math.min(6, pool.length); i++) {
      const s = pool[i % pool.length];
      const correctFact = lessonText(s, 'fact', lang);
      const distractors: string[] = [];
      for (let k = 1; k < pool.length && distractors.length < 3; k++) {
        const f = lessonText(pool[(i + k * 2) % pool.length], 'fact', lang);
        if (f && f !== correctFact && !distractors.includes(f)) distractors.push(f);
      }
      for (let k = 0; k < pool.length && distractors.length < 3; k++) {
        const f = lessonText(pool[k], 'fact', lang);
        if (f !== correctFact && !distractors.includes(f)) distractors.push(f);
      }
      const rawOpts = [correctFact, ...distractors.slice(0, 3)];
      while (rawOpts.length < 4) rawOpts.push(lang === 'ta' ? 'மேலே உள்ளவற்றில் எதுவுமில்லை' : 'None of the above');
      const sh = ((i % 4) + rawOpts.length) % rawOpts.length;
      const options = rawOpts.map((_, idx) => rawOpts[(idx + sh) % rawOpts.length]);
      const answerIndex = options.indexOf(correctFact);
      out.push({
        id: `auto-q-${i}`,
        question:
          lang === 'ta'
            ? `“${lessonText(s, 'title', lang)}” படிநிலையோடு தொடர்புடைய சரியான கருத்து எது?`
            : `Which statement belongs to the step “${lessonText(s, 'title', lang)}”?`,
        options,
        answerIndex,
        explanation: correctFact,
      });
    }
    return out;
  }

  // Fallback quiz from subsystem membership (one option belongs to the named group, others do not):
  const nodes = manifest.nodes.filter((n) => manifest.groups.some((g) => g.id === n.system));
  for (let i = 0; i < 4 && nodes.length >= 2; i++) {
    const n = nodes[i % nodes.length];
    const grp = manifest.groups.find((g) => g.id === n.system);
    const others = nodes.filter((x) => x.system !== n.system);
    const distractorNodes = others.filter((_, idx) => idx % Math.max(1, Math.floor(others.length / 3)) === i % Math.max(1, others.length)).slice(0, 3);
    const oNodes = [...distractorNodes];
    for (const cand of others) {
      if (oNodes.length >= 3) break;
      if (!oNodes.includes(cand)) oNodes.push(cand);
    }
    const list = [n, ...oNodes];
    const sh = i % list.length;
    const optsNodes = list.map((_, idx) => list[(idx + sh) % list.length]);
    const options = optsNodes.map((nd) => nodeText(nd, 'name', lang));
    const gName = lang === 'ta' ? (grp?.taName || grp?.name || n.system) : (grp?.name || n.system);
    out.push({
      id: `geo-q-${i}`,
      question: lang === 'ta' ? `“${gName}” என்ற அமைப்பில் அடங்கும் உறுப்பு எது?` : `Which part belongs to the “${gName}” subsystem?`,
      options,
      answerIndex: optsNodes.indexOf(n),
      explanation: nodeText(n, 'summary', lang),
    });
  }
  return out;
}
