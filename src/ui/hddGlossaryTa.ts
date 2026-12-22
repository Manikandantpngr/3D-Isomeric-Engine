import type { AssetManifest, AssetNode, LessonStep } from '../core/types';
import { pickLocalized, type Lang } from '../core/helpers';
import { lessonText } from '../core/helpers';

/** Complete Tamil glossary for HDD inspector specs, facts, objectives and model summary. */
export const TA_SPEC_LABELS: Record<string, string> = {
  'Material': 'பொருள்',
  'Function': 'செயல்பாடு',
  'Section plane': 'வெட்டுத் தளம்',
  'Footprint': 'அளவு பரப்பு',
  'Datum role': 'அடிப்படை அச்சு',
  'Location': 'இடம்',
  'Purpose': 'நோக்கம்',
  'Count': 'எண்ணிக்கை',
  'Drive': 'இயக்கம்',
  'Torque': 'முறுக்குவிசை',
  'Internal media': 'உள்ளிடை ஊடகம்',
  'Breather': 'காற்றுப் புகுவாய்',
  'Air flow': 'காற்றோட்டம்',
  'Diameter': 'விட்டம்',
  'Substrate': 'அடிப் படலம்',
  'Recording': 'பதிவு முறை',
  'Rotational speed': 'சுழற்சி வேகம்',
  'Surfaces': 'பதிவு பரப்புகள்',
  'Coating': 'மேற்பூச்சு',
  'Radial tracks': 'ஆரப் பாதைகள்',
  'Flying clearance': 'மிதக்கும் இடைவெளி',
  'Surface finish': 'மேற்பரப்பு சீர்படுத்தல்',
  'Axis': 'அச்சு',
  'Bore alignment': 'சுழல்ச் சீரமைப்பு',
  'Mechanism': 'இயக்க யந்திரம்',
  'Fasteners': 'இணைப்புகள்',
  'Detail': 'விவரம்',
  'Spin coupling': 'சுழற்சி இணைப்பு',
  'Motor type': 'மோட்டார் வகை',
  'Poles modelled': 'உருவகப்படுத்திய சுருள் பகுதிகள்',
  'Locked speed': 'கட்டுப்பாட்டு வேகம்',
  'Support': 'தாங்கு',
  'Rotation': 'சுழற்சி',
  'Actuator law': 'இயக்கச் சூத்திரம்',
  'Winding': 'கம்பி சுருள்',
  'Air gap': 'காற்று இடைவெளி',
  'Magnet grade': 'காந்தத் தரம்',
  'Yoke': 'காந்த வளையச் சட்டம்',
  'State': 'நிலை',
  'Position': 'நிலைப்பாடு',
  'Field strength': 'காந்தப்புலம்',
  'Explode role': 'பிரித்தல் இயக்கம்',
  'Arms / heads': 'கரங்கள் / ஹெடுகள்',
  'Seek angle': 'தேடும் கோணம்',
  'Suspension': 'இடைநீக்கு (சஸ்பென்ஷன்)',
  'Park position': 'பாதுகாப்பு இடம்',
  'Protects against': 'எதிலிருந்து பாதுகாக்கும்',
  'Conductors': 'கடத்திகள்',
  'Endpoint': 'இணைப்பு முனை',
  'Main SoC': 'முதன்மை சிப் (SoC)',
  'Host link': 'கணினி இணைப்பு',
  'Clock': 'கால மாதிரி (க்ளாக்)',
  'Outer diameter': 'வெளி விட்டம்',
  'Wall thickness': 'சுவர் தடிமன்',
  'Bore diameter': 'மையத் துளை விட்டம்',
  'Teeth': 'பற்கள்',
  'Inner tip diameter': 'உள் முனை விட்டம்',
  'Pitch position': 'பற் இடைவெளி நிலை',
  'Shaft diameter': 'அச்சு விட்டம்',
  'Orbit radius': 'சுற்றுப் பாதை ஆரம்',
};

