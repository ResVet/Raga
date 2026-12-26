// The movements the atlas can play and the muscles that take part in them.
//
// Roles follow Gray's Anatomy (42nd ed.), Moore's Clinically Oriented Anatomy (9th ed.) and Neumann's
// Kinesiology (3rd ed.): `prime` produce the movement, `assist` help, `anta` lengthen against it. A leading
// `~` marks the muscle of the other side of the body (turning the head to the right is the work of the left
// sternocleidomastoid). Ranges are those of clinical goniometry; where the anatomical position leaves no room
// for a movement it starts from the opposite one (extension of the elbow starts bent).
import type { Pose } from './skeleton';

export type JointId =
  | 'scapula' | 'shoulder' | 'elbow' | 'radioulnar' | 'wrist' | 'fingers' | 'thumb'
  | 'hip' | 'knee' | 'ankle' | 'subtalar' | 'toes'
  | 'spine' | 'neck' | 'jaw' | 'breathing' | 'larynx' | 'body';

export type MovementId =
  | 'flexion' | 'extension' | 'abduction' | 'adduction' | 'medial-rotation' | 'lateral-rotation'
  | 'horizontal-adduction' | 'horizontal-abduction'
  | 'elevation' | 'depression' | 'protraction' | 'retraction' | 'upward-rotation' | 'downward-rotation'
  | 'pronation' | 'supination' | 'radial-deviation' | 'ulnar-deviation'
  | 'intrinsic-grip' | 'opposition' | 'tailor'
  | 'dorsiflexion' | 'plantarflexion' | 'inversion' | 'eversion'
  | 'lateral-flexion' | 'rotation'
  | 'opening' | 'closing' | 'protrusion' | 'laterotrusion'
  | 'inspiration' | 'expiration'
  | 'vocal-abduction' | 'vocal-adduction' | 'vocal-tension' | 'swallowing'
  | 'walking' | 'squatting';

export interface Names {
  la: string;
  en: string;
  id: string;
}

export interface Readout {
  /** joint angle that is shown (the size, without the sign) */
  dof: keyof Pose & string;
  /** short name when more than one angle is shown */
  tag?: string;
  /** value at which the count starts */
  zero?: number;
  unit?: '°' | '%';
  /** what is shown for a value of the joint angle where that is not the angle itself */
  as?: [number, number][];
}

/** The number shown for a joint angle. */
export function reading(s: Readout, v: number): number {
  if (!s.as) return v - (s.zero ?? 0);
  let k = 1;
  while (k < s.as.length - 1 && v > s.as[k][0]) k++;
  const [a, b] = [s.as[k - 1], s.as[k]];
  return a[1] + ((b[1] - a[1]) * (v - a[0])) / (b[0] - a[0]);
}

export interface MovementDef {
  joint: JointId;
  movement: MovementId;
  /** path through pose space (tracks.ts) and the two ends, given as the value of its first readout */
  track: string;
  from: number;
  to: number;
  show: Readout[];
  prime: string[];
  assist: string[];
  anta: string[];
  /** the only bones to show; without this all of them are. The spine and the jaw would hide the larynx. */
  bones?: RegExp;
  /** direction from which the movement is best seen (right side; mirrored for the left) */
  view: [number, number, number];
  name: Names;
  /** movement of the whole trunk, neck or head: both halves of the body take part */
  both?: boolean;
  /** to one side: the picture depends on the side that is chosen */
  sided?: boolean;
  /** share of the cycle spent on the way out (0.5 unless stated) */
  out?: number;
  seconds?: number;
  /** a closed cycle that runs on instead of going there and back; the left side is half a cycle behind */
  loop?: boolean;
  /** the feet stay on the floor: only in height (walking on the spot) or also in place */
  ground?: 'height' | 'place';
  /** when a muscle works, in per cent of the cycle of its own side */
  work?: Record<string, [number, number][]>;
  /** parts of the cycle, by their beginning in per cent */
  phases?: { at: number; name: Names }[];
}

// ------------------------------------------------------------------ muscle groups
const BICEPS = ['long-head-of-biceps-brachii', 'short-head-of-biceps-brachii'];
const TRICEPS = ['long-head-of-triceps-brachii', 'lateral-head-of-triceps-brachii', 'medial-head-of-triceps-brachii'];
const DELT_A = 'acromial-part-of-deltoid-muscle';
const DELT_C = 'clavicular-part-of-deltoid-muscle';
const DELT_S = 'scapular-spinal-part-of-deltoid-muscle';
const PEC_C = 'clavicular-head-of-pectoralis-major-muscle';
const PEC_S = 'sternocostal-head-of-pectoralis-major-muscle';
const PEC_A = 'abdominal-part-of-pectoralis-major-muscle';
const PEC = [PEC_C, PEC_S, PEC_A];
const LAT = 'latissimus-dorsi-muscle';
const TRAP_D = 'descending-part-of-trapezius-muscle';
const TRAP_T = 'transverse-part-of-trapezius-muscle';
const TRAP_A = 'ascending-part-of-trapezius-muscle';
const RHOMB = ['rhomboid-major-muscle', 'rhomboid-minor-muscle'];
const PRON_TERES = ['superficial-head-of-pronator-teres', 'deep-head-of-pronator-teres'];
const FCU = ['humeral-head-of-flexor-carpi-ulnaris', 'ulnar-head-of-flexor-carpi-ulnaris'];
const ECU = ['humeral-head-of-extensor-carpi-ulnaris', 'ulnar-head-of-extensor-carpi-ulnaris'];
const ECR = ['extensor-carpi-radialis-longus', 'extensor-carpi-radialis-brevis'];
const FDS = ['humero-ulnar-head-of-flexor-digitorum-superficialis', 'radial-head-of-flexor-digitorum-superficialis'];
const FPB = ['superficial-head-of-flexor-pollicis-brevis', 'deep-head-of-flexor-pollicis-brevis'];
const ADP = ['oblique-head-of-adductor-pollicis', 'transverse-head-of-adductor-pollicis'];
const QUAD = ['rectus-femoris-muscle', 'vastus-lateralis-muscle', 'vastus-medialis-muscle', 'vastus-intermedius-muscle'];
const BF = ['long-head-of-biceps-femoris', 'short-head-of-biceps-femoris'];
const MED_HAM = ['semitendinosus-muscle', 'semimembranosus-muscle'];
const HAM = [...BF, ...MED_HAM];
const GASTRO = ['medial-head-of-gastrocnemius', 'lateral-head-of-gastrocnemius'];
const GEM = ['superior-gemellus-muscle', 'inferior-gemellus-muscle'];
const LAT_ROT_HIP = ['piriformis-muscle', 'obturator-internus', ...GEM, 'quadratus-femoris-muscle', 'obturator-externus'];
const ILIOPSOAS = ['psoas-major', 'iliacus-muscle'];
const FHB = ['medial-head-of-flexor-hallucis-brevis', 'lateral-head-of-flexor-hallucis-brevis'];
const ADH = ['oblique-head-of-adductor-hallucis', 'transverse-head-of-adductor-hallucis'];
const ERECTOR = ['iliocostalis-lumborum-muscle', 'iliocostalis-thoracis-muscle', 'longissimus-thoracis-muscle', 'spinalis-thoracis-muscle'];
const MULTIFIDUS = ['multifidus-lumborum-muscle', 'multifidus-thoracis-muscle'];
const EO = 'external-abdominal-oblique-muscle';
const IO = 'internal-abdominal-oblique-muscle';
const TA = 'transversus-abdominis-muscle';
const RA = 'rectus-abdominis-muscle';
const SCM = 'sternocleidomastoid-muscle';
const SCALENES = ['scalenus-anterior-muscle', 'scalenus-medius-muscle', 'scalenus-posterior-muscle'];
const SPLENIUS = ['splenius-capitis-muscle', 'splenius-colli-muscle'];
const NECK_BACK = ['spinalis-capitis-muscle', 'semispinalis-colli-muscle', 'longissimus-capitis-muscle'];
const SUBOCC = ['rectus-posterior-major-capitis-muscle', 'rectus-posterior-minor-capitis-muscle', 'obliquus-superior-capitis-muscle'];
const LONGUS = ['longus-colli-muscle', 'longus-capitis-muscle'];
const MASSETER = ['superficial-part-of-masseter', 'deep-part-of-masseter'];
const LPT = ['superior-head-of-lateral-pterygoid-muscle', 'inferior-head-of-lateral-pterygoid-muscle'];
const DIGASTRIC = ['anterior-belly-of-digastric-muscle', 'posterior-belly-of-digastric-muscle'];
const INFRAHYOID = ['sternohyoid-muscle', 'sternothyroid-muscle', 'omohyoid-muscle'];
const CT = ['straight-part-of-cricothyroid-muscle', 'oblique-part-of-cricothyroid-muscle'];
const TAR = ['external-part-of-thyro-arytenoid-muscle', 'thyro-epiglottic-part-of-thyro-arytenoid-muscle'];

