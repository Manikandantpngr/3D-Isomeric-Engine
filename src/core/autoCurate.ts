import type { AssetManifest, CalloutSpec, LessonStep } from './types';

/**
 * Generates curriculum steps from manifest metadata when none are authored.
 * Makes arbitrary JSON objects immediately teachable without custom code.
 */
export function generateAutoLesson(manifest: AssetManifest): LessonStep[] {
  const steps: LessonStep[] = [];
  const allIds = manifest.nodes.map((n) => n.id);
  const taTitle = manifest.metadata.taTitle || manifest.title;

  steps.push({
    id: 'auto-overview',
    title: manifest.title,
    kicker: 'SYSTEM OVERVIEW',
    narration: manifest.metadata.summary ?? `${manifest.title} contains ${manifest.nodes.length} modelled components organized into ${manifest.groups.length} functional systems.`,
    fact: manifest.metadata.learningObjectives[0] ?? 'Rotate the model or use preset views to inspect relationships from any angle.',
    durationSec: 12,
    view: {
      explode: 0.35,
      explodeMode: 'hierarchical',
      cutaway: { enabled: false },
      focusIds: allIds.slice(0, 12),
      labelsMode: 'key',
      camera: { azimuthDeg: 45, elevationDeg: 35.26438968, fit: true, margin: 1.3 },
    },
    i18n: {
      ta: {
        title: taTitle,
        kicker: 'அமைப்பு மேலோட்டம்',
        narration: `${taTitle} மாதிரியில் ${manifest.nodes.length} கூறுகள் ${manifest.groups.length} செயல்பாட்டு அமைப்புகளாக ஒழுங்குபடுத்தப்பட்டுள்ளன. ஒவ்வொரு தொகுதியும் சேர்ந்து இந்த இயக்கத்தை உருவாக்குகின்றன.`,
        fact: 'வெட்டு தோற்றம், பிரித்தல் முழு அளவு மற்றும் தனிமைப்படுத்துதல் ஆகியவற்றைப் பயன்படுத்தி உள் அமைப்புகளை எப்போது வேண்டுமானாலும் ஆராயலாம்.',
      },
    },
  } as LessonStep);

  const groupSteps = manifest.groups.slice(0, 8).map((group, i) => {
    const members = manifest.nodes.filter((n) => n.system === group.id);
    const rep = members[0];
    const taGName = group.taName || group.name;
    return {
      id: `auto-group-${group.id}`,
      title: group.name,
      kicker: `SUBSYSTEM ${String(i + 1).padStart(2, '0')} · ${members.length} COMPONENT${members.length === 1 ? '' : 'S'}`,
      narration: rep?.summary ?? `Components in ${group.name} work together as one functional subsystem.`,
      fact: rep?.facts?.[0] ?? rep?.description ?? rep?.tagline ?? 'Explode and isolate views reveal how this subsystem connects to adjacent layers.',
      durationSec: 11,
      view: {
        explode: 0.48,
        explodeMode: 'hierarchical' as const,
        cutaway: { enabled: false },
        focusIds: members.map((m) => m.id),
        calloutIds: [],
        camera: { azimuthDeg: 45 - i * 12, elevationDeg: 35.26438968, fit: true, margin: 1.85 },
      },
      i18n: {
        ta: {
          title: taGName,
          kicker: `தொகுதி ${String(i + 1).padStart(2, '0')} · ${members.length} உறுப்புகள்`,
          narration: rep?.i18n?.ta?.summary
            ? `${taGName}: ${rep.i18n.ta.summary}`
            : `“${taGName}” என்ற தொகுதியில் உள்ள ${members.length} உறுப்புகள் ஒரே செயல்பாட்டிற்காக ஒன்றுசேர்ந்து இயங்குகின்றன.`,
          fact: `இந்த படிநிலையில் நாம் “${taGName}” தொடர்பான உறுப்புகளைச் சிறப்புக் குறியீடு செய்து அவற்றின் இருப்பிடத்தை மற்ற பாகங்களுடன் ஒப்பிடுகிறோம்.`,
        },
      },
    } as LessonStep;
  });

  steps.push(...groupSteps);
  steps.push({
    id: 'auto-recap',
    title: 'Putting it all together',
    kicker: 'INTEGRATION RECAP',
    narration: `Every subsystem returns to its operating relationship. Use the explode slider and section tools to test your understanding.`,
    fact: manifest.metadata.learningObjectives[1] ?? manifest.metadata.learningObjectives[0] ?? 'You can isolate any layer from the structure tree at any time.',
    durationSec: 12,
    view: {
      explode: 0,
      explodeMode: 'hierarchical',
      cutaway: { enabled: true, axis: manifest.section.defaultAxis, position: manifest.section.defaultPosition, scope: 'shell' },
      labelsMode: 'all',
      camera: { azimuthDeg: 45, elevationDeg: 35.26438968, fit: true, margin: 1.3 },
    },
    i18n: {
      ta: {
        title: 'எல்லாம் சேர்ந்து முழுமையான இயந்திரம்',
        kicker: 'முழு அமைப்பு மறுபடிவு',
        narration: `ஒவ்வொரு தொகுதியும் தன் இயல்பான இடத்திற்குத் திரும்புகிறது. இப்போது வெட்டுத் தளம் மூலம் “${taTitle}” அமைப்பின் உட்பகுதிகளை நேரில் ஆய்வு செய்யலாம்.`,
        fact: 'எந்த கட்டத்திலும் இடது பக்கமுள்ள கட்டமைப்பு மரத்தில் உள்ள கண் சின்னத்தை அழுத்தி உறுப்புகளை மறைக்கவோ காட்டவோ முடியும்.',
      },
    },
  } as LessonStep);
  return steps;
}

export function makeAutoCalloutSpecs(manifest: AssetManifest, anchors: { nodeId: string; local: [number, number, number] }[]): CalloutSpec[] {
  return anchors.map((entry, i) => {
    const node = manifest.nodes.find((n) => n.id === entry.nodeId)!;
    return {
      id: `auto-callout-${i + 1}-${node.id}`,
      targetId: node.id,
      label: node.name,
      taLabel: node.i18n?.ta?.name,
      anchor: entry.local,
      side: i % 2 === 0 ? 'left' : 'right',
      priority: i + 1,
      key: i < 6,
    };
  });
}