export const TA_SPEC_VALUES: Record<string, string> = {
  "Auto-hidden in cutaway plate": "வெட்டுத் தாளில் தானாக மறைக்கப்படும்",
  'Brushed 304 stainless steel': 'பிரஷ் செய்யப்பட்ட 304 துருப்பிடிக்காத எஃகு',
  'Sealing, stiffness, EMI shield': 'மூடுதல், வலிமை, மின்காந்தத் தடுப்பு',
  'Lifted off in cutaway plate': 'வெட்டுத் தோற்றத்தில் எடுத்துவிடப்பட்டது',
  'ADC12 die-cast aluminum': 'ADC12 டை-காஸ்ட் அலுமினியம்',
  '101.6 × 147 mm (3.5-inch)': '101.6 × 147 மிமீ (3.5 அங்குலம்)',
  'Spindle + pivot alignment': 'ஸ்பிண்டில் மற்றும் பிவாட் சீரமைப்பு',
  'EPDM / FKM elastomer': 'EPDM / FKM மென்மையான ரப்பர்',
  'Cover-to-base flange': 'மூடி–தளம் இணைப்பு வளையம்',
  'Dust & particulate seal': 'தூசி தடுப்பு சீல்',
  '10 along perimeter': 'வளையத்தின் சுற்றளவில் 10',
  'Hex / Torx socket': 'ஹெக்ஸ் / டார்க்ஸ் துளை',
  'Controlled clamp load': 'கட்டுப்படுத்தப்பட்ட இறுக்க விசை',
  'Pleated charcoal/polymer': 'மடிப்புகளுள்ள கார்பன்/பாலிமர் ஃபில்டர்',
  'Sub-micron membrane': 'மைக்ரானுக்கும் சிறிய திரை',
  'Spindle-driven circulation': 'ஸ்பிண்டில் சுழற்சியால் காற்றுச் சுழற்சி',
  '95 mm (3.5-inch class)': '95 மிமீ (3.5 அங்குல வகுப்பு)',
  'Aluminum-magnesium or glass': 'அலுமினியம்-மெக்னீசியம் அல்லது கண்ணாடி',
  'Perpendicular magnetic domains': 'செங்குத்துக் காந்த மேல்பகுதிகள்',
  '7,200 RPM (120 rev/s)': '7,200 RPM (ஒரு விநாடியில் 120 சுழற்சிகள்)',
  'Both faces record data': 'இரண்டு பக்கங்களிலும் தரவு பதிவு',
  'CoCrPt alloy + carbon overcoat': 'CoCrPt கலப்புலோகம் + கார்பன் பூச்சு',
  'Hundreds of thousands per inch': 'ஓர் அங்குலத்தில் பல இலட்சம் பாதைகள்',
  '~3–10 nm at head': 'ஹெட்டில் சுமார் 3–10 நானோமீட்டர்',
  'Mirror polish (<0.4 nm Ra)': 'கண்ணாடி போல் மிருதுவாக்கம் (<0.4 nm Ra)',
  'Common spindle shaft': 'பொதுவான ஸ்பிண்டில் அச்சு',
  'Sub-micron concentricity': 'சிறிய மைக்ரான் அளவிலான மையப்பொருந்தல்',
  'Brushed? No — brushless DC rotor': 'பிரஷ் இல்லாத (பிரஷ்லெஸ் DC) சுழல்பகுதி',
  '6 small socket screws': '6 சிறிய சாக்கெட் திருகுகள்',
  'Brass balance fiducial dot': 'சமநிலைக்கான பித்தளைக் குறி',
  'Rotates with platter stack': 'டிஸ்க் குவியலுடன் சுழல்கிறது',
  '3-phase brushless DC (BLDC)': 'முப்பாதை பிரஷ்லெஸ் DC (BLDC)',
  '12 stator coils': '12 ஸ்டேட்டர் சுருள்கள்',
  '7,200 RPM ±0.1%': '7,200 RPM ±0.1%',
  'Fixed to base casting': 'அடித்தளத்துடன் நிலையாக உள்ளது',
  'Preloaded ball-bearing races': 'முன்சுமை ஏற்றப்பட்ட பந்து-பேரிங் வளையங்கள்',
  'Only a few degrees per seek': 'ஒரு தேடலில் சில டிகிரி மட்டும்',
  'F = B · I · L (Lorentz force)': 'F = B · I · L (லோரென்ட்ஸ் விசை)',
  'Rectangular flat copper loop': 'செவ்வக வடிவத் தட்டையான தாமிரச் சுருள்',
  'Suspended between magnet plates': 'காந்தப் பலகைகளுக்கு இடையே மிதக்கிறது',
  'Sintered NdFeB': 'நெயோடைமியம் போரான் காந்தம்',
  'Low-carbon flux-return steel': 'குறைந்த கார்பன் காந்தப் பாய்வு எஃகு',
  'Fixed to casting': 'அடித்தளத்துடன் பொருத்தப்பட்டுள்ளது',
  'Above coil plane': 'சுருள் மேற்பரப்புக்கு மேல்',
  'High neodymium flux density': 'அதிக நெயோடைமியம் காந்தப்புலம்',
  'Lifts to expose voice coil': 'வாய்ஸ் காயிலைக் காட்ட தனியே மிதக்கிறது',
  '4 arms · 6 sliders': '4 கரங்கள் · 6 ஸ்லைடர்கள்',
  'Small arc, < 0.1 g inertia': 'குறுகிய வளைவு, < 0.1 g நிலைப்பெற்று',
  'Preload presses slider toward disk': 'இடைநீக்கம் ஸ்லைடரை டிஸ்க் நோக்கி அழுத்துகிறது',
  'Low-friction molded polymer': 'குறைந்த உராய்வு கொண்ட பாலிமர்',
  'Outside data tracks': 'தரவுப் பாதைகளுக்கு வெளியே',
  'Head-disk contact & stiction': 'ஹெட்–டிஸ்க் தொடர்பு மற்றும் நிலையுராய்வு',
  'Amber polyimide film': 'ஆம்பர் நிற பாலிஇமைட் திரை',
  'Patterned copper traces': 'வடிவமைக்கப்பட்ட தாமிரக் கம்பிகள்',
  'PCB ZIF connector to preamp': 'பிரி-ஆம்பிளிஃபையருக்கு PCB ZIF இணைப்பு',
  'Servo + ECC + cache controller': 'சர்வோ கட்டுப்பாடு + தரவு சீரமைப்பு (ECC) + கேஷ் கட்டுப்படுத்தி',
  'SATA data (7-pin) + power (15-pin)': 'SATA தரவு (7 பின்) + மின்சாரம் (15 பின்)',
  'Quartz crystal reference': 'குவார்ட்ஸ் படிக நேரக் குறிப்பு',
  '15.6 model units': '15.6 மாதிரி அலகுகள்',
  '0.7 model units': '0.7 மாதிரி அலகுகள்',
  '16.6 model units': '16.6 மாதிரி அலகுகள்',
  '1.2 model units': '1.2 மாதிரி அலகுகள்',
  '40 internal': '40 உள் பற்கள்',
  '11.36 model units': '11.36 மாதிரி அலகுகள்',
  '20 external': '20 வெளிப் பற்கள்',
  'On axis [0, y, 0]': 'மைய அச்சில் [0, y, 0]',
  '1.1 model units': '1.1 மாதிரி அலகுகள்',
  '14 external': '14 வெளிப் பற்கள்',
  '4.0 model units': '4.0 மாதிரி அலகுகள்',
  'Output member': 'வெளியீட்டுக் கூறு',
};