const LARYNX = /^(thyroid|cricoid|arytenoid|corniculate)-cartilage(-[lr])?$/;

const N = (la: string, en: string, id: string): Names => ({ la, en, id });
const deg = (dof: string, zero = 0, tag?: string): Readout => ({ dof, zero, tag });

/** Turn of the shoulder blade against the angle of the arm, as it is in the skeleton (scap_up_ab in skeleton.json). */
export const BLADE: [number, number][] = [[0, 0], [30, 4], [60, 13], [90, 22], [120, 29], [150, 36], [170, 42]];

/**
 * Activity of the leg muscles over the walking cycle, simplified from the electromyograms in Perry and Burnfield,
 * Gait Analysis, 2nd ed.
 */
const WALK_WORK: Record<string, [number, number][]> = {
  'gluteus-maximus-muscle': [[94, 100], [0, 12]],
  'gluteus-medius-muscle': [[95, 100], [0, 34]],
  'gluteus-minimus-muscle': [[95, 100], [0, 34]],
  'tensor-fasciae-latae': [[2, 46]],
  ...Object.fromEntries(QUAD.slice(1).map((k) => [k, [[88, 100], [0, 17]] as [number, number][]])),
  'rectus-femoris-muscle': [[55, 67]],
  ...Object.fromEntries(ILIOPSOAS.map((k) => [k, [[58, 77]] as [number, number][]])),
  'adductor-longus': [[48, 75]],
  'adductor-magnus': [[92, 100], [0, 10]],
  ...Object.fromEntries([BF[0], ...MED_HAM].map((k) => [k, [[79, 100], [0, 8]] as [number, number][]])),
  [BF[1]]: [[63, 83]],
  'tibialis-anterior-muscle': [[56, 100], [0, 11]],
  'extensor-digitorum-longus': [[56, 100], [0, 10]],
  'extensor-hallucis-longus': [[56, 100], [0, 10]],
  ...Object.fromEntries(GASTRO.map((k) => [k, [[10, 50]] as [number, number][]])),
  'soleus-muscle': [[7, 53]],
  'tibialis-posterior-muscle': [[2, 50]],
  'fibularis-longus-muscle': [[18, 51]],
  'fibularis-brevis-muscle': [[18, 51]],
  'flexor-hallucis-longus': [[24, 54]],
  'flexor-digitorum-longus': [[14, 54]],
};

