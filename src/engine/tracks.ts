// The paths through pose space for which the muscle shapes are baked (pipeline/rig/bake.mjs).
//
// A track is a list of poses with a position from 0 to 1. Bones are worked out live from the pose, muscles
// are read from public/motion/<id>.bin at a few evenly spaced positions and interpolated in between. Joint
// angles run in a straight line from one listed pose to the next. All angles are in degrees and are given
// for the right side; the left side is the mirror image.
import type { Pose } from './skeleton';

export interface Track {
  id: string;
  /** [position, pose] with rising positions */
  way: [number, Pose][];
  /** number of stored shapes */
  keys: number;
  /** poses to pass on the way from the anatomical position to the stored positions (solved, not stored) */
  from?: Pose[];
  /** trunk movements to one side: the left half of the body is the mirror image of the opposite movement */
  twoSided?: boolean;
  /** the trunk itself moves, so the closed chest wall used for arm movements does not apply */
  trunk?: boolean;
  /** a closed cycle: the end is the beginning, and the left side runs half a cycle behind the right */
  loop?: boolean;
}

/**
 * Way through the anatomical position, from `a` to `b`. The anatomical position itself is one of the stored
 * shapes, the one that suits the size of the two angles best, so that every muscle has its own shape there.
 */
const through = (a: Pose, b: Pose, keys: number): Pick<Track, 'way' | 'keys'> => {
  const size = (p: Pose) => Math.max(...Object.values(p).map(Math.abs));
  const k = Math.round((size(a) / (size(a) + size(b))) * (keys - 1));
  return { way: [[0, a], [Math.min(keys - 2, Math.max(1, k)) / (keys - 1), {}], [1, b]], keys };
};
const line = (a: Pose, b: Pose): Track['way'] => [[0, a], [1, b]];

/**
 * One walking cycle of the right leg in steps of five per cent, from heel contact to heel contact. Joint angles
 * of normal gait at a free pace after Perry and Burnfield (Gait Analysis, 2nd ed.) and Winter (Biomechanics and
 * Motor Control of Human Movement, 4th ed.). The arm of a side swings against its leg.
 */
const WALK: Track['way'] = (() => {
  const hip = [30, 29, 25, 20, 14, 8, 3, -2, -6, -9, -10, -7, 0, 9, 18, 26, 31, 33, 32.5, 31];
  const knee = [4, 11, 17, 18, 15, 11, 8, 6, 5, 7, 13, 24, 39, 53, 60, 58, 46, 29, 12, 3];
  const ankle = [0, -5, -3, 1, 4, 6, 8, 9.5, 10.5, 10, 6, -4, -15, -16, -9, -3, 0, 1, 1, 0.5];
  const toes = [9, 3, 0, 0, 0, 0, 0, 1, 4, 11, 20, 28, 22, 9, 5, 7, 9, 11, 13, 13];
  const at = (i: number): Pose => {
    const k = i % 20, c = Math.cos((k / 20) * 2 * Math.PI);
    return { 'hip.flex': hip[k], 'kn.flex': knee[k], 'an.flex': ankle[k], 'to.mtp': -toes[k], 'gt.mtp': -toes[k] * 1.1, 'sh.flex': -3 - 15 * c, 'sh.abd': 3, 'el.flex': 22 - 8 * c };
  };
  return Array.from({ length: 21 }, (_, i) => [i / 20, at(i)] as [number, Pose]);
})();