export const TA_FACTS: Record<string, string> = {
  'An HDD interior is not under vacuum — heads fly on a microscopic cushion of air.':
    'ஹார்டு டிஸ்க் உள்ளே வெற்றிடமோ அல்ல — காற்றின் சிறிய மேலோட்டம் மீது ஹெடுகள் கண்ணாடி மிதக்கும் மாதிரி மிதக்கின்றன.',
  'The pull-tab foil is a tamper-evident warranty seal; opening a drive outside a clean bench risks particle damage.':
    'இழுக்கும் தகடு (போயில்) காப்புரிமை முத்திரை; தூய்மையான பணிமடியின்றி திறந்தால் தூசி துண்டுகள் இயக்கத்தைக் சேதப்படுத்தலாம்.',
  'Thermal expansion of the casting is modelled in servo compensation so tracks stay aligned as the drive warms.':
    'இயந்திரம் சூடாகும்போது ஏற்படும் அடித்தள விரிவை சர்வோ கட்டுப்பாடு ஈடுசெய்கிறது, அதனால் பாதைகள் தவறாமல் இருக்கும்.',
  'It blocks airborne dust but is not a hermetic helium seal on standard air-filled HDDs.':
    'இது காற்றுத் தூசியைத் தடுக்கும், ஆனால் சாதாரண ஹார்டு டிஸ்கில் ஹீலியம் வாயுவை அடைக்கும் கடுமையான சீல் அல்ல.',
  'Even torque distribution prevents flange warping that could twist spindle-to-actuator geometry.':
    'சீரான திருகு இறுக்கம் வளையம் வளைவதைத் தடுக்கும் — அவ்வளைவு ஸ்பிண்டில்–ஆர்ம் அச்சு சீரமைப்பை சீரழிக்கும்.',
  'A single 10 µm dust particle is thousands of times larger than the head flying height — invisible specks are catastrophic here.':
    'ஒற்றை 10 µm தூசித் துகள், ஹெட் மிதக்கும் உயரத்தைவிட ஆயிரக்கணக்கில் பெரியது — கண்ணுக்குத் தெரியாத தூசி இங்கே பெரும் சேதத்தை விளைவிக்கும்.',
  'Each platter surface stores data in billions of tiny magnetic grains aligned along concentric tracks.':
    'ஒவ்வொரு டிஸ்க் மேற்பரப்பும் மையங்கோட்டுப் பாதைகளில் அமைந்த ஒரு பில்லியனுக்கும் மேற்பட்ட சிறிய காந்தத் துகள்களில் தரவைச் சேமிக்கிறது.',
  'Six recording surfaces here are served by six heads on four head-stack arms.':
    'இங்கே நான்கு ஹெட்-ஸ்டாக் கரங்களின் மேல் அமைந்த ஆறு ஹெடுகள் ஆறு பதிவு பரப்புகளைச் சேவை செய்கின்றன.',
  'Compare flying height to a Boeing 747 skimming a few metres above the ground — that is the scale analogy for a head flying nanometres above a disk!':
    'ஹெட்டின் மிதக்கும் உயரத்தை — ஒரு போயிங் 747 விமானம் தரையிலிருந்து சில மீட்டர் மேல் வட்டமிடுவதோடு ஒப்பிடலாம்; அதுவே டிஸ்க்குக் மேல் ஹெட் நானோமீட்டர் உயரத்தில் பறப்பதன் விகிதம்!',
  'Permanent magnets on the rotor interact with switched stator fields — brushes are absent, eliminating spark and wear debris.':
    'சுழல்பகுதியின் நிரந்தரக் காந்தங்கள் மாறும் ஸ்டேட்டர் புலத்துடன் தொடர்பு கொள்ளும் — பிரஷ் இல்லை என்பதால் தீப்பொறி மற்றும் தேய்மானக் கழிவு இல்லை.',
  'A tiny balance pin on the hub acts like a tire balancing weight so vibration at 120 revolutions per second stays minimal.':
    'ஹப்பின் மேலுள்ள சிறிய சமநிலை முள், டயர் சமநிலை எடை போல் விநாடிக்கு 120 சுழற்சியில் ஏற்படும் அதிர்வைக் குறைக்கிறது.',
  'Speed regulation comes from servo feedback and motor back-EMF timing, not simple open-loop power.':
    'வேகக் கட்டுப்பாடு எளிய மின்சார விநியோகத்திலிருந்து அல்ல, சர்வோ பின்னூட்டம் மற்றும் மோட்டார் மின்காந்த நேரத்திலிருந்து வருகிறது.',
  'The actuator rotates around this fixed shaft while the HSA hub spins around it during seek.':
    'தேடும் போது ஆர்ம் இணைப்பு இந்த நிலையான அச்சைச் சுற்றிச் சுழலும்; HSA ஹப் அச்சினை மையமாகக் கொண்டு அசையும்.',
  'Controlling current amplitude and polarity lets the servo push, brake and hold the heads over a specific track within nanometres.':
    'மின்னோட்டத்தின் அளவு மற்றும் திசையைக் கட்டுப்படுத்துவதன் மூலம் சர்வோ, ஹெடுகளை நானோமீட்டர் கணக்கில் தள்ளவும் தடுக்கவும் குறிப்பிட்ட பாதையில் வைக்கவும் முடியும்.',
  'Steel yokes close the magnetic circuit so flux concentrates across the voice coil instead of leaking away.':
    'எஃகு யோகுகள் காந்தச் சுற்றை மூடுவதால், காந்தப் பாய் வெளியே ஓடாமல் வாய்ஸ் காயில் நடுவே குவிகிறது.',
  'The coil never touches either magnet — it floats in the gap on the pivot bearings.':
    'காயில் இரு காந்தங்களையும் கைகூடத் தொடாது — பிவாட் பேரிங்குகளின் மேல் இடைவெளியில் மிதக்கிறது.',
  'When spinning fast, air pressure under the slider balances suspension preload so it flies without touching the disk.':
    'வேகமாகச் சுழலும்போது ஸ்லைடருக்குக் கீழே இருக்கும் காற்று அழுத்தம் இடைநீக்கு விசையைச் சமன் செய்து, தட்டைத் தொடாமல் பறக்கச் செய்கிறது.',
  'Modern drives unload heads to a ramp rather than parking them on dedicated landing zones on the disk.':
    'நவீன இயக்கங்கள் ஹெடுகளை டிஸ்கின் பாதைகளின் மேல் பார்க் செய்யாமல், ஒரு சிறப்பு சரிவு பகுதிக்கு (ராம்ப்) வெளியே அழைத்துச் செல்கின்றன.',
  'Signal traces are routed in controlled-impedance pairs so gigabit-per-second read channels stay clean while bending.':
    'சிக்னல் கம்பிகள் கட்டுப்படுத்தப்பட்ட இம்பிடன்ஸ் ஜோடிகளாக அமைக்கப்படுவதால் வளைந்துச் செல்லும்போதும் ஜிகாபிட் வேக வாசிப்பு சிக்னல் தூய்மையாக இருக்கும்.',
  'ECC (error-correcting codes) reconstruct bits weakened by thermal noise and tiny magnetic variations.':
    'ECC (பிழை சரிசெய்யும் குறியீடுகள்) வெப்ப ராவ்லியாலோ சிறிய காந்த மாற்றங்களாலோ பலவீனமடைந்த பிட்களை மீட்டெடுக்கும்.',
  'Servo wedges embedded on each platter track tell the controller where the heads are so it can correct position thousands of times per second.':
    'ஒவ்வொரு பாதையிலும் பதித்திருக்கும் சர்வோ வெட்டுப் பதிவுகள் ஹெடுகள் எங்கு உள்ளன என்று கட்டுப்படுத்தியைக் காட்டும், இதனால் ஒரு விநாடியில் ஆயிரக்கணக்கான முறை நிலைப்பாடு சரிசெய்யப்படும்.',
  'In a fixed-ring planetary reduction, the housing absorbs the reaction torque from the ring gear.': 'வளை கியர் நிலையாக வைத்திருக்கும் கியர் பெட்டியில், வெளி உறை ரிங் கியரிலிருந்து உருவாகும் எதிர்வினை முறுக்குவிசையை உறிஞ்சித் தாங்குகிறது.',
  'Flanges spread clamping load into a broad flat mounting surface.': 'வளைய தட்டுகள் சிறிய இடத்தில் இருக்கும் இறுக்கச் சுமையைப் பரந்த தட்டையான பொருத்து பரப்புக்குப் பகிர்ந்து அழுத்தத்தைக் குறைக்கின்றன.',
  'Rolling-element bearings replace sliding friction with rolling contact to cut power loss.': 'பந்து பேரிங்குகள் சறுக்கும் உராய்வுக்குப் பதிலாக உருளும் தொடர்பைப் பயன்படுத்துவதால் சக்தி இழப்பைக் குறைக்கின்றன.',
  'Holding the ring gear fixed while driving the sun gear is the classic single-stage planetary reduction configuration.': 'சூரிய கியரைச் சுழற்றும்போது வளை கியரை நிலையாக வைத்திருப்பது ஒற்றை-படிநிலை கோளக்கிரக வேகக் குறைப்பு இயந்திரத்தின் பொதுவான அமைப்பு.',
  'Splitting torque across four planet meshes lets a planetary set carry far more power for its size than a single spur-gear pair.': 'முறுக்குவிசை நான்கு கோள் கியர் பற்களால் பகிரப்படுவதால், அதே அளவுள்ள ஒற்றை ஸ்பர் கியர் ஜோடியை விடப் பல மடங்கு அதிகச் சுமையைச் சுமக்க முடிகிறது.',
  'A hollow shaft bore can also route lubrication oil or cooling fluid in industrial drives.': 'காலி அச்சு மையத்தில் உள்ள துளை தொழிற்சாலை இயக்கங்களில் லூப்ரிகேஷன் எண்ணெய் அல்லது குளிரூட்டும் திரவத்தையும் கடத்தப் பயன்படுகிறது.',
  'Load is shared across four planet contacts, so each tooth sees roughly one quarter of the transmitted force.': 'சுமை நான்கு கோள் கியர் தொடர்புகளால் பகிரப்படுவதால், ஒவ்வொரு பல்லும் சுமார் நான்கிலொரு பங்கு விசையை மட்டும் அனுபவிக்கும்.',
  'With the sun as input and ring held stationary, the carrier turns slower than the sun in the same direction — producing speed reduction.': 'சூரிய கியர் உள்ளீடாக இருந்து வளை கியர் நிலையாக இருக்கும்போது, கேரியர் சூரிய கியரைவிட மெதுவாக அதே திசையில் சுழலும் — அதுவே வேகக் குறைப்பு!',
};