/** Every movement, joint by joint, in the order in which the Motion panel lists them. */
export const MOVEMENTS: MovementDef[] = [
  // ---------------------------------------------------------------- shoulder girdle
  { joint: 'scapula', movement: 'elevation', track: 'gi-el', from: 0, to: 27, show: [deg('gird.el')], view: [-0.35, 0.15, -1],
    prime: [TRAP_D, 'levator-scapulae'], assist: RHOMB, anta: [TRAP_A, 'pectoralis-minor-muscle', 'subclavius-muscle'], name: N('Elevatio scapulae', 'Elevation', 'Elevasi') },
  { joint: 'scapula', movement: 'depression', track: 'gi-el', from: 0, to: -9, show: [deg('gird.el')], view: [-0.35, 0.15, -1],
    prime: [TRAP_A, 'pectoralis-minor-muscle'], assist: ['subclavius-muscle', LAT], anta: [TRAP_D, 'levator-scapulae'], name: N('Depressio scapulae', 'Depression', 'Depresi') },
  { joint: 'scapula', movement: 'protraction', track: 'gi-pro', from: 0, to: 24, show: [deg('gird.pro')], view: [-0.75, 0.45, -0.75],
    prime: ['serratus-anterior-muscle'], assist: ['pectoralis-minor-muscle'], anta: [TRAP_T, ...RHOMB], name: N('Protractio scapulae', 'Protraction', 'Protraksi') },
  { joint: 'scapula', movement: 'retraction', track: 'gi-pro', from: 0, to: -14, show: [deg('gird.pro')], view: [-0.35, 0.3, -1],
    prime: [TRAP_T, ...RHOMB], assist: [TRAP_A, TRAP_D], anta: ['serratus-anterior-muscle', 'pectoralis-minor-muscle'], name: N('Retractio scapulae', 'Retraction', 'Retraksi') },
  { joint: 'scapula', movement: 'upward-rotation', track: 'sh-abd', from: 0, to: 165, show: [{ dof: 'sh.abd', as: BLADE }], view: [-0.45, 0.1, -1],
    prime: ['serratus-anterior-muscle', TRAP_A, TRAP_D], assist: [TRAP_T], anta: ['levator-scapulae', ...RHOMB, 'pectoralis-minor-muscle'], name: N('Rotatio superior scapulae', 'Upward rotation', 'Rotasi ke atas') },
  { joint: 'scapula', movement: 'downward-rotation', track: 'sh-abd', from: 165, to: 0, show: [{ dof: 'sh.abd', as: BLADE }], view: [-0.45, 0.1, -1],
    prime: ['levator-scapulae', ...RHOMB, 'pectoralis-minor-muscle'], assist: [LAT], anta: ['serratus-anterior-muscle', TRAP_A, TRAP_D], name: N('Rotatio inferior scapulae', 'Downward rotation', 'Rotasi ke bawah') },

  // ---------------------------------------------------------------- shoulder
  { joint: 'shoulder', movement: 'flexion', track: 'sh-flex', from: 0, to: 165, show: [deg('sh.flex')], view: [-1, 0.12, 0.55],
    prime: [DELT_C, PEC_C], assist: ['coracobrachialis-muscle', ...BICEPS, 'serratus-anterior-muscle', TRAP_D, TRAP_A], anta: [DELT_S, LAT, 'teres-major-muscle', TRICEPS[0]], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'shoulder', movement: 'extension', track: 'sh-flex', from: 0, to: -50, show: [deg('sh.flex')], view: [-1, 0.12, -0.45],
    prime: [LAT, 'teres-major-muscle', DELT_S], assist: [TRICEPS[0]], anta: [DELT_C, PEC_C, 'coracobrachialis-muscle', ...BICEPS], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'shoulder', movement: 'abduction', track: 'sh-abd', from: 0, to: 165, show: [deg('sh.abd')], view: [-0.35, 0.1, -1],
    prime: [DELT_A, 'supraspinatus-muscle'], assist: ['serratus-anterior-muscle', TRAP_D, TRAP_A], anta: [...PEC, LAT, 'teres-major-muscle'], name: N('Abductio', 'Abduction', 'Abduksi') },
  { joint: 'shoulder', movement: 'adduction', track: 'sh-abd', from: 100, to: -4, show: [deg('sh.abd')], view: [-0.3, 0.1, 1],
    prime: [...PEC, LAT, 'teres-major-muscle'], assist: ['coracobrachialis-muscle', TRICEPS[0]], anta: [DELT_A, 'supraspinatus-muscle'], name: N('Adductio', 'Adduction', 'Adduksi') },
  { joint: 'shoulder', movement: 'medial-rotation', track: 'sh-rot', from: 0, to: 70, show: [deg('sh.rot')], view: [-0.6, 0.45, 1],
    prime: ['subscapularis-muscle'], assist: ['teres-major-muscle', LAT, ...PEC, DELT_C], anta: ['infraspinatus-muscle', 'teres-minor-muscle', DELT_S], name: N('Rotatio medialis', 'Medial rotation', 'Rotasi medial') },
  { joint: 'shoulder', movement: 'lateral-rotation', track: 'sh-rot', from: 0, to: -60, show: [deg('sh.rot')], view: [-0.7, 0.3, -1],
    prime: ['infraspinatus-muscle', 'teres-minor-muscle'], assist: [DELT_S], anta: ['subscapularis-muscle', 'teres-major-muscle', LAT, ...PEC], name: N('Rotatio lateralis', 'Lateral rotation', 'Rotasi lateral') },
  { joint: 'shoulder', movement: 'horizontal-adduction', track: 'sh-hor', from: -20, to: 112, show: [deg('sh.hor')], view: [-0.5, 0.75, 1],
    prime: [PEC_S, PEC_C, DELT_C], assist: ['coracobrachialis-muscle', 'serratus-anterior-muscle'], anta: [DELT_S, 'infraspinatus-muscle', 'teres-minor-muscle', TRAP_T, ...RHOMB], name: N('Adductio horizontalis', 'Horizontal adduction', 'Adduksi horizontal') },
  { joint: 'shoulder', movement: 'horizontal-abduction', track: 'sh-hor', from: 60, to: -32, show: [deg('sh.hor')], view: [-0.4, 0.5, -1],
    prime: [DELT_S, 'infraspinatus-muscle', 'teres-minor-muscle'], assist: [TRAP_T, ...RHOMB], anta: [PEC_S, PEC_C, DELT_C], name: N('Abductio horizontalis', 'Horizontal abduction', 'Abduksi horizontal') },

  // ---------------------------------------------------------------- elbow and forearm
  { joint: 'elbow', movement: 'flexion', track: 'el-flex', from: 0, to: 140, show: [deg('el.flex')], view: [-0.85, 0.1, 0.8],
    prime: ['brachialis-muscle', ...BICEPS], assist: ['brachioradialis-muscle', ...PRON_TERES], anta: [...TRICEPS, 'anconeus-muscle'], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'elbow', movement: 'extension', track: 'el-flex', from: 130, to: 0, show: [deg('el.flex')], view: [-1, 0.1, -0.55],
    prime: TRICEPS, assist: ['anconeus-muscle'], anta: ['brachialis-muscle', ...BICEPS, 'brachioradialis-muscle'], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'radioulnar', movement: 'pronation', track: 'ra-pro', from: 0, to: 150, show: [deg('ra.pro')], view: [-0.55, 0.75, 1],
    prime: ['pronator-quadratus', ...PRON_TERES], assist: ['flexor-carpi-radialis'], anta: ['supinator', ...BICEPS], name: N('Pronatio', 'Pronation', 'Pronasi') },
  { joint: 'radioulnar', movement: 'supination', track: 'ra-pro', from: 150, to: 0, show: [deg('ra.pro')], view: [-0.8, 0.6, 0.8],
    prime: ['supinator', ...BICEPS], assist: ['brachioradialis-muscle'], anta: ['pronator-quadratus', ...PRON_TERES], name: N('Supinatio', 'Supination', 'Supinasi') },

  // ---------------------------------------------------------------- wrist
  { joint: 'wrist', movement: 'flexion', track: 'wr-flex', from: 0, to: 75, show: [deg('wr.flex')], view: [-0.75, 0.1, 1],
    prime: ['flexor-carpi-radialis', ...FCU], assist: ['palmaris-longus-muscle', ...FDS, 'flexor-digitorum-profundus'], anta: [...ECR, ...ECU, 'extensor-digitorum'], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'wrist', movement: 'extension', track: 'wr-flex', from: 0, to: -65, show: [deg('wr.flex')], view: [-1, 0.1, -0.7],
    prime: [...ECR, ...ECU], assist: ['extensor-digitorum', 'extensor-indicis', 'extensor-digiti-minimi'], anta: ['flexor-carpi-radialis', ...FCU, 'palmaris-longus-muscle', ...FDS], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'wrist', movement: 'radial-deviation', track: 'wr-dev', from: 0, to: 20, show: [deg('wr.dev')], view: [-0.2, 0.05, 1],
    prime: ['flexor-carpi-radialis', ...ECR], assist: ['abductor-pollicis-longus', 'extensor-pollicis-brevis'], anta: [...FCU, ...ECU], name: N('Abductio radialis', 'Radial deviation', 'Deviasi radial') },
  { joint: 'wrist', movement: 'ulnar-deviation', track: 'wr-dev', from: 0, to: -30, show: [deg('wr.dev')], view: [-0.2, 0.05, 1],
    prime: [...FCU, ...ECU], assist: [], anta: ['flexor-carpi-radialis', ...ECR, 'abductor-pollicis-longus'], name: N('Adductio ulnaris', 'Ulnar deviation', 'Deviasi ulnar') },

  // ---------------------------------------------------------------- fingers and thumb
  { joint: 'fingers', movement: 'flexion', track: 'fi-flex', from: 0, to: 82, show: [deg('fi.mcp', 0, 'MCP'), deg('fi.pip', 0, 'PIP'), deg('fi.dip', 0, 'DIP')], view: [0.35, 0.05, 1],
    prime: ['flexor-digitorum-profundus', ...FDS], assist: ['lumbrical-muscles-of-hand', 'dorsal-interossei-muscles-of-hand', 'palmar-interossei-muscles', 'flexor-digiti-minimi-of-hand'], anta: ['extensor-digitorum', 'extensor-indicis', 'extensor-digiti-minimi'], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'fingers', movement: 'extension', track: 'fi-flex', from: 70, to: -22, show: [deg('fi.mcp', 0, 'MCP'), deg('fi.pip', 0, 'PIP'), deg('fi.dip', 0, 'DIP')], view: [-1, 0.1, -0.75],
    prime: ['extensor-digitorum'], assist: ['extensor-indicis', 'extensor-digiti-minimi'], anta: ['flexor-digitorum-profundus', ...FDS], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'fingers', movement: 'abduction', track: 'fi-abd', from: 0, to: 17, show: [deg('fi.abd')], view: [-0.75, 0.05, -1],
    prime: ['dorsal-interossei-muscles-of-hand', 'abductor-digiti-minimi-of-hand'], assist: [], anta: ['palmar-interossei-muscles'], name: N('Abductio', 'Abduction', 'Abduksi') },
  { joint: 'fingers', movement: 'adduction', track: 'fi-abd', from: 15, to: -7, show: [deg('fi.abd')], view: [0.2, 0.05, 1],
    prime: ['palmar-interossei-muscles'], assist: [], anta: ['dorsal-interossei-muscles-of-hand', 'abductor-digiti-minimi-of-hand'], name: N('Adductio', 'Adduction', 'Adduksi') },
  { joint: 'fingers', movement: 'intrinsic-grip', track: 'fi-lumb', from: -8, to: 72, show: [deg('fi.mcp', 0, 'MCP'), deg('fi.pip', 0, 'PIP')], view: [0.85, 0.05, 0.75],
    prime: ['lumbrical-muscles-of-hand', 'dorsal-interossei-muscles-of-hand', 'palmar-interossei-muscles'], assist: ['flexor-digiti-minimi-of-hand'], anta: ['extensor-digitorum'], name: N('Flexio metacarpophalangea, extensio interphalangea', 'Lumbrical grip', 'Posisi lumbrikal') },
  { joint: 'thumb', movement: 'flexion', track: 'th-flex', from: 0, to: 72, show: [deg('th.ip', 0, 'IP'), deg('th.mcp', 0, 'MCP')], view: [0, 0.05, 1],
    prime: ['flexor-pollicis-longus', ...FPB], assist: ['opponens-pollicis-muscle'], anta: ['extensor-pollicis-longus', 'extensor-pollicis-brevis'], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'thumb', movement: 'extension', track: 'th-flex', from: 45, to: -12, show: [deg('th.ip', 0, 'IP'), deg('th.mcp', 0, 'MCP')], view: [-1, 0.1, 0.15],
    prime: ['extensor-pollicis-longus', 'extensor-pollicis-brevis'], assist: ['abductor-pollicis-longus'], anta: ['flexor-pollicis-longus', ...FPB], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'thumb', movement: 'abduction', track: 'th-abd', from: 0, to: 48, show: [deg('th.abd')], view: [-1, 0.05, 0.55],
    prime: ['abductor-pollicis-longus', 'abductor-pollicis-brevis'], assist: [], anta: ADP, name: N('Abductio', 'Abduction', 'Abduksi') },
  { joint: 'thumb', movement: 'adduction', track: 'th-abd', from: 45, to: -6, show: [deg('th.abd')], view: [-0.35, 0.05, 1],
    prime: ADP, assist: [], anta: ['abductor-pollicis-longus', 'abductor-pollicis-brevis'], name: N('Adductio', 'Adduction', 'Adduksi') },
  { joint: 'thumb', movement: 'opposition', track: 'th-opp', from: 0, to: 62, show: [deg('th.opp')], view: [0.1, -0.05, 1],
    prime: ['opponens-pollicis-muscle'], assist: ['abductor-pollicis-brevis', ...FPB, 'opponens-digiti-minimi-muscle-of-hand'], anta: ['extensor-pollicis-longus', 'extensor-pollicis-brevis'], name: N('Oppositio', 'Opposition', 'Oposisi') },

  // ---------------------------------------------------------------- hip and knee
  { joint: 'hip', movement: 'flexion', track: 'hp-flex', from: 0, to: 115, show: [deg('hip.flex')], view: [-1, 0.12, 0.7],
    prime: ILIOPSOAS, assist: ['rectus-femoris-muscle', 'sartorius-muscle', 'tensor-fasciae-latae', 'pectineus-muscle'], anta: ['gluteus-maximus-muscle', HAM[0], ...MED_HAM], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'hip', movement: 'extension', track: 'hp-flex', from: 0, to: -22, show: [deg('hip.flex')], view: [-1, 0.12, -0.75],
    prime: ['gluteus-maximus-muscle'], assist: [HAM[0], ...MED_HAM, 'adductor-magnus'], anta: [...ILIOPSOAS, 'rectus-femoris-muscle'], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'hip', movement: 'abduction', track: 'hp-abd', from: 0, to: 45, show: [deg('hip.abd')], view: [-0.6, 0.12, -1],
    prime: ['gluteus-medius-muscle', 'gluteus-minimus-muscle'], assist: ['tensor-fasciae-latae'], anta: ['adductor-longus', 'adductor-brevis', 'adductor-magnus', 'adductor-minimus', 'gracilis-muscle', 'pectineus-muscle'], name: N('Abductio', 'Abduction', 'Abduksi') },
  { joint: 'hip', movement: 'adduction', track: 'hp-abd', from: 38, to: -24, show: [deg('hip.abd')], view: [0.3, 0.1, 1],
    prime: ['adductor-longus', 'adductor-brevis', 'adductor-magnus'], assist: ['adductor-minimus', 'pectineus-muscle', 'gracilis-muscle'], anta: ['gluteus-medius-muscle', 'gluteus-minimus-muscle', 'tensor-fasciae-latae'], name: N('Adductio', 'Adduction', 'Adduksi') },
  { joint: 'hip', movement: 'medial-rotation', track: 'hp-rot', from: 0, to: 38, show: [deg('hip.rot')], view: [-1, 0.2, 0.7],
    prime: ['gluteus-minimus-muscle', 'gluteus-medius-muscle', 'tensor-fasciae-latae'], assist: [], anta: LAT_ROT_HIP, name: N('Rotatio medialis', 'Medial rotation', 'Rotasi medial') },
  { joint: 'hip', movement: 'lateral-rotation', track: 'hp-rot', from: 0, to: -40, show: [deg('hip.rot')], view: [-0.45, 0.15, -1],
    prime: LAT_ROT_HIP, assist: ['gluteus-maximus-muscle', 'sartorius-muscle'], anta: ['gluteus-minimus-muscle', 'tensor-fasciae-latae'], name: N('Rotatio lateralis', 'Lateral rotation', 'Rotasi lateral') },
  { joint: 'hip', movement: 'tailor', track: 'hp-tailor', from: 0, to: 50, show: [deg('hip.flex', 0, 'flex'), deg('hip.abd', 0, 'abd'), deg('kn.flex', 0, 'genu')], view: [-0.6, 0.2, 1],
    prime: ['sartorius-muscle'], assist: [...ILIOPSOAS, 'gracilis-muscle'], anta: ['adductor-magnus'], name: N('Positio sartorii', "Tailor's position", 'Posisi bersila') },
  { joint: 'knee', movement: 'flexion', track: 'kn-flex', from: 0, to: 135, show: [deg('kn.flex')], view: [-1, 0.05, -0.7],
    prime: HAM, assist: ['gracilis-muscle', 'sartorius-muscle', ...GASTRO, 'popliteus-muscle'], anta: QUAD, name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'knee', movement: 'extension', track: 'kn-flex', from: 110, to: 0, show: [deg('kn.flex')], view: [-1, 0.05, 0.75],
    prime: QUAD, assist: ['tensor-fasciae-latae'], anta: [...HAM, ...GASTRO], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'knee', movement: 'medial-rotation', track: 'kn-rot', from: 0, to: 28, show: [deg('kn.rot')], view: [1, 0.1, -0.35],
    prime: MED_HAM, assist: ['popliteus-muscle', 'gracilis-muscle', 'sartorius-muscle'], anta: BF, name: N('Rotatio medialis', 'Medial rotation', 'Rotasi medial') },
  { joint: 'knee', movement: 'lateral-rotation', track: 'kn-rot', from: 0, to: -38, show: [deg('kn.rot')], view: [-1, 0.1, -0.45],
    prime: BF, assist: [], anta: [...MED_HAM, 'popliteus-muscle'], name: N('Rotatio lateralis', 'Lateral rotation', 'Rotasi lateral') },

  // ---------------------------------------------------------------- ankle, foot and toes
  { joint: 'ankle', movement: 'dorsiflexion', track: 'an-flex', from: -12, to: 22, show: [deg('an.flex')], view: [-0.85, 0.1, 0.8],
    prime: ['tibialis-anterior-muscle'], assist: ['extensor-hallucis-longus', 'extensor-digitorum-longus', 'fibularis-tertius-muscle'], anta: [...GASTRO, 'soleus-muscle'], name: N('Dorsiflexio', 'Dorsiflexion', 'Dorsofleksi') },
  { joint: 'ankle', movement: 'plantarflexion', track: 'an-flex', from: 8, to: -48, show: [deg('an.flex')], view: [-0.9, 0.08, -0.75],
    prime: [...GASTRO, 'soleus-muscle'], assist: ['plantaris-muscle', 'fibularis-longus-muscle', 'fibularis-brevis-muscle', 'tibialis-posterior-muscle', 'flexor-hallucis-longus', 'flexor-digitorum-longus'], anta: ['tibialis-anterior-muscle', 'extensor-digitorum-longus', 'extensor-hallucis-longus'], name: N('Flexio plantaris', 'Plantar flexion', 'Plantarfleksi') },
  { joint: 'subtalar', movement: 'inversion', track: 'st-inv', from: 0, to: 32, show: [deg('st.inv')], view: [0.65, 0.15, 1],
    prime: ['tibialis-posterior-muscle', 'tibialis-anterior-muscle'], assist: ['flexor-hallucis-longus', 'flexor-digitorum-longus'], anta: ['fibularis-longus-muscle', 'fibularis-brevis-muscle'], name: N('Inversio', 'Inversion', 'Inversi') },
  { joint: 'subtalar', movement: 'eversion', track: 'st-inv', from: 0, to: -18, show: [deg('st.inv')], view: [-1, 0.12, 0.35],
    prime: ['fibularis-longus-muscle', 'fibularis-brevis-muscle'], assist: ['fibularis-tertius-muscle', 'extensor-digitorum-longus'], anta: ['tibialis-posterior-muscle', 'tibialis-anterior-muscle'], name: N('Eversio', 'Eversion', 'Eversi') },
  { joint: 'toes', movement: 'flexion', track: 'to-flex', from: 0, to: 42, show: [deg('to.pip', 0, 'PIP'), deg('to.mtp', 0, 'MTP')], view: [0.75, 0.1, 0.7],
    prime: ['flexor-digitorum-longus', 'flexor-hallucis-longus'], assist: ['flexor-digitorum-brevis', ...FHB, 'flexor-digiti-minimi-of-foot', 'lumbrical-muscles-of-foot', 'quadratus-plantae-muscle'], anta: ['extensor-digitorum-longus', 'extensor-hallucis-longus', 'extensor-digitorum-brevis'], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'toes', movement: 'extension', track: 'to-flex', from: 0, to: -48, show: [deg('to.mtp', 0, 'MTP')], view: [-0.8, 0.5, 0.75],
    prime: ['extensor-digitorum-longus', 'extensor-hallucis-longus'], assist: ['extensor-digitorum-brevis', 'extensor-hallucis-brevis'], anta: ['flexor-digitorum-longus', 'flexor-hallucis-longus', 'flexor-digitorum-brevis'], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'toes', movement: 'abduction', track: 'to-abd', from: 0, to: 12, show: [deg('to.abd')], view: [0.15, 0.9, 0.45],
    prime: ['abductor-hallucis', 'dorsal-interossei-muscles-of-foot', 'abductor-digiti-minimi-of-foot'], assist: [], anta: [...ADH, 'plantar-interossei-muscles'], name: N('Abductio', 'Abduction', 'Abduksi') },
  { joint: 'toes', movement: 'adduction', track: 'to-abd', from: 11, to: -4, show: [deg('to.abd')], view: [0.15, -0.85, 0.5],
    prime: [...ADH, 'plantar-interossei-muscles'], assist: [], anta: ['abductor-hallucis', 'dorsal-interossei-muscles-of-foot', 'abductor-digiti-minimi-of-foot'], name: N('Adductio', 'Adduction', 'Adduksi') },

  // ---------------------------------------------------------------- trunk
  { joint: 'spine', movement: 'flexion', track: 'sp-flex', from: 0, to: 50, show: [deg('lum.flex', 0, 'L'), deg('tho.flex', 0, 'T')], view: [-1, 0.1, 0.5], both: true, seconds: 5,
    prime: [RA], assist: [EO, IO, 'psoas-major'], anta: [...ERECTOR, ...MULTIFIDUS, 'quadratus-lumborum-muscle'], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'spine', movement: 'extension', track: 'sp-flex', from: 0, to: -24, show: [deg('lum.flex', 0, 'L'), deg('tho.flex', 0, 'T')], view: [-0.9, 0.15, -0.8], both: true, seconds: 4.5,
    prime: ERECTOR, assist: [...MULTIFIDUS, 'semispinalis-thoracis-muscle', 'quadratus-lumborum-muscle'], anta: [RA, EO, IO], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'spine', movement: 'lateral-flexion', track: 'sp-lat', from: 0, to: 20, show: [deg('lum.lat', 0, 'L'), deg('tho.lat', 0, 'T')], view: [0, 0.05, -1], both: true, sided: true, seconds: 4.5,
    prime: ['quadratus-lumborum-muscle', EO, IO], assist: ['iliocostalis-lumborum-muscle', 'iliocostalis-thoracis-muscle', 'longissimus-thoracis-muscle'], anta: ['~quadratus-lumborum-muscle', `~${EO}`, `~${IO}`, '~iliocostalis-lumborum-muscle'], name: N('Flexio lateralis', 'Lateral flexion', 'Fleksi lateral') },
  { joint: 'spine', movement: 'rotation', track: 'sp-rot', from: 0, to: 32, show: [deg('tho.rot', 0, 'T'), deg('lum.rot', 0, 'L')], view: [0, 0.25, 1], both: true, sided: true, seconds: 4.5,
    prime: [IO, `~${EO}`], assist: ['~multifidus-thoracis-muscle', '~multifidus-lumborum-muscle', '~rotatores', '~semispinalis-thoracis-muscle'], anta: [EO, `~${IO}`], name: N('Rotatio', 'Rotation', 'Rotasi') },

  // ---------------------------------------------------------------- neck
  { joint: 'neck', movement: 'flexion', track: 'ne-flex', from: 0, to: 48, show: [deg('cer.flex')], view: [-1, 0.1, 0.5], both: true, seconds: 4,
    prime: [SCM, ...LONGUS], assist: ['scalenus-anterior-muscle', 'rectus-anterior-capitis-muscle'], anta: [...SPLENIUS, ...NECK_BACK, ...SUBOCC, TRAP_D], name: N('Flexio', 'Flexion', 'Fleksi') },
  { joint: 'neck', movement: 'extension', track: 'ne-flex', from: 0, to: -60, show: [deg('cer.flex')], view: [-0.9, 0.12, -0.8], both: true, seconds: 4,
    prime: [...SPLENIUS, ...NECK_BACK], assist: [TRAP_D, ...SUBOCC], anta: [...LONGUS, SCM, ...INFRAHYOID], name: N('Extensio', 'Extension', 'Ekstensi') },
  { joint: 'neck', movement: 'lateral-flexion', track: 'ne-lat', from: 0, to: 42, show: [deg('cer.lat')], view: [0, 0.05, 1], both: true, sided: true, seconds: 4,
    prime: [SCM, ...SCALENES], assist: [...SPLENIUS, TRAP_D, 'levator-scapulae'], anta: [`~${SCM}`, ...SCALENES.map((s) => `~${s}`), `~${TRAP_D}`], name: N('Flexio lateralis', 'Lateral flexion', 'Fleksi lateral') },
  { joint: 'neck', movement: 'rotation', track: 'ne-rot', from: 0, to: 74, show: [deg('cer.rot')], view: [0.25, 0.12, 1], both: true, sided: true, seconds: 4,
    prime: [`~${SCM}`, 'splenius-capitis-muscle', 'obliquus-inferior-capitis-muscle'], assist: ['splenius-colli-muscle', 'rectus-posterior-major-capitis-muscle', 'longissimus-capitis-muscle'], anta: [SCM, '~splenius-capitis-muscle', '~obliquus-inferior-capitis-muscle'], name: N('Rotatio', 'Rotation', 'Rotasi') },

  // ---------------------------------------------------------------- jaw
  { joint: 'jaw', movement: 'opening', track: 'jw-open', from: 0, to: 30, show: [deg('jaw.open')], view: [-1, 0.02, 0.5], both: true,
    prime: [LPT[1], 'anterior-belly-of-digastric-muscle'], assist: ['mylohyoid-muscle', 'geniohyoid-muscle', 'posterior-belly-of-digastric-muscle'], anta: [...MASSETER, 'temporalis-muscle', 'medial-pterygoid-muscle'], name: N('Depressio mandibulae', 'Opening', 'Membuka') },
  { joint: 'jaw', movement: 'closing', track: 'jw-open', from: 28, to: 0, show: [deg('jaw.open')], view: [-1, 0.02, 0.5], both: true,
    prime: [...MASSETER, 'temporalis-muscle', 'medial-pterygoid-muscle'], assist: [], anta: [LPT[1], ...DIGASTRIC], name: N('Elevatio mandibulae', 'Closing', 'Menutup') },
  { joint: 'jaw', movement: 'protrusion', track: 'jw-pro', from: 0, to: 1, show: [{ dof: 'jaw.pro', unit: '%' }], view: [-1, 0.02, 0.4], both: true,
    prime: LPT, assist: ['medial-pterygoid-muscle', MASSETER[0]], anta: ['temporalis-muscle'], name: N('Protrusio mandibulae', 'Protrusion', 'Protrusi') },
  { joint: 'jaw', movement: 'laterotrusion', track: 'jw-lat', from: 0, to: 1, show: [{ dof: 'jaw.lat', unit: '%' }], view: [0.1, 0, 1], both: true, sided: true,
    prime: [...LPT.map((s) => `~${s}`), '~medial-pterygoid-muscle'], assist: ['temporalis-muscle'], anta: [], name: N('Laterotrusio', 'Lateral movement', 'Gerak ke samping') },

  // ---------------------------------------------------------------- breathing
  { joint: 'breathing', movement: 'inspiration', track: 'br', from: 0, to: 1, show: [{ dof: 'breath', unit: '%' }], view: [-0.55, 0.1, 1], both: true, seconds: 5, out: 0.42,
    prime: ['diaphragm', 'external-intercostal-muscles'], assist: [...SCALENES, SCM, 'levatores-longi-costarum', 'serratus-posterior-superior-muscle'], anta: [RA, EO, IO, TA], name: N('Inspiratio', 'Breathing in', 'Inspirasi') },
  { joint: 'breathing', movement: 'expiration', track: 'br', from: 1, to: 0, show: [{ dof: 'breath', unit: '%' }], view: [-0.55, 0.1, 1], both: true, seconds: 5, out: 0.42,
    prime: ['internal-intercostal-muscles', RA, EO, IO, TA], assist: ['innermost-intercostal-muscles', 'transversus-thoracis-muscle'], anta: ['diaphragm', 'external-intercostal-muscles'], name: N('Exspiratio', 'Forced breathing out', 'Ekspirasi paksa') },

  // ---------------------------------------------------------------- larynx
  { joint: 'larynx', movement: 'vocal-abduction', track: 'la-abd', from: 0, to: 26, show: [deg('lar.abd')], view: [-0.25, 0.75, -1], both: true, bones: LARYNX,
    prime: ['posterior-crico-arytenoid-muscle'], assist: [], anta: ['lateral-crico-arytenoid-muscle', 'transverse-arytenoid-muscle'], name: N('Abductio plicarum vocalium', 'Opening the glottis', 'Membuka glotis') },
  { joint: 'larynx', movement: 'vocal-adduction', track: 'la-abd', from: 14, to: -12, show: [deg('lar.abd')], view: [-0.25, 0.75, -1], both: true, bones: LARYNX,
    prime: ['lateral-crico-arytenoid-muscle', 'transverse-arytenoid-muscle'], assist: ['ary-epiglottic-part-of-oblique-arytenoid-muscle', ...TAR], anta: ['posterior-crico-arytenoid-muscle'], name: N('Adductio plicarum vocalium', 'Closing the glottis', 'Menutup glotis') },
  { joint: 'larynx', movement: 'vocal-tension', track: 'la-tilt', from: 0, to: 12, show: [deg('lar.tilt')], view: [-1, 0.1, 0.8], both: true, bones: LARYNX,
    prime: CT, assist: [], anta: TAR, name: N('Tensio plicarum vocalium', 'Tensing the vocal folds', 'Menegangkan plika vokalis') },
  { joint: 'larynx', movement: 'swallowing', track: 'la-swallow', from: 0, to: 1, show: [{ dof: 'swallow', unit: '%' }], view: [-1, 0.05, 0.7], both: true, seconds: 2.4,
    prime: ['mylohyoid-muscle', ...DIGASTRIC, 'stylohyoid-muscle', 'geniohyoid-muscle', 'thyrohyoid-muscle'], assist: ['stylopharyngeus-muscle', 'palatopharyngeus-muscle'], anta: INFRAHYOID, name: N('Elevatio laryngis', 'Swallowing', 'Menelan') },

  // ---------------------------------------------------------------- everyday movements
  { joint: 'body', movement: 'walking', track: 'fx-walk', from: 0, to: 1, show: [deg('hip.flex', 0, 'coxa'), deg('kn.flex', 0, 'genu'), deg('an.flex', 0, 'talus')], view: [-1, 0.06, 0.62], both: true, loop: true, ground: 'height', seconds: 2.4,
    prime: Object.keys(WALK_WORK), assist: [], anta: [], work: WALK_WORK, name: N('Ambulatio', 'Walking', 'Berjalan'),
    phases: [
      { at: 0, name: N('Tactus initialis', 'Initial contact', 'Kontak awal') },
      { at: 2, name: N('Responsio oneris', 'Loading response', 'Penerimaan beban') },
      { at: 12, name: N('Statio media', 'Mid stance', 'Tumpuan tengah') },
      { at: 31, name: N('Statio terminalis', 'Terminal stance', 'Tumpuan akhir') },
      { at: 50, name: N('Prae-oscillatio', 'Pre-swing', 'Praayun') },
      { at: 62, name: N('Oscillatio initialis', 'Initial swing', 'Ayunan awal') },
      { at: 75, name: N('Oscillatio media', 'Mid swing', 'Ayunan tengah') },
      { at: 87, name: N('Oscillatio terminalis', 'Terminal swing', 'Ayunan akhir') },
    ] },
  { joint: 'body', movement: 'squatting', track: 'fx-squat', from: 0, to: 115, show: [deg('kn.flex', 0, 'genu'), deg('hip.flex', 0, 'coxa'), deg('an.flex', 0, 'talus')], view: [-1, 0.08, 0.62], both: true, ground: 'place', seconds: 4,
    prime: [...QUAD, 'gluteus-maximus-muscle'], assist: ['adductor-magnus', HAM[0], ...MED_HAM, 'soleus-muscle', ...ERECTOR], anta: [], name: N('Genua flectere', 'Squat', 'Jongkok') },
];

