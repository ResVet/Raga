// Reads the baked motion data (public/motion, written by pipeline/rig/pack.mjs).
import { STAMP } from '../stamp';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { SkeletonDef } from './skeleton';
import type { NodeSet } from './soft';

/** Fixed-point scales: rest positions, linear part of a motion, displacement (per metre). */
export const POS_Q = 16000;
export const LIN_Q = 8192;
export const MOV_Q = 50000;

/** Soft structures that are deformed together because they share a tendon or an attachment. */
export interface Cluster extends NodeSet {
  id: string;
  /** structure keys without the side */
  members: string[];
  n: number;
  /** first node in the numbering of the right half of the body */
  base: number;
  /** unpaired structure: nodes of the right half serve the left half as a mirror image */
  half: boolean;
}

/** Structures without a simulation of their own: they are carried by the bones and muscles beside them. */
export interface Follower extends NodeSet {
  n: number;
  /** drivers per node */
  k: number;
  /** driver numbers: segments first, then cluster nodes; 32768 is added for the left half */
  drv: Uint16Array;
  w: Uint8Array;
  /** structure id -> segments and clusters (numbered after the segments) that carry any part of it, same flag */
  members: Map<string, number[]>;
}

export interface RigStatic {
  /** names this set of nodes; the movements made for it carry the same stamp */
  stamp: string;
  skeleton: SkeletonDef;
  /** segment ids of the right side and the midline, in the order the files refer to them */
  segs: string[];
  clusters: Cluster[];
  /** structure key -> cluster */
  byKey: Map<string, Cluster>;
  nodes: number;
  /** node -> cluster number */
  clusterOf: Uint16Array;
  /** node -> segment it lies on, for clusters that are at rest */
  home: Uint8Array;
  followers: Follower[];
}

export interface TrackData {
  id: string;
  /** stamp of the nodes it was made for */
  rig: string;
  keys: number;
  /** the last position is the first one again */
  loop: boolean;
  /** cluster number -> first node in this file */
  moving: Map<number, number>;
  /** cluster number -> segment it moves with as one piece */
  rigid: Map<number, number>;
  /** per node: segment whose frame the motion is given in */
  ref: Uint8Array;
  /** node major, then position: nine linear numbers (row order) and the displacement, all fixed point */
  data: Int16Array;
}

export class RigStore {
  private st: Promise<RigStatic> | null = null;
  private tracks = new Map<string, Promise<TrackData>>();

  constructor(private base: string) {}

  private async get(name: string) {
    const r = await fetch(`${this.base}motion/${name}${STAMP}`);
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return r;
  }

  load(): Promise<RigStatic> {
    this.st ??= this.read().catch((e) => {
      this.st = null; // let the next attempt try again
      throw e;
    });
    return this.st;
  }

  private async read(): Promise<RigStatic> {
    const [skeleton, info, buf, fol, fbuf] = await Promise.all([
      this.get('skeleton.json').then((r) => r.json() as Promise<SkeletonDef>),
      this.get('rig.json').then((r) => r.json() as Promise<{ stamp: string; segs: string[]; clusters: { id: string; m: string[]; n: number; l: number; half?: 1 }[] }>),
      this.get('rig.bin').then((r) => r.arrayBuffer()),
      this.get('follow.json').then((r) => r.json() as Promise<{ rig: string; k: number; groups: { n: number; l: number; m: [string, ...number[]][] }[] }>),
      this.get('follow.bin').then((r) => r.arrayBuffer()),
    ]);
    const clusters: Cluster[] = [];
    const byKey = new Map<string, Cluster>();
    let o = 0, base = 0;
    for (const c of info.clusters) {
      const q = new Int16Array(buf.slice(o, o + c.n * 6));
      o += c.n * 6;
      const link = new Uint16Array(buf.slice(o, o + c.l * 4));
      o += c.l * 4;
      const pos = new Float32Array(c.n * 3);
      for (let i = 0; i < pos.length; i++) pos[i] = q[i] / POS_Q;
      const cl: Cluster = { id: c.id, members: c.m, n: c.n, base, half: !!c.half, pos, link };
      base += c.n;
      clusters.push(cl);
      for (const k of c.m) byKey.set(k, cl);
    }
    const clusterOf = new Uint16Array(base);
    clusters.forEach((c, i) => clusterOf.fill(i, c.base, c.base + c.n));
    const home = new Uint8Array(buf.slice(o, o + base));
    const followers: Follower[] = [];
    o = 0;
    for (const g of fol.groups) {
      const pos = new Float32Array(g.n * 3), q = new Int16Array(fbuf, o, g.n * 3);
      for (let i = 0; i < pos.length; i++) pos[i] = q[i] / POS_Q;
      o += g.n * 6;
      const link = new Uint16Array(fbuf, o, g.l * 2);
      o += g.l * 4;
      const drv = new Uint16Array(fbuf, o, g.n * fol.k);
      o += g.n * fol.k * 2;
      const w = new Uint8Array(fbuf, o, g.n * fol.k);
      o += g.n * fol.k;
      followers.push({ n: g.n, k: fol.k, pos, link, drv, w, members: new Map(g.m.map(([id, ...near]) => [id, near])) });
    }
    if (fol.rig !== info.stamp) throw new Error('follow.json belongs to another bake');
    return { stamp: info.stamp, skeleton, segs: info.segs, clusters, byKey, nodes: base, clusterOf, home, followers };
  }