export const TA_OBJECTIVES: Record<string, string> = {
  "Distinguish the sun gear, planet gears, internal ring gear, input shaft and carrier.": "சூரிய கியர், கோள் கியர்கள், உள் ரிங் கியர், உள்ளீட்டு அச்சு மற்றும் கேரியர் ஆகியவற்றை வேறுபடுத்திக் காணுதல்.",
  "Explain how holding one member (ring) while driving the sun produces speed reduction and torque multiplication.": "ரிங் கியரை நிலையாக வைத்து சூரிய கியரை இயக்கும்போது வேகம் எப்படிக் குறைகிறது மற்றும் முறுக்குவிசை எப்படி அதிகரிக்கிறது என்பதை விளக்குதல்.",
  "Identify how a gearbox housing, flange and bearings support rotating shafts.": "கியர் பெட்டி உறை, பிளாஞ்சு மற்றும் பேரிங்குகள் சுழலும் அச்சுகளை எப்படித் தாங்குகின்றன என்பதை அடையாளம் காணுதல்.",
  'Explain how magnetic platters, spindle motor and read/write heads cooperate to store bits.':
    'காந்த தட்டுகள், ஸ்பிண்டில் மோட்டார் மற்றும் வாசிப்பு/எழுத்து ஹெடுகள் ஒன்றுசேர்ந்து தரவை எவ்வாறு சேமிக்கின்றன என்பதை விளக்குதல்.',
  'Trace how Lorentz force in the voice-coil gap positions heads over specific tracks.':
    'வாய்ஸ் காயில் இடைவெளியில் லோரென்ட்ஸ் விசை ஹெடுகளைக் குறிப்பிட்ட பாதைகளுக்கு மேல் எவ்வாறு நகர்த்துகிறது என்பதைப் பாதித்தல்.',
  'Distinguish the mechanical assembly from the controller PCB and its SATA host interface.':
    'இயந்திர உறுப்புகளையும் கட்டுப்படுத்தி PCB மற்றும் அதன் SATA கணினி இணைப்பையும் வேறுபடுத்திக் காணுதல்.',
};