export const JOINT_NAMES: Record<JointId, Names> = {
  scapula: N('Cingulum pectorale', 'Shoulder girdle', 'Gelang bahu'),
  shoulder: N('Articulatio humeri', 'Shoulder joint', 'Sendi bahu'),
  elbow: N('Articulatio cubiti', 'Elbow joint', 'Sendi siku'),
  radioulnar: N('Articulationes radioulnares', 'Radioulnar joints', 'Sendi radioulnar'),
  wrist: N('Articulatio radiocarpalis', 'Wrist joint', 'Sendi pergelangan tangan'),
  fingers: N('Digiti manus II-V', 'Fingers', 'Jari tangan'),
  thumb: N('Pollex', 'Thumb', 'Ibu jari'),
  hip: N('Articulatio coxae', 'Hip joint', 'Sendi panggul'),
  knee: N('Articulatio genus', 'Knee joint', 'Sendi lutut'),
  ankle: N('Articulatio talocruralis', 'Ankle joint', 'Sendi pergelangan kaki'),
  subtalar: N('Articulatio subtalaris', 'Subtalar joint', 'Sendi subtalar'),
  toes: N('Digiti pedis', 'Toes', 'Jari kaki'),
  spine: N('Columna vertebralis', 'Spine', 'Tulang belakang'),
  neck: N('Columna cervicalis', 'Neck', 'Leher'),
  jaw: N('Articulatio temporomandibularis', 'Jaw joint', 'Sendi rahang'),
  breathing: N('Respiratio', 'Breathing', 'Pernapasan'),
  larynx: N('Larynx', 'Larynx', 'Laring'),
  body: N('Corpus totum', 'Whole body', 'Seluruh tubuh'),
};