export const TRACKS: Track[] = [
  // shoulder
  { id: 'sh-abd', ...through({ 'sh.abd': -8 }, { 'sh.abd': 165 }, 13) },
  { id: 'sh-flex', ...through({ 'sh.flex': -50 }, { 'sh.flex': 165 }, 14) },
  { id: 'sh-rot', from: [{ 'el.flex': 45 }], way: [[0, { 'el.flex': 90, 'sh.rot': -60 }], [0.46, { 'el.flex': 90 }], [1, { 'el.flex': 90, 'sh.rot': 70 }]], keys: 9 },
  { id: 'sh-hor', from: [{ 'sh.abd': 45 }], way: [[0, { 'sh.abd': 88, 'sh.hor': -32, 'gird.pro': -8 }], [0.24, { 'sh.abd': 88 }], [1, { 'sh.abd': 88, 'sh.hor': 112, 'gird.pro': 16 }]], keys: 10 },
  // shoulder girdle
  { id: 'gi-el', ...through({ 'gird.el': -9 }, { 'gird.el': 27 }, 7) },
  { id: 'gi-pro', ...through({ 'gird.pro': -14 }, { 'gird.pro': 24 }, 7) },
  // elbow and forearm
  { id: 'el-flex', way: line({}, { 'el.flex': 140 }), keys: 11 },
  { id: 'ra-pro', from: [{ 'el.flex': 45 }], way: line({ 'el.flex': 90 }, { 'el.flex': 90, 'ra.pro': 150 }), keys: 9 },
  // wrist
  { id: 'wr-flex', ...through({ 'wr.flex': -65 }, { 'wr.flex': 75 }, 9) },
  { id: 'wr-dev', ...through({ 'wr.dev': -30 }, { 'wr.dev': 20 }, 6) },
  // fingers
  { id: 'fi-flex', ...through({ 'fi.mcp': -22, 'th.abd': 8 }, { 'fi.mcp': 82, 'fi.pip': 98, 'fi.dip': 58, 'fi.cup': 0.5, 'fi.abd': -5, 'th.abd': 18 }, 10) },
  { id: 'fi-abd', ...through({ 'fi.abd': -7 }, { 'fi.abd': 17 }, 6) },
  { id: 'fi-lumb', from: [], way: line({ 'fi.mcp': -8, 'fi.pip': 52, 'fi.dip': 34, 'th.abd': 10 }, { 'fi.mcp': 72, 'fi.pip': 4, 'fi.dip': 2, 'th.abd': 10 }), keys: 8 },
  // thumb
  { id: 'th-flex', ...through({ 'th.flex': -20, 'th.mcp': -8, 'th.ip': -12 }, { 'th.flex': 32, 'th.mcp': 48, 'th.ip': 72 }, 9) },
  { id: 'th-abd', ...through({ 'th.abd': -6 }, { 'th.abd': 48 }, 7) },
  { id: 'th-opp', way: [[0, {}], [0.42, { 'th.abd': 42, 'th.opp': 24, 'th.flex': 4, 'f5.mcp': 12, 'fi.cup': 0.3 }], [1, { 'th.abd': 50, 'th.opp': 62, 'th.flex': 46, 'th.mcp': 22, 'th.ip': 12, 'f5.mcp': 53, 'f5.pip': 40, 'f5.dip': 22, 'f5.abd': -4, 'fi.cup': 0.9 }]], keys: 10 },
  // hip
  { id: 'hp-flex', ...through({ 'hip.flex': -22 }, { 'hip.flex': 115, 'kn.flex': 100 }, 12) },
  { id: 'hp-abd', ...through({ 'hip.abd': -24, 'hip.flex': 14 }, { 'hip.abd': 45 }, 9) },
  { id: 'hp-rot', from: [{ 'kn.flex': 45 }], way: [[0, { 'kn.flex': 90, 'hip.rot': -40 }], [0.5, { 'kn.flex': 90 }], [1, { 'kn.flex': 90, 'hip.rot': 38 }]], keys: 9 },
  { id: 'hp-tailor', way: line({}, { 'hip.flex': 50, 'hip.abd': 30, 'hip.rot': -34, 'kn.flex': 88 }), keys: 10 },
  // knee
  { id: 'kn-flex', way: line({}, { 'kn.flex': 135 }), keys: 11 },
  { id: 'kn-rot', from: [{ 'kn.flex': 45 }], way: [[0, { 'kn.flex': 90, 'kn.rot': -38 }], [0.56, { 'kn.flex': 90 }], [1, { 'kn.flex': 90, 'kn.rot': 28 }]], keys: 7 },
  // ankle and foot
  { id: 'an-flex', ...through({ 'an.flex': -48 }, { 'an.flex': 22 }, 9) },
  { id: 'st-inv', ...through({ 'st.inv': -18 }, { 'st.inv': 32 }, 7) },
  { id: 'to-flex', ...through({ 'to.mtp': -48, 'gt.mtp': -58 }, { 'to.mtp': 28, 'to.pip': 42, 'to.dip': 34, 'gt.mtp': 34, 'gt.ip': 48 }, 9) },
  { id: 'to-abd', ...through({ 'to.abd': -4 }, { 'to.abd': 12 }, 6) },
  // spine
  { id: 'sp-flex', trunk: true, ...through({ 'lum.flex': -24, 'tho.flex': -14, 'cer.flex': -30, 'sh.flex': -20 }, { 'lum.flex': 50, 'tho.flex': 28, 'cer.flex': 30, 'sh.flex': 74 }, 12) },
  { id: 'sp-lat', trunk: true, twoSided: true, ...through({ 'lum.lat': -20, 'tho.lat': -20, 'cer.lat': -18 }, { 'lum.lat': 20, 'tho.lat': 20, 'cer.lat': 18, 'sh.abd': 14 }, 9) }, // the hand slides down the outer side of the thigh
  { id: 'sp-rot', trunk: true, twoSided: true, ...through({ 'lum.rot': -6, 'tho.rot': -32, 'gird.pro': 10, 'gird.el': 4, 'gird.up': 8 }, { 'lum.rot': 6, 'tho.rot': 32 }, 9) },
  // neck
  { id: 'ne-flex', trunk: true, ...through({ 'cer.flex': -60, nod: -12 }, { 'cer.flex': 48, nod: 12 }, 11) },
  { id: 'ne-lat', trunk: true, twoSided: true, ...through({ 'cer.lat': -42 }, { 'cer.lat': 42 }, 9) },
  { id: 'ne-rot', trunk: true, twoSided: true, ...through({ 'cer.rot': -74 }, { 'cer.rot': 74 }, 11) },
  // jaw
  { id: 'jw-open', trunk: true, way: line({}, { 'jaw.open': 30 }), keys: 7 },
  { id: 'jw-pro', trunk: true, way: line({}, { 'jaw.open': 3, 'jaw.pro': 1 }), keys: 4 },
  { id: 'jw-lat', trunk: true, twoSided: true, way: [[0, { 'jaw.open': 4, 'jaw.lat': -1 }], [0.5, { 'jaw.open': 4 }], [1, { 'jaw.open': 4, 'jaw.lat': 1 }]], keys: 5 },
  // breathing
  { id: 'br', trunk: true, way: line({}, { breath: 1 }), keys: 6 },
  // larynx
  { id: 'la-abd', trunk: true, ...through({ 'lar.abd': -12 }, { 'lar.abd': 26 }, 6) },
  { id: 'la-tilt', trunk: true, way: line({}, { 'lar.tilt': 12 }), keys: 4 },
  { id: 'la-swallow', trunk: true, way: line({}, { swallow: 1 }), keys: 5 },
  // whole body
  { id: 'fx-walk', loop: true, way: WALK, keys: 21 },
  { id: 'fx-squat', way: line({}, { 'pel.tilt': 32, 'hip.flex': 117, 'kn.flex': 115, 'an.flex': 30, 'sh.flex': 112, 'el.flex': 12 }), keys: 12 },
];

