// The paths through pose space for which the muscle shapes are baked (pipeline/rig/bake.mjs).
//
// A track is a list of poses with a position from 0 to 1. Bones are worked out live from the pose, muscles
// are read from public/motion/<id>.bin at a few evenly spaced positions and interpolated in between. Joint
// angles run in a straight line from one listed pose to the next. All angles are in degrees and are given
// for the right side; the left side is the mirror image.
import type { Pose } from './skeleton';

export interface Track {
  id: string;
  /** [position, pose] with rising positions; the first pose of every track is reached from rest */
  way: [number, Pose][];
  /** number of stored shapes */
  keys: number;
  /** solver steps between two stored shapes */
  sub?: number;
  /** poses to pass on the way from the anatomical position to position 0 (solved, not stored) */
  from?: Pose[];
}

export const TRACKS: Track[] = [
  { id: 'sh-abd', way: [[0, { 'sh.abd': -8 }], [0.046, {}], [1, { 'sh.abd': 165 }]], keys: 12 },
  { id: 'sh-flex', way: [[0, { 'sh.flex': -50 }], [0.2326, {}], [1, { 'sh.flex': 165 }]], keys: 14 },
];

/** Pose at a position on a track. */
export function poseAt(way: Track['way'], t: number): Pose {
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