/** Groups of the Motion panel. */
export const JOINT_GROUPS: { id: string; en: string; idn: string; joints: JointId[] }[] = [
  { id: 'upper', en: 'Upper limb', idn: 'Ekstremitas atas', joints: ['scapula', 'shoulder', 'elbow', 'radioulnar', 'wrist', 'fingers', 'thumb'] },
  { id: 'lower', en: 'Lower limb', idn: 'Ekstremitas bawah', joints: ['hip', 'knee', 'ankle', 'subtalar', 'toes'] },
  { id: 'trunk', en: 'Trunk and breathing', idn: 'Badan dan napas', joints: ['spine', 'breathing'] },
  { id: 'head', en: 'Head and neck', idn: 'Kepala dan leher', joints: ['neck', 'jaw', 'larynx'] },
  { id: 'body', en: 'Everyday movements', idn: 'Gerakan sehari-hari', joints: ['body'] },
];

export interface MuscleEntry {
  /** structure keys that make up the muscle (default: the key itself) */
  parts?: string[];
  /** movements in which the muscle is shown, most typical first: "joint:movement" or "joint:movement@limit" */
  clips: string[];
}

const E = (parts: string[] | null, ...clips: string[]): MuscleEntry => (parts ? { parts, clips } : { clips });
const each = (keys: string[], ...clips: string[]) => Object.fromEntries(keys.map((k) => [k, E(null, ...clips)]));