  track(id: string): Promise<TrackData> {
    let p = this.tracks.get(id);
    if (!p) {
      p = this.readTrack(id);
      this.tracks.set(id, p);
      p.catch(() => this.tracks.delete(id));
    }
    return p;
  }

  private async readTrack(id: string): Promise<TrackData> {
    const [st, buf] = await Promise.all([this.load(), this.get(`${id}.bin`).then((r) => r.arrayBuffer()), MeshoptDecoder.ready]);
    const t = decodeTrack(buf, st.clusters.map((c) => c.n));
    // a page that stayed open while the site was updated: a movement made for other nodes would tear the muscles
    if (t.rig !== st.stamp) throw new Error(`${id} belongs to another bake; reload the page`);
    return t;
  }
}

/** Unpacks one track file; `size` holds the node count of every cluster. */
export function decodeTrack(buf: ArrayBuffer, size: number[]): TrackData {
  const len = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as { rig: string; id: string; keys: number; loop?: 1; moving: number[]; rigid: [number, number][]; n: number; enc: number };
  const ref = new Uint8Array(buf.slice(4 + len, 4 + len + head.n));
  const at = 4 + len + head.n + ((4 - ((len + head.n) % 4)) % 4);
  const out = new Uint8Array(head.n * head.keys * 24);
  if (head.n) MeshoptDecoder.decodeVertexBuffer(out, head.n * head.keys, 24, new Uint8Array(buf, at, head.enc));
  const moving = new Map<number, number>();
  let b = 0;
  for (const c of head.moving) {
    moving.set(c, b);
    b += size[c];
  }
  return { id: head.id, rig: head.rig, keys: head.keys, loop: !!head.loop, moving, rigid: new Map(head.rigid), ref, data: new Int16Array(out.buffer) };
}

const W = new Float64Array(4);
/**
 * Motion of one node at a position between two stored ones, relative to its segment. Cubic interpolation, so
 * the speed does not jump at the stored positions. Writes twelve numbers (row order) to `out`.
 */
export function nodeMotion(t: TrackData, node: number, u: number, x: number, y: number, z: number, out: Float64Array) {
  const K = t.keys, f = Math.max(0, Math.min(K - 1, u * (K - 1)));
  let i = Math.floor(f);
  if (i > K - 2) i = Math.max(0, K - 2);
  const s = f - i, s2 = s * s, s3 = s2 * s;
  W[0] = -0.5 * s + s2 - 0.5 * s3;
  W[1] = 1 - 2.5 * s2 + 1.5 * s3;
  W[2] = 0.5 * s + 2 * s2 - 1.5 * s3;
  W[3] = -0.5 * s2 + 0.5 * s3;
  let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0, a8 = 0, dx = 0, dy = 0, dz = 0;
  const d = t.data, base = node * K;
  for (let k = 0; k < 4; k++) {
    const w = W[k];
    if (w === 0) continue;
    // beyond the ends the curve goes on in a straight line, or a closed cycle starts over
    let q = i + k - 1, w1 = w, extra = -1;
    if (t.loop) q = (q + K - 1) % (K - 1);
    else if (q < 0) {
      q = 0;
      w1 = 2 * w;
      extra = 1;
    } else if (q > K - 1) {
      q = K - 1;
      w1 = 2 * w;
      extra = K - 2;
    }
    for (let e = 0; e < (extra < 0 ? 1 : 2); e++) {
      const o = (base + (e ? extra : q)) * 12, v = e ? -w : w1;
      a0 += v * d[o]; a1 += v * d[o + 1]; a2 += v * d[o + 2];
      a3 += v * d[o + 3]; a4 += v * d[o + 4]; a5 += v * d[o + 5];
      a6 += v * d[o + 6]; a7 += v * d[o + 7]; a8 += v * d[o + 8];
      dx += v * d[o + 9]; dy += v * d[o + 10]; dz += v * d[o + 11];
    }
  }
  const L = 1 / LIN_Q, D = 1 / MOV_Q;
  a0 *= L; a1 *= L; a2 *= L; a3 *= L; a4 *= L; a5 *= L; a6 *= L; a7 *= L; a8 *= L;
  out[0] = a0; out[1] = a1; out[2] = a2; out[3] = x + dx * D - (a0 * x + a1 * y + a2 * z);
  out[4] = a3; out[5] = a4; out[6] = a5; out[7] = y + dy * D - (a3 * x + a4 * y + a5 * z);
  out[8] = a6; out[9] = a7; out[10] = a8; out[11] = z + dz * D - (a6 * x + a7 * y + a8 * z);
}