/** Pose at a position on a track. Closed cycles are given at even steps and run through them in a smooth curve. */
export function poseAt(way: Track['way'], t: number, loop = false): Pose {
  if (loop) {
    const n = way.length - 1, f = (t - Math.floor(t)) * n, i = Math.floor(f) % n, s = f - Math.floor(f);
    const P = [way[(i + n - 1) % n][1], way[i][1], way[(i + 1) % n][1], way[(i + 2) % n][1]];
    const w = [-0.5 * s + s * s - 0.5 * s ** 3, 1 - 2.5 * s * s + 1.5 * s ** 3, 0.5 * s + 2 * s * s - 1.5 * s ** 3, -0.5 * s * s + 0.5 * s ** 3];
    const out: Pose = {};
    for (const k of Object.keys(P[1])) out[k] = P.reduce((v, p, q) => v + w[q] * (p[k] ?? 0), 0);
    return out;
  }
  if (t <= way[0][0]) return { ...way[0][1] };
  for (let i = 1; i < way.length; i++) {
    if (t > way[i][0]) continue;
    const [a, A] = way[i - 1], [b, B] = way[i];
    const f = (t - a) / (b - a || 1);
    const out: Pose = {};
    for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) out[k] = (A[k] ?? 0) * (1 - f) + (B[k] ?? 0) * f;
    return out;
  }
  return { ...way[way.length - 1][1] };
}