/** Concept key -> what the muscle does. Keys may be a muscle, a muscle group or one head or part. */
export const MUSCLES: Record<string, MuscleEntry> = {
  // shoulder girdle
  'trapezius-muscle': E([TRAP_D, TRAP_T, TRAP_A], 'scapula:upward-rotation', 'scapula:elevation', 'scapula:retraction'),
  [TRAP_D]: E(null, 'scapula:elevation', 'scapula:upward-rotation', 'neck:extension'),
  [TRAP_T]: E(null, 'scapula:retraction'),
  [TRAP_A]: E(null, 'scapula:upward-rotation', 'scapula:depression'),
  'levator-scapulae': E(null, 'scapula:elevation', 'scapula:downward-rotation'),
  ...each(RHOMB, 'scapula:retraction', 'scapula:downward-rotation'),
  'serratus-anterior-muscle': E(null, 'scapula:protraction', 'scapula:upward-rotation'),
  'pectoralis-minor-muscle': E(null, 'scapula:depression', 'scapula:protraction'),
  'subclavius-muscle': E(null, 'scapula:depression'),
  // shoulder
  'deltoid-muscle': E([DELT_A, DELT_C, DELT_S], 'shoulder:abduction', 'shoulder:flexion', 'shoulder:extension'),
  [DELT_A]: E(null, 'shoulder:abduction'),
  [DELT_C]: E(null, 'shoulder:flexion', 'shoulder:medial-rotation', 'shoulder:horizontal-adduction'),
  [DELT_S]: E(null, 'shoulder:extension', 'shoulder:lateral-rotation', 'shoulder:horizontal-abduction'),
  'supraspinatus-muscle': E(null, 'shoulder:abduction'),
  ...each(['infraspinatus-muscle', 'teres-minor-muscle'], 'shoulder:lateral-rotation', 'shoulder:horizontal-abduction'),
  'subscapularis-muscle': E(null, 'shoulder:medial-rotation'),
  'rotator-cuff-muscles': E(['supraspinatus-muscle', 'infraspinatus-muscle', 'teres-minor-muscle', 'subscapularis-muscle'], 'shoulder:abduction', 'shoulder:lateral-rotation', 'shoulder:medial-rotation'),
  'teres-major-muscle': E(null, 'shoulder:adduction', 'shoulder:extension', 'shoulder:medial-rotation'),
  [LAT]: E(null, 'shoulder:adduction', 'shoulder:extension', 'shoulder:medial-rotation'),
  'pectoralis-major-muscle': E(PEC, 'shoulder:horizontal-adduction', 'shoulder:adduction', 'shoulder:medial-rotation'),
  [PEC_C]: E(null, 'shoulder:flexion', 'shoulder:horizontal-adduction'),
  [PEC_S]: E(null, 'shoulder:horizontal-adduction', 'shoulder:adduction', 'shoulder:medial-rotation'),
  [PEC_A]: E(null, 'shoulder:adduction'),
  'coracobrachialis-muscle': E(null, 'shoulder:flexion@70', 'shoulder:adduction'),
  // arm
  'biceps-brachii-muscle': E(BICEPS, 'elbow:flexion', 'radioulnar:supination', 'shoulder:flexion@50'),
  ...each(BICEPS, 'elbow:flexion', 'radioulnar:supination', 'shoulder:flexion@50'),
  'brachialis-muscle': E(null, 'elbow:flexion'),
  'triceps-brachii-muscle': E(TRICEPS, 'elbow:extension', 'shoulder:extension'),
  [TRICEPS[0]]: E(null, 'elbow:extension', 'shoulder:extension'),
  ...each([TRICEPS[1], TRICEPS[2], 'anconeus-muscle'], 'elbow:extension'),
  // forearm
  'brachioradialis-muscle': E(null, 'elbow:flexion'),
  'pronator-teres': E(PRON_TERES, 'radioulnar:pronation', 'elbow:flexion@90'),
  ...each([...PRON_TERES, 'pronator-quadratus'], 'radioulnar:pronation'),
  supinator: E(null, 'radioulnar:supination'),
  'flexor-carpi-radialis': E(null, 'wrist:flexion', 'wrist:radial-deviation'),
  'flexor-carpi-ulnaris': E(FCU, 'wrist:flexion', 'wrist:ulnar-deviation'),
  ...each(FCU, 'wrist:flexion', 'wrist:ulnar-deviation'),
  'palmaris-longus-muscle': E(null, 'wrist:flexion'),
  'flexor-digitorum-superficialis': E(FDS, 'fingers:flexion', 'wrist:flexion'),
  ...each([...FDS, 'flexor-digitorum-profundus'], 'fingers:flexion', 'wrist:flexion'),
  'flexor-pollicis-longus': E(null, 'thumb:flexion'),
  ...each(ECR, 'wrist:extension', 'wrist:radial-deviation'),
  'extensor-carpi-ulnaris': E(ECU, 'wrist:extension', 'wrist:ulnar-deviation'),
  ...each(ECU, 'wrist:extension', 'wrist:ulnar-deviation'),
  ...each(['extensor-digitorum', 'extensor-indicis', 'extensor-digiti-minimi'], 'fingers:extension', 'wrist:extension'),
  ...each(['extensor-pollicis-longus', 'extensor-pollicis-brevis'], 'thumb:extension'),
  'abductor-pollicis-longus': E(null, 'thumb:abduction', 'wrist:radial-deviation'),
  // hand
  'flexor-pollicis-brevis': E(FPB, 'thumb:flexion', 'thumb:opposition'),
  ...each(FPB, 'thumb:flexion', 'thumb:opposition'),
  'adductor-pollicis': E(ADP, 'thumb:adduction'),
  ...each(ADP, 'thumb:adduction'),
  'abductor-pollicis-brevis': E(null, 'thumb:abduction', 'thumb:opposition'),
  'opponens-pollicis-muscle': E(null, 'thumb:opposition'),
  'abductor-digiti-minimi-of-hand': E(null, 'fingers:abduction'),
  'flexor-digiti-minimi-of-hand': E(null, 'fingers:intrinsic-grip', 'fingers:flexion'),
  'opponens-digiti-minimi-muscle-of-hand': E(null, 'thumb:opposition'),
  'lumbrical-muscles-of-hand': E(null, 'fingers:intrinsic-grip', 'fingers:flexion'),
  'dorsal-interossei-muscles-of-hand': E(null, 'fingers:abduction', 'fingers:intrinsic-grip'),
  'palmar-interossei-muscles': E(null, 'fingers:adduction', 'fingers:intrinsic-grip'),
  // hip
  'iliopsoas-muscle': E(ILIOPSOAS, 'hip:flexion'),
  'psoas-major': E(null, 'hip:flexion', 'spine:flexion'),
  'iliacus-muscle': E(null, 'hip:flexion'),
  'gluteus-maximus-muscle': E(null, 'hip:extension', 'hip:lateral-rotation'),
  ...each(['gluteus-medius-muscle', 'gluteus-minimus-muscle'], 'hip:abduction', 'hip:medial-rotation'),
  'tensor-fasciae-latae': E(null, 'hip:abduction', 'hip:flexion@50', 'hip:medial-rotation'),
  ...each(LAT_ROT_HIP, 'hip:lateral-rotation'),
  'deep-gluteal-muscles': E(LAT_ROT_HIP.slice(0, 5), 'hip:lateral-rotation'),
  // thigh
  'sartorius-muscle': E(null, 'hip:tailor', 'hip:flexion', 'knee:flexion'),
  'rectus-femoris-muscle': E(null, 'knee:extension', 'hip:flexion@50'),
  ...each(QUAD.slice(1), 'knee:extension'),
  'quadriceps-femoris-muscle': E(QUAD, 'knee:extension'),
  'quadriceps-femoris': E(QUAD, 'knee:extension'),
  ...each(['adductor-longus', 'adductor-brevis', 'adductor-minimus'], 'hip:adduction'),
  'adductor-magnus': E(null, 'hip:adduction', 'hip:extension'),
  'pectineus-muscle': E(null, 'hip:adduction', 'hip:flexion@50'),
  'gracilis-muscle': E(null, 'hip:adduction', 'knee:flexion@90', 'knee:medial-rotation'),
  [BF[0]]: E(null, 'knee:flexion', 'hip:extension', 'knee:lateral-rotation'),
  [BF[1]]: E(null, 'knee:flexion', 'knee:lateral-rotation'),
  'biceps-femoris-muscle': E(BF, 'knee:flexion', 'hip:extension', 'knee:lateral-rotation'),
  ...each(MED_HAM, 'knee:flexion', 'hip:extension', 'knee:medial-rotation'),
  'posterior-compartment-of-thigh': E(HAM, 'knee:flexion', 'hip:extension'),
  // leg
  'gastrocnemius-muscle': E(GASTRO, 'ankle:plantarflexion', 'knee:flexion@60'),
  gastrocnemius: E(GASTRO, 'ankle:plantarflexion', 'knee:flexion@60'),
  ...each(GASTRO, 'ankle:plantarflexion', 'knee:flexion@60'),
  ...each(['soleus-muscle', 'plantaris-muscle'], 'ankle:plantarflexion'),
  'triceps-surae-muscle': E([...GASTRO, 'soleus-muscle', 'calcaneal-tendon'], 'ankle:plantarflexion'),
  'superficial-part-of-posterior-compartment-of-leg': E([...GASTRO, 'soleus-muscle', 'plantaris-muscle', 'calcaneal-tendon'], 'ankle:plantarflexion'),
  'popliteus-muscle': E(null, 'knee:medial-rotation', 'knee:flexion@40'),
  'tibialis-anterior-muscle': E(null, 'ankle:dorsiflexion', 'subtalar:inversion'),
  'extensor-digitorum-longus': E(null, 'toes:extension', 'ankle:dorsiflexion', 'subtalar:eversion'),
  'extensor-hallucis-longus': E(null, 'toes:extension', 'ankle:dorsiflexion'),
  'fibularis-tertius-muscle': E(null, 'ankle:dorsiflexion', 'subtalar:eversion'),
  'anterior-compartment-of-leg': E(['tibialis-anterior-muscle', 'extensor-digitorum-longus', 'extensor-hallucis-longus', 'fibularis-tertius-muscle'], 'ankle:dorsiflexion', 'toes:extension'),
  ...each(['fibularis-longus-muscle', 'fibularis-brevis-muscle'], 'subtalar:eversion', 'ankle:plantarflexion'),
  'lateral-compartment-of-leg': E(['fibularis-longus-muscle', 'fibularis-brevis-muscle'], 'subtalar:eversion'),
  'tibialis-posterior-muscle': E(null, 'subtalar:inversion', 'ankle:plantarflexion'),
  ...each(['flexor-digitorum-longus', 'flexor-hallucis-longus'], 'toes:flexion', 'ankle:plantarflexion'),
  // foot
  ...each(['flexor-digitorum-brevis', 'quadratus-plantae-muscle', 'lumbrical-muscles-of-foot', ...FHB], 'toes:flexion'),
  'flexor-hallucis-brevis': E(FHB, 'toes:flexion'),
  ...each(['extensor-digitorum-brevis', 'extensor-hallucis-brevis'], 'toes:extension'),
  'flexor-digiti-minimi-of-foot': E(null, 'toes:flexion'),
  ...each(['abductor-hallucis', 'abductor-digiti-minimi-of-foot', 'dorsal-interossei-muscles-of-foot'], 'toes:abduction'),
  'adductor-hallucis': E(ADH, 'toes:adduction'),
  ...each([...ADH, 'plantar-interossei-muscles'], 'toes:adduction'),
  // trunk
  [RA]: E(null, 'spine:flexion', 'breathing:expiration'),
  ...each([EO, IO], 'spine:rotation', 'spine:lateral-flexion', 'spine:flexion', 'breathing:expiration'),
  [TA]: E(null, 'breathing:expiration'),
  'quadratus-lumborum-muscle': E(null, 'spine:lateral-flexion', 'spine:extension'),
  ...each(ERECTOR, 'spine:extension', 'spine:lateral-flexion'),
  'erector-spinae-muscle': E(ERECTOR, 'spine:extension', 'spine:lateral-flexion'),
  ...each([...MULTIFIDUS, 'semispinalis-thoracis-muscle'], 'spine:extension', 'spine:rotation'),
  rotatores: E(null, 'spine:rotation'),
  // breathing
  diaphragm: E(null, 'breathing:inspiration'),
  'external-intercostal-muscles': E(null, 'breathing:inspiration'),
  ...each(['internal-intercostal-muscles', 'innermost-intercostal-muscles', 'transversus-thoracis-muscle'], 'breathing:expiration'),
  ...each(['levatores-longi-costarum', 'levatores-breves-costarum', 'serratus-posterior-superior-muscle'], 'breathing:inspiration'),
  // neck
  [SCM]: E(null, 'neck:rotation', 'neck:lateral-flexion', 'neck:flexion'),
  ...each(SCALENES, 'neck:lateral-flexion', 'breathing:inspiration'),
  ...each(LONGUS, 'neck:flexion'),
  ...each(SPLENIUS, 'neck:extension', 'neck:rotation'),
  ...each([...NECK_BACK, ...SUBOCC], 'neck:extension'),
  'obliquus-inferior-capitis-muscle': E(null, 'neck:rotation'),
  // jaw and floor of the mouth
  masseter: E(MASSETER, 'jaw:closing', 'jaw:protrusion'),
  'masseter-muscle': E(MASSETER, 'jaw:closing', 'jaw:protrusion'),
  ...each(MASSETER, 'jaw:closing'),
  'temporalis-muscle': E(null, 'jaw:closing'),
  'medial-pterygoid-muscle': E(null, 'jaw:closing', 'jaw:protrusion', 'jaw:laterotrusion'),
  'lateral-pterygoid-muscle': E(LPT, 'jaw:protrusion', 'jaw:opening', 'jaw:laterotrusion'),
  ...each(LPT, 'jaw:protrusion', 'jaw:opening', 'jaw:laterotrusion'),
  'digastric-muscle': E(DIGASTRIC, 'jaw:opening', 'larynx:swallowing'),
  ...each([...DIGASTRIC, 'mylohyoid-muscle', 'geniohyoid-muscle'], 'jaw:opening', 'larynx:swallowing'),
  ...each(['stylohyoid-muscle', 'thyrohyoid-muscle'], 'larynx:swallowing'),
  // larynx
  'posterior-crico-arytenoid-muscle': E(null, 'larynx:vocal-abduction'),
  ...each(['lateral-crico-arytenoid-muscle', 'transverse-arytenoid-muscle'], 'larynx:vocal-adduction'),
  'cricothyroid-muscle': E(CT, 'larynx:vocal-tension'),
  ...each(CT, 'larynx:vocal-tension'),
};

