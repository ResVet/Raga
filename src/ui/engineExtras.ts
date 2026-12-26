// Optional parts of the engine contract (docs/ENGINE_API.md): context-loss events, effect switches and the
// colours of the landmark areas. Every access is guarded, so the interface simply hides what is missing.
import * as THREE from 'three';
import type { Engine } from '../engine/Engine';
import type { DB } from '../data/db';
import type { LandmarkRec } from '../data/types';
import type { Effects, Quality } from './ctx';

interface Extras {
  onContextLost?: (cb: () => void) => (() => void) | void;
  setEffects?: (e: Partial<Effects>) => void;
  getEffects?: () => Partial<Effects> | undefined;
  setLandmarkAreas?: (list: LandmarkRec[], highlight?: string | null) => void;
}

const extras = (e: Engine) => e as unknown as Extras;

export function onContextLost(e: Engine, cb: () => void): () => void {
  const f = extras(e).onContextLost;
  if (typeof f !== 'function') return () => {};
  const off = f.call(e, cb);
  return typeof off === 'function' ? off : () => {};
}

export function supportsEffects(e: Engine | null) {
  return !!e && typeof extras(e).setEffects === 'function';
}

/** Defaults of the running tier: what the engine reports, or the fallback table. */
export function tierEffects(e: Engine | null, q: Quality, fallback: Record<Quality, Effects>): Effects {
  const base = { ...fallback[q] };
  if (!e) return base;
  try {
    const f = extras(e).getEffects;
    const got = typeof f === 'function' ? f.call(e) : undefined;
    if (got) for (const k of Object.keys(base) as (keyof Effects)[]) if (typeof got[k] === 'boolean') base[k] = got[k]!;
  } catch {
    /* keep the fallback */
  }
  return base;
}

export function applyEffects(e: Engine | null, fx: Effects) {
  if (!e) return;
  const f = extras(e).setEffects;
  if (typeof f === 'function') {
    try {
      f.call(e, fx);
    } catch {
      /* an engine that rejects a switch keeps its own settings */
    }
  }
}

/** The bones to show with some painted areas: ribs and sternum only stand in front of the shoulder and the arm when none of the areas lies on them. */
export function bonesFor(db: DB, areas: string[], bones: string[]): string[] {
  const chest = /rib-|rib$|costal-cartilage|sternum|xiphoid/;
  if (db.attachments.some((a) => a.bone && chest.test(a.bone) && areas.includes(a.id))) return bones;
  return bones.filter((b) => !chest.test(b));
}

// ------------------------------------------------------------------ landmark kinds and colours
// The engine paints coloured areas for landmarks and exports its classifier and palette. Until it does,
// the same groups come from the Latin and English names, with a fallback palette.
export type LmKind = 'process' | 'fossa' | 'line' | 'articular' | 'foramen' | 'other';
export const LM_KINDS: LmKind[] = ['process', 'fossa', 'line', 'articular', 'foramen'];
const FALLBACK_COLORS: Record<LmKind, string> = {
  process: '#f2b33d',
  fossa: '#3fc5e8',
  line: '#e07cf0',
  articular: '#9bd94b',
  foramen: '#f4f1ea',
  other: '#b3abdc',
};

type LmModule = { landmarkKind?: (x: unknown) => unknown; LANDMARK_COLORS?: Record<string, unknown> };
const engineModules = Object.values(import.meta.glob<LmModule>('../engine/*.ts', { eager: true }));
const kindModule = engineModules.find((m) => m && typeof m.landmarkKind === 'function');
const colorTable = engineModules.find((m) => m && m.LANDMARK_COLORS && typeof m.LANDMARK_COLORS === 'object')?.LANDMARK_COLORS;

/** Map whatever id the engine uses for a kind onto the five groups of the legend. */
function normKind(k: unknown): LmKind | null {
  const s = String(k ?? '').toLowerCase();
  if (!s) return null;
  if (/foram|canal|hole|meatus/.test(s)) return 'foramen';
  if (/artic|joint|facet|surface/.test(s)) return 'articular';
  if (/foss|notch|fovea|sulc|groove|depress|incis/.test(s)) return 'fossa';
  if (/line|border|margin|crest|ridge|labi/.test(s)) return 'line';
  if (/process|tuber|spine|promin|trochant|epicon|malleol|eminen/.test(s)) return 'process';
  if (s === 'other' || s === 'none' || s === 'part') return 'other';
  return null;
}

function classifyByName(name: string): LmKind {
  const n = name.toLowerCase();
  if (/foramen|foramina|canalis|\bcanal\b|meatus|porus|hiatus|apertura|ostium/.test(n)) return 'foramen';
  if (/epicondyl/.test(n)) return 'process';
  if (/articular|condyl|trochlea|capitul|glenoid|acetabul|facet|caput (humeri|femoris|radii|ulnae|fibulae|costae|mandibulae|tali)|\bhead of|incisura (trochlearis|radialis|ulnaris)|(trochlear|radial|ulnar) notch/.test(n)) return 'articular';
  if (/fossa|fovea|incisura|notch|sulcus|groove|impressio|recessus|depression/.test(n)) return 'fossa';
  if (/linea|\bline\b|margo|margin|border|crista|crest|labium|\blip\b|angulus|\bangle\b|ridge/.test(n)) return 'line';
  if (/process|tubercul|tubercle|tuberositas|tuberosity|\btuber\b|spina|spine|trochanter|malleol|protuberan|eminen|hamulus|cornu|\bhorn\b|olecranon|acromion|apex|styloid|coracoid/.test(n)) return 'process';
  return 'other';
}

export function landmarkKindOf(lm: LandmarkRec, latin: string): LmKind {
  if (kindModule?.landmarkKind) {
    try {
      // the same string the engine uses for its decals, so the list and the model agree on colour
      const k = normKind(kindModule.landmarkKind(`${lm.en} ${lm.la ?? ''}`));
      if (k) return k;
    } catch {
      /* fall back to the names */
    }
  }
  return classifyByName(`${latin} ${lm.en}`);
}

export function landmarkColor(kind: LmKind): string {
  if (colorTable) for (const [k, v] of Object.entries(colorTable)) if (typeof v === 'string' && normKind(k) === kind) return v;
  return FALLBACK_COLORS[kind];
}

export function setLandmarkAreas(e: Engine | null, list: LandmarkRec[], highlight: string | null) {
  if (!e) return;
  const f = extras(e).setLandmarkAreas;
  if (typeof f === 'function') {
    try {
      f.call(e, list, highlight);
    } catch {
      /* areas are optional */
    }
  }
}

/** The room around a small joint of long bones, given a landmark on its surface. */
export function jointRoom(e: Engine, at: LandmarkRec): THREE.Box3 {
  const p = e.worldPointOn(at.on, new THREE.Vector3(...at.p));
  return new THREE.Box3().setFromCenterAndSize(p, new THREE.Vector3(0.09, 0.09, 0.09));
}