export const TA_METADATA_VALUES: Record<string, string> = {
  'Computing Hardware · Electromechanics': 'கணினி வன்பொருள் · மின்-இயந்திரம்',
  'Engineering & CS diploma / undergraduate': 'பொறியியல் மற்றும் கணினி அறிவியல் மாணவர்கள்',
  'A 3.5-inch hard disk read through three orthographic plates: precision magnetic platters, nanometre-flying heads, Lorentz voice-coil positioning and the servo logic board.':
    '3.5 அங்குல ஹார்டு டிஸ்கின் மூன்று ஆர்த்தோகிராஃபிக் தோற்றங்கள்: துல்லிய காந்தத் தட்டுகள், நானோமீட்டர் உயரத்தில் பறக்கும் ஹெடுகள், லோரென்ட்ஸ் வாய்ஸ் காயில் இயக்கம் மற்றும் சர்வோ லாஜிக் போர்டு.',
  'Mechanics': 'இயந்திரம்',
  'Mechanical Drives · Epicyclic Gear Trains': 'இயந்திர இயக்கங்கள் · கோளக்கிரக கியர் அமைப்புகள்',
};

export function localizeSpecLabel(label: string, lang: Lang): string {
  return lang === 'ta' ? (TA_SPEC_LABELS[label] ?? label) : label;
}
export function localizeSpecValue(value: string, lang: Lang): string {
  return lang === 'ta' ? (TA_SPEC_VALUES[value] ?? value) : value;
}
export function localizeFact(fact: string, lang: Lang): string {
  return lang === 'ta' ? (TA_FACTS[fact] ?? fact) : fact;
}
export function localizeCategory(value: string, lang: Lang): string {
  return lang === 'ta' ? (TA_METADATA_VALUES[value] ?? value) : value;
}

export function descriptionFor(node: AssetNode, lang: Lang): string {
  if (lang === 'ta') {
    const taDesc = node.i18n?.ta?.description || node.i18n?.ta?.summary;
    if (taDesc && taDesc.trim()) return taDesc;
  }
  return node.description || node.summary;
}

export function objectivesFor(manifest: AssetManifest, steps: LessonStep[], lang: Lang): string[] {
  const authored = manifest.metadata?.learningObjectives ?? [];
  if (authored.length) {
    return authored.slice(0, 4).map((o) => pickLocalized(lang, o, TA_OBJECTIVES[o]));
  }
  return steps.slice(0, 4).map((s) => lessonText(s, 'title', lang));
}