/** Joint concept keys -> joint of the Motion panel. */
export const JOINT_KEYS: Record<string, JointId> = {
  'sternoclavicular-joint': 'scapula',
  'acromioclavicular-joint': 'scapula',
  'glenohumeral-joint': 'shoulder',
  'elbow-joint': 'elbow',
  'humero-ulnar-joint': 'elbow',
  'humeroradial-joint': 'elbow',
  'proximal-radio-ulnar-joint': 'radioulnar',
  'distal-radio-ulnar-joint': 'radioulnar',
  'radio-ulnar-syndesmoses': 'radioulnar',
  'radiocarpal-joint': 'wrist',
  'midcarpal-joint': 'wrist',
  'metacarpophalangeal-joints': 'fingers',
  'interphalangeal-joints-of-hand': 'fingers',
  'carpometacarpal-joint-of-thumb': 'thumb',
  'hip-joint': 'hip',
  'knee-joint': 'knee',
  'ankle-joint': 'ankle',
  'talocrural-joint': 'ankle',
  'subtalar-joint': 'subtalar',
  'talocalcaneal-joint': 'subtalar',
  'talocalcaneonavicular-joint': 'subtalar',
  'metatarsophalangeal-joints': 'toes',
  'interphalangeal-joints-of-foot': 'toes',
  'temporomandibular-joint': 'jaw',
  'zygapophysial-joints': 'spine',
  'atlanto-occipital-joint': 'neck',
  'lateral-atlanto-axial-joint': 'neck',
  'median-atlanto-axial-joint': 'neck',
  'crico-arytenoid-joint': 'larynx',
  'cricothyroid-joint': 'larynx',
};
