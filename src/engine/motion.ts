// Motion player: joints that move and muscles that shorten, bulge, stretch and slide.
//
// Bones follow the shared skeleton (skeleton.ts): a pose is a set of joint angles, every bone gets one rigid
// motion from it. Muscles, tendons and ligaments follow nodes whose motion was worked out beforehand by the
// muscle simulation in pipeline/rig and is read per movement from public/motion (rigStore.ts). Each frame the
// motions of the nodes in play are written to a small float texture, and the tissue shaders (organic.ts) move
// every vertex with its four nodes. Everything without nodes of its own (vessels, nerves, fasciae, skin, organs)
// follows the bones and muscles beside it (followers).
//
// The data describe the right half of the body; the left half is computed in a mirrored copy of space.
import * as THREE from 'three';
import type { DB } from '../data/db';
import type { PackId } from '../data/types';
import { slug } from '../data/text';
import type { SObj } from './Engine';
import { ACCENT, makeRigDepthMaterial, type TissueMaterial } from './materials';
import { NODE_TEX } from './organic';
import { JOINT_KEYS, JOINT_NAMES, MOVEMENTS, MUSCLES, reading, type JointId, type MovementDef, type MovementId, type Names } from './motionTable';
import { RigStore, nodeMotion, type Cluster, type Follower, type RigStatic, type TrackData } from './rigStore';
import { Skeleton, invert, mul, otherSide, type Mat, type Pose } from './skeleton';
import { skinPoints, type Binding, type NodeSet } from './soft';
import { TRACKS, poseAt, type Track } from './tracks';
import type { BindJob } from './bind.worker';

export type { JointId, MovementId } from './motionTable';
type Half = 'r' | 'l';

export interface MotionClip {
  id: string;
  side: Half;
  joint: JointId;
  movement: MovementId;
  def: MovementDef;
  /** the movement with its range, for lists */
  moves: { joint: JointId; movement: MovementId; deg: number }[];
  /** structures that work, help and give way */
  muscles: string[];
  assist: string[];
  stretch: string[];
  /** start and end on the track */
  range: [number, number];
  label: Names;
  packs: PackId[];
  /** made for one muscle rather than for the movement */
  solo: boolean;
}

export interface MotionState {
  clip: MotionClip | null;
  /** place in the cycle, 0 to 1 */
  t: number;
  playing: boolean;
  /** joint angles shown for this clip, in the order of `clip.def.show`; the sign gives the direction */
  angles: number[];
}

const trackById = new Map(TRACKS.map((t) => [t.id, t]));
const PACKS: PackId[] = ['skeleton', 'muscles'];
// right shoulder blade of the model at rest: from the medial end of its spine to the acromion, and the normal of its body
const BLADE_X = [-0.829, 0.397, 0.394], BLADE_N = [-0.376, 0.1264, -0.918];
// points of the right sole that can touch the floor, at rest: heel, ball of the big and of the little toe, big toe, third toe
const SOLE: [string, number, number, number][] = [
  ['foot', -0.0675, 0.0114, -0.0673], ['foot', -0.0774, 0.0106, 0.0716], ['foot', -0.1275, 0.0099, 0.0491], ['td1', -0.076, 0.0099, 0.1168], ['td3', -0.1201, 0.0095, 0.1277],
];
const FADE = 0.55; // seconds to pass from one movement to the next

// ------------------------------------------------------------------ clips
/** Place on a track where a joint angle has a given value. */
export function placeOf(track: Track, dof: string, value: number): number {
  const w = track.way;
  const v = (i: number) => w[i][1][dof] ?? 0;
  for (let i = 1; i < w.length; i++) {
    const a = v(i - 1), b = v(i);
    if (a === b) continue;
    if ((value >= Math.min(a, b) && value <= Math.max(a, b)) || i === w.length - 1) return Math.max(0, Math.min(1, w[i - 1][0] + ((value - a) / (b - a)) * (w[i][0] - w[i - 1][0])));
  }
  return 0;
}

function idsFor(db: DB, keys: string[], side: Half, both: boolean): string[] {
  const out = new Set<string>();
  for (const raw of keys) {
    const far = raw[0] === '~';
    const k = far ? raw.slice(1) : raw;
    const want = far ? (side === 'r' ? 'l' : 'r') : side;
    for (const id of db.idsForKey(k)) {
      const r = db.byId.get(id);
      if (r && r.pack !== 'attachments' && (r.side === null || both || r.side === want)) out.add(id);
    }
  }
  return [...out];
}

function build(db: DB, def: MovementDef, side: Half, opt: { limit?: number; only?: string[]; id?: string } = {}): MotionClip {
  const track = trackById.get(def.track)!;
  const dof = def.show[0].dof;
  const to = opt.limit !== undefined ? opt.limit * Math.sign(def.to - def.from || 1) : def.to;
  let range: [number, number] = def.loop ? [0, 1] : [placeOf(track, dof, def.from), placeOf(track, dof, to)];
  if (def.sided && side === 'l') range = [1 - range[0], 1 - range[1]];
  const all = !!def.both && !def.sided;
  const muscles = opt.only ?? idsFor(db, def.prime, side, all);
  const mus = new Set(muscles);
  const rest = (keys: string[]) => idsFor(db, keys, side, all).filter((i) => !mus.has(i));
  const j = JOINT_NAMES[def.joint];
  const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const where = (s: string) => (def.joint === 'body' ? '' : `, ${low(s)}`);
  return {
    id: opt.id ?? `${def.joint}-${def.movement}-${side}`,
    side,
    joint: def.joint,
    movement: def.movement,
    def,
    moves: [{ joint: def.joint, movement: def.movement, deg: Math.abs(to - def.from) }],
    muscles,
    assist: opt.only ? [] : rest(def.assist),
    stretch: rest(def.anta),
    range,
    label: { la: def.name.la + where(j.la), en: def.name.en + where(j.en), id: def.name.id + where(j.id) },
    packs: PACKS,
    solo: !!opt.only,
  };
}

/** Clips for a muscle (or part, or group) or a joint; [] when there is nothing to show. */
export function clipsForKey(db: DB, key: string, side: Half): MotionClip[] {
  const joint = JOINT_KEYS[key];
  if (joint) return jointClips(db, side).filter((c) => c.joint === joint);
  // the text of a muscle with several heads is filed as `pronator-teres-muscle`, its group in the model as `pronator-teres`
  let k = MUSCLES[key] ? key : key.replace(/-muscle$/, '');
  let entry = MUSCLES[k];
  if (!entry) {
    const rec = db.byKey.get(key)?.[0];
    if (rec)
      for (let i = rec.path.length - 1; i >= 0 && !entry; i--) {
        const pk = slug(rec.path[i]);
        if (MUSCLES[pk]) {
          entry = MUSCLES[pk];
          k = pk;
        }
      }
  }
  if (!entry) return [];
  const keys = entry.parts ?? [k];
  const out: MotionClip[] = [];
  entry.clips.forEach((spec, i) => {
    const [mv, lim] = spec.split('@');
    const def = MOVEMENTS.find((m) => `${m.joint}:${m.movement}` === mv);
    if (!def) return;
    // a muscle that works for the other side (sternocleidomastoid) turns the head away from itself
    const far = def.sided && keys.some((q) => def.prime.includes(`~${q}`));
    const s: Half = far ? (side === 'r' ? 'l' : 'r') : side;
    const only = idsFor(db, keys, side, !!def.both && !def.sided);
    if (only.length) out.push(build(db, def, s, { limit: lim ? +lim : undefined, only, id: i === 0 ? `m:${k}-${side}` : `m:${k}:${def.joint}-${def.movement}-${side}` }));
  });
  return out;
}

/** The bones that are shown with a movement: all of them, or those of the larynx alone. */
export const bonesOf = (clip: MotionClip, bones: string[]) => (clip.def.bones ? bones.filter((id) => clip.def.bones!.test(id)) : bones);

/** Every movement, joint by joint, with the muscles that make it and those that give way. */
export function jointClips(db: DB, side: Half): MotionClip[] {
  return MOVEMENTS.map((def) => build(db, def, side));
}

// ------------------------------------------------------------------ helpers
const ID: Mat = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
const still = (m: ArrayLike<number>) => {
  for (let i = 0; i < 12; i++) if (Math.abs(m[i] - ID[i]) > 1e-6) return false;
  return true;
};
/** The same motion seen in a mirror at the midline. */
function mirrored(m: ArrayLike<number>, o: Mat = new Float64Array(12)): Mat {
  o[0] = m[0]; o[1] = -m[1]; o[2] = -m[2]; o[3] = -m[3];
  o[4] = -m[4]; o[5] = m[5]; o[6] = m[6]; o[7] = m[7];
  o[8] = -m[8]; o[9] = m[9]; o[10] = m[10]; o[11] = m[11];
  return o;
}
const ease = (t: number) => t * t * (3 - 2 * t);
const toMatrix4 = (m: ArrayLike<number>, o = new THREE.Matrix4()) => o.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1);

function worldPositions(o: SObj, mesh: THREE.Mesh, flip: boolean): Float32Array {
  const m = new THREE.Matrix4().copy(o.restMatrix);
  if (mesh !== o.root) m.multiply(mesh.matrix);
  const e = m.elements;
  const a = (mesh.geometry as THREE.BufferGeometry).getAttribute('position');
  const out = new Float32Array(a.count * 3);
  const s = flip ? -1 : 1;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    out[i * 3] = s * (e[0] * x + e[4] * y + e[8] * z + e[12]);
    out[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}

export interface MotionHost {
  objects: Map<string, SObj>;
  /** folder of the app, for public/motion */
  base: string;
  attachBoneMap(): Map<string, string>;
  visibleShare(ids: Iterable<string>, dir: THREE.Vector3, solid?: (id: string) => boolean, samples?: number): number;
  covers(ids: Iterable<string>, dir: THREE.Vector3, samples?: number): string[][];
  invalidate(): void;
  setMotionActive(on: boolean): void;
  onPose(): void;
}

/** A vertex that a label hangs on. */
export interface Hold {
  o: SObj;
  mesh: THREE.Mesh;
  i: number;
  /** its place in the space of the structure */
  local: THREE.Vector3;
}

/** One soft structure that bends. */
interface Soft {
  o: SObj;
  /** cluster number, or -1 for a follower */
  c: number;
  half: Half;
  base: number;
  fol?: Follower;
}

/** Motion of a cluster at the moment a new movement began, relative to one segment per node. */
interface Snap {
  ref: Uint8Array;
  m: Float32Array;
}

interface HalfState {
  half: Half;
  /** where this half stands on the current track */
  u: number;
  /** segment motions in the space of the right half */
  T: Mat[];
  /** world motions of the nodes, twelve numbers each, in the space of the right half */
  W: Float32Array;
  snaps: Map<number, Snap>;
  /** clusters that bend at present */
  active: Set<number>;
}

const TEX_W = 768; // 256 nodes per row

// ------------------------------------------------------------------ player
export class Motion {
  private store: RigStore;
  private st: RigStatic | null = null;
  private skel: Skeleton | null = null;
  private track: TrackData | null = null;
  private def: Track | null = null;
  /** the last clip that stood on the floor, while it fades out */
  private floor: MotionClip | null = null;
  private clip: MotionClip | null = null;
  private halves: Record<Half, HalfState> | null = null;

  private playing = false;
  private loopOn = true;
  private speed = 1;
  private t = 0;
  private phase: 'idle' | 'pre' | 'cycle' | 'stop' = 'idle';
  private w = 1; // how far the change to the current movement has come
  private fade = FADE;
  private from: Pose = {};
  private pose: Pose = {};
  private last = 0;
  private dirty = false;
  private fire = 0;
  private quiet = false;
  private glow = 1; // 0 while the muscles at work are not marked

  private M = new Map<string, Mat>();
  private rigid: { o: SObj; seg: string }[] = [];
  private soft: Soft[] = [];
  private carried: { f: Follower; base: number; nodes: number[] }[] = [];
  private bases = new Map<string, number>();
  private tex: THREE.DataTexture | null = null;
  private texData = new Float32Array(0);
  private looks: { o: SObj; work: number; give: number; when?: [number, number][] }[] = [];
  private poseNo = 0;
  private skinCache = new WeakMap<THREE.Mesh, { no: number; p: Float32Array; n: Float32Array | null }>();

  private worker: Worker | null = null;
  private jobs = new Map<number, (b: Binding) => void>();
  private jobNo = 0;
  /** node sets the worker already has */
  private sent = new Map<NodeSet, number>();
  private binding = new WeakMap<THREE.BufferGeometry, Promise<void>>();
  private token = 0;
  private tickL = new Set<() => void>();

  constructor(private host: MotionHost) {
    this.store = new RigStore(host.base);
  }

  // ---------------------------------------------------------------- public API (docs/ENGINE_API.md)
  /** Loads what a clip needs and ties the visible muscles to it. Call before `play`. */
  async prepare(clip: MotionClip): Promise<void> {
    const st = await this.init();
    const track = await this.store.track(clip.def.track);
    const first = new Set([...clip.muscles, ...clip.assist, ...clip.stretch]);
    const list = this.structures(st, track, this.sides(clip));
    await Promise.all(list.filter((s) => first.has(s.o.rec.id) || s.o.root.visible).map((s) => this.bind(s)));
  }

  play(clip: MotionClip, opts: { loop?: boolean; speed?: number; quiet?: boolean } = {}) {
    if (opts.loop !== undefined) this.loopOn = opts.loop;
    if (opts.speed !== undefined) this.speed = Math.max(0.05, opts.speed);
    this.quiet = !!opts.quiet;
    this.glow = this.quiet ? 0 : 1;
    const token = ++this.token;
    void this.prepare(clip).then(async () => {
      if (token !== this.token) return;
      this.begin(clip, await this.store.track(clip.def.track));
    }).catch((e) => console.error('motion', e));
  }

  pause() {
    this.playing = false;
  }

  resume() {
    if (!this.clip) return;
    if (this.phase === 'cycle' && this.t >= 1 && !this.loopOn) this.t = 0;
    this.playing = true;
    this.last = performance.now();
    this.host.invalidate();
  }

  /** Eases back to the anatomical position, or goes there at once. */
  stop(atOnce = false) {
    this.token++;
    if (!this.clip && this.phase === 'idle') return;
    if (atOnce) {
      this.clearLooks();
      this.clip = null;
      this.floor = null;
      this.playing = false;
      this.finish();
      this.host.invalidate();
      return;
    }
    this.switchTo(null, null, null);
    this.playing = false;
    this.phase = 'stop';
    this.host.invalidate();
  }

  /** Jump to a place in the cycle and hold it. */
  scrub(t: number) {
    if (!this.clip) return;
    this.playing = false;
    this.phase = 'cycle';
    this.w = 1;
    this.t = Math.max(0, Math.min(1, t));
    this.place(this.progress());
    this.applyPose();
    this.fireTick();
    this.host.invalidate();
  }

  setSpeed(x: number) {
    this.speed = Math.max(0.05, x);
  }

  setLoop(on: boolean) {
    this.loopOn = on;
  }

  /** Plays without marking the muscles at work (the quiz asks for them), or lets them light up. */
  setQuiet(on: boolean) {
    this.quiet = on;
    this.dirty = true;
    this.host.invalidate();
  }

  state(): MotionState {
    const c = this.clip;
    return { clip: c, t: this.t, playing: this.playing && !!c, angles: c ? c.def.show.map((s) => reading(s, this.pose[`${c.side}/${s.dof}`] ?? this.pose[s.dof] ?? 0)) : [] };
  }

  /** Share of an arm movement that comes from the shoulder blade, in degrees; null for other clips. */
  rhythm(): { scapula: number; humerus: number } | null {
    const c = this.clip;
    if (!c || !this.skel || !/^sh-(abd|flex)$/.test(c.def.track)) return null;
    const all = Math.abs(this.pose[`${c.side}/${c.def.show[0].dof}`] ?? 0);
    const m = this.M.get(`scapula-${c.side}`);
    if (!m || all < 1) return { scapula: 0, humerus: all };
    // turn of the blade in its own plane (right-hand space)
    const T = c.side === 'l' ? mirrored(m) : m, [x, y, z] = BLADE_X, n = BLADE_N;
    const u = T[0] * x + T[1] * y + T[2] * z, v = T[4] * x + T[5] * y + T[6] * z, w = T[8] * x + T[9] * y + T[10] * z;
    const sin = (y * w - z * v) * n[0] + (z * u - x * w) * n[1] + (x * v - y * u) * n[2];
    const up = Math.max(0, Math.min(all, (Math.atan2(sin, x * u + y * v + z * w) * 180) / Math.PI));
    return { scapula: up, humerus: Math.max(0, all - up) };
  }

  onTick(cb: () => void): () => void {
    this.tickL.add(cb);
    return () => this.tickL.delete(cb);
  }

  /**
   * Where to look from, and at what: the prime movers and the bones they move, along the whole movement.
   * `fade` are the structures that lie over the prime movers in that view. They should be drawn as glass, or
   * nobody sees the rectus abdominis under the obliques or the lateral pterygoid behind the jaw.
   */
  view(clip: MotionClip): { box: THREE.Box3; dir: THREE.Vector3; fade: string[] } | null {
    const st = this.st, skel = this.skel;
    if (!st || !skel) return null;
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    const add = (id: string, m: ArrayLike<number> | null) => {
      const o = this.host.objects.get(id);
      if (!o) return;
      for (let q = 0; q < 8; q++) {
        p.set(q & 1 ? o.box.min.x : o.box.max.x, q & 2 ? o.box.min.y : o.box.max.y, q & 4 ? o.box.min.z : o.box.max.z);
        if (m) p.applyMatrix4(toMatrix4(m));
        box.expandByPoint(p);
      }
    };
    // the muscles that make the movement; helpers and antagonists may lie out of the picture
    for (const id of clip.muscles) add(id, null);
    // the bones that these muscles pull on, at the start, half way and at the end
    const segs = new Set<string>();
    for (const x of [clip.range[0], (clip.range[0] + clip.range[1]) / 2, clip.range[1]]) {
      const M = skel.solve(this.poseOf(clip, x));
      this.stand(M, clip);
      for (const [bone, seg] of skel.boneSeg) {
        const m = M.get(seg)!;
        if (still(m)) continue;
        segs.add(seg);
        if (this.lever(clip, seg)) add(bone, m);
      }
    }
    if (box.isEmpty()) return null;
    const v = clip.def.view;
    const dir = new THREE.Vector3(clip.side === 'l' ? -v[0] : v[0], v[1], v[2]).normalize();
    let best = dir;
    // the movement of a joint has a view of its own; a single muscle may lie on the other side of the bones
    if (clip.id.startsWith('m:')) {
      const bone = (id: string) => this.host.objects.get(id)?.layer === 'skeleton';
      const first = this.host.visibleShare(clip.muscles, dir, bone, 40);
      if (first < 0.55) {
        const up = new THREE.Vector3(0, 1, 0);
        const flat = dir.clone().setY(0);
        if (flat.length() < 0.2) flat.set(0, 0, 1);
        flat.normalize();
        let most = first + 0.12;
        for (const turn of [0, 40, -40, 80, -80, 120, -120, 180])
          for (const lift of [0.12, 0.55, -0.55]) {
            const d = flat.clone().applyAxisAngle(up, THREE.MathUtils.degToRad(turn)).multiplyScalar(Math.cos(lift)).setY(Math.sin(lift));
            const s = this.host.visibleShare(clip.muscles, d, bone, 40) * (lift === 0.12 ? 1 : 0.8) * (1 - Math.abs(turn) * 0.0006);
            // a glimpse of it from an odd side helps nobody
            if (s > Math.max(most, 0.42)) {
              most = s;
              best = d;
            }
          }
      }
    }
    // what covers most of the muscles is faded first, until enough of them can be seen
    let covers = this.host.covers(clip.muscles, best, 70);
    const all = covers.length;
    const fade: string[] = [];
    while (all && fade.length < 24 && covers.filter((c) => !c.length).length < 0.55 * all) {
      const count = new Map<string, number>();
      for (const c of covers) for (const id of c) count.set(id, (count.get(id) ?? 0) + 1);
      const [id, n] = [...count].reduce((a, b) => (b[1] > a[1] ? b : a));
      if (n < 0.03 * all) break;
      fade.push(id);
      covers = covers.map((c) => c.filter((x) => x !== id));
    }
    return { box, dir: best, fade };
  }

  /** Bones that should stay in the picture: the segment next to the joint, not the whole limb. */
  private lever(clip: MotionClip, seg: string): boolean {
    const L: Partial<Record<JointId, RegExp>> = {
      scapula: /^(scapula|clavicle)-/, shoulder: /^(humerus|scapula)-/, elbow: /^(ulna|radius)-/, radioulnar: /^(ulna|radius|carp1|carp2)-/, wrist: /^(carp|mc|pp)/, fingers: /^(carp|mc|pp|mp|dp)/, thumb: /^(carp|mc1|pp1|dp1)/,
      hip: /^(femur|tibia)-/, knee: /^(tibia|patella)-/, ankle: /^(foot|talus|tp)/, subtalar: /^(foot|tp)/, toes: /^(foot|tp|tm|td)/, spine: /^(skull|sternum|l|t)\d*$/, neck: /^(skull|mandible)$/, jaw: /^mandible$/, breathing: /^(rib|sternum)/, larynx: /^(thyroid|cricoid|hyoid|arytenoid)/,
      body: /^(skull$|foot|td|carp2)/,
    };
    if (seg.endsWith(clip.side === 'r' ? '-l' : '-r') && !clip.def.both) return false;
    return L[clip.joint]?.test(seg) ?? false;
  }

  // ---------------------------------------------------------------- engine side
  /** True while a pose is applied (a clip is loaded or easing back). */
  get busy() {
    return this.phase !== 'idle';
  }

  /** True while the pose changes from frame to frame. */
  get animating() {
    return this.phase === 'pre' || this.phase === 'stop' || (this.phase === 'cycle' && (this.playing || this.glow !== (this.quiet ? 0 : 1)));
  }

  /** Rigid motion of a bone (or of an origin or insertion area on it), for landmarks and pins. */
  boneMatrix(id: string): THREE.Matrix4 | null {
    if (this.phase === 'idle' || !this.skel) return null;
    const seg = this.skel.boneSeg.get(id) ?? this.skel.boneSeg.get(this.host.attachBoneMap().get(id) ?? '');
    const m = seg && this.M.get(seg);
    return m ? toMatrix4(m) : null;
  }

  /** Advances the clock; returns true when the pose changed and a frame is needed. */
  update(now: number): boolean {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.phase === 'idle') return false;
    let changed = this.dirty;
    this.dirty = false;
    if (this.playing) this.fire = (this.fire + dt * this.speed) % 1000;
    if (this.glow !== (this.quiet ? 0 : 1)) {
      this.glow = this.quiet ? Math.max(0, this.glow - dt / 0.4) : Math.min(1, this.glow + dt / 0.4);
      changed = this.dirty = true;
    }
    if (this.phase === 'pre') {
      this.w = Math.min(1, this.w + dt / this.fade);
      this.place(0);
      changed = true;
      if (this.w >= 1) this.settle();
    } else if (this.phase === 'cycle' && this.clip) {
      if (this.playing) {
        this.t += (dt * this.speed) / (this.clip.def.seconds ?? 3.2);
        if (this.t >= 1) {
          if (this.loopOn) this.t -= Math.floor(this.t);
          else {
            this.t = 1;
            this.playing = false;
          }
        }
        changed = true;
      }
      if (changed) this.place(this.progress());
    } else if (this.phase === 'stop') {
      this.w = Math.min(1, this.w + dt / this.fade);
      this.place(0);
      changed = true;
      if (this.w >= 1) {
        this.applyPose();
        this.finish();
        return true;
      }
    }
    if (changed) this.applyPose();
    if (this.clip) this.fireTick();
    return changed;
  }

  /** Structures were loaded, shown or hidden: let the visible ones join the movement. */
  packLoaded() {
    if (this.phase === 'idle' || !this.st) return;
    this.allocate();
    this.tie();
    this.applyPose();
    this.host.invalidate();
  }

  // ---------------------------------------------------------------- set-up
  private async init(): Promise<RigStatic> {
    if (this.st) return this.st;
    const st = await this.store.load();
    if (!this.st) {
      this.skel = new Skeleton(st.skeleton);
      const half = (h: Half): HalfState => ({ half: h, u: 0, T: st.segs.map(() => ID), W: new Float32Array(st.nodes * 12), snaps: new Map(), active: new Set() });
      this.halves = { r: half('r'), l: half('l') };
      this.st = st;
    }
    return st;
  }

  private sides(clip: MotionClip): Half[] {
    return clip.def.both ? ['r', 'l'] : [clip.side];
  }

  /** The structures that bend on a track. */
  private structures(st: RigStatic, track: TrackData, sides: Half[], also?: Record<Half, Iterable<number>>): Soft[] {
    const out: Soft[] = [];
    const seen = new Set<SObj>();
    const add = (ci: number, half: Half) => {
      for (const key of st.clusters[ci].members) {
        const o = this.host.objects.get(`${key}-${half}`) ?? this.host.objects.get(key);
        if (!o || seen.has(o)) continue;
        seen.add(o);
        out.push({ o, c: ci, half: o.rec.side === null ? 'r' : half, base: 0 });
      }
    };
    for (const s of sides) for (const ci of track.moving.keys()) add(ci, s);
    if (also) for (const s of ['r', 'l'] as const) for (const ci of also[s]) add(ci, s);
    return out;
  }

  /** Finds the nodes for every vertex of a structure, once, in a worker. */
  private bind(s: Soft): Promise<unknown> {
    const st = this.st!;
    const set = s.fol ?? st.clusters[s.c];
    const half = s.c >= 0 && st.clusters[s.c].half;
    return Promise.all(s.o.meshes.map((mesh) => {
      const g = mesh.geometry as THREE.BufferGeometry;
      if (g.getAttribute('aNode')) return undefined;
      let p = this.binding.get(g);
      if (!p) {
        const pos = worldPositions(s.o, mesh, s.half === 'l');
        p = this.ask(pos, set, half ? set.pos.length / 3 : 0).then((b) => {
          g.setAttribute('aNode', new THREE.BufferAttribute(b.idx, 4));
          g.setAttribute('aNodeW', new THREE.BufferAttribute(b.w, 4, true));
        });
        this.binding.set(g, p);
      }
      return p;
    }));
  }

  private ask(pos: Float32Array, set: NodeSet, split: number): Promise<Binding> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./bind.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<Binding & { id: number }>) => {
        this.jobs.get(e.data.id)?.(e.data);
        this.jobs.delete(e.data.id);
      };
      this.sent.clear();
    }
    let no = this.sent.get(set);
    const job: BindJob = { id: ++this.jobNo, pos, set: no ?? this.sent.size, split };
    if (no === undefined) {
      no = this.sent.size;
      this.sent.set(set, no);
      job.nodes = set.pos;
      job.link = set.link.slice();
    }
    return new Promise((ok) => {
      this.jobs.set(job.id, ok);
      this.worker!.postMessage(job, [job.pos.buffer]);
    });
  }

  // ---------------------------------------------------------------- changing between movements
  private begin(clip: MotionClip, track: TrackData) {
    if (this.phase === 'idle') this.host.setMotionActive(true);
    this.switchTo(clip, track, trackById.get(clip.def.track)!);
    this.phase = 'pre';
    this.t = 0;
    this.playing = true;
    this.last = performance.now();
    this.dirty = true;
    this.host.invalidate();
    this.tie();
  }

  /** Ties up the moving structures that are not ready yet, while the movement already runs. */
  private tie() {
    const token = this.token;
    void (async () => {
      for (const s of [...this.soft]) {
        if (token !== this.token) return;
        if (s.o.meshes.every((m) => (m.geometry as THREE.BufferGeometry).getAttribute('aNode'))) continue;
        await this.bind(s);
        this.dirty = true;
        this.host.invalidate();
      }
    })();
  }

  /** Keeps the present shape as the starting point and makes another movement (or rest) the goal. */
  private switchTo(clip: MotionClip | null, track: TrackData | null, def: Track | null) {
    const st = this.st!, H = this.halves!;
    for (const h of ['r', 'l'] as const) {
      const S = H[h];
      const now = this.half(h, this.clip);
      const next = this.half(h, clip);
      const snaps = new Map<number, Snap>();
      const inv = S.T.map((m) => null as Mat | null);
      const all = new Set<number>([...S.active, ...(next && track ? track.moving.keys() : [])]);
      // muscles that ride on different bones in the two movements also have to bend for a moment
      if (track && this.track && next && now) for (const [ci, seg] of track.rigid) if ((this.track.rigid.get(ci) ?? seg) !== seg) all.add(ci);
      for (const ci of all) {
        const n = st.clusters[ci].n, b = st.clusters[ci].base;
        const snap: Snap = { ref: new Uint8Array(n), m: new Float32Array(n * 12) };
        const cur = now ? this.track : null;
        const from = cur?.moving.get(ci), to = next ? track?.moving.get(ci) : undefined;
        const seg = cur?.rigid.get(ci);
        for (let i = 0; i < n; i++) {
          if (S.active.has(ci)) {
            const old = S.snaps.get(ci);
            const ref = from !== undefined ? cur!.ref[from + i] : old ? old.ref[i] : seg ?? 0;
            snap.ref[i] = ref;
            const v = (inv[ref] ??= invert(S.T[ref]));
            const w = S.W.subarray((b + i) * 12, (b + i) * 12 + 12);
            snap.m.set(mul(v, w), i * 12);
          } else {
            snap.ref[i] = seg ?? (to !== undefined ? track!.ref[to + i] : track?.rigid.get(ci) ?? 0);
            snap.m.set(ID, i * 12);
          }
        }
        snaps.set(ci, snap);
      }
      S.snaps = snaps;
      S.active = all;
    }
    const goal = clip && def ? this.poseOf(clip, clip.range[0]) : {};
    let far = 0;
    for (const k of new Set([...Object.keys(this.pose), ...Object.keys(goal)])) far = Math.max(far, Math.abs((this.pose[k] ?? 0) - (goal[k] ?? 0)));
    this.fade = Math.min(1.1, FADE * (0.7 + far / 110));
    this.from = { ...this.pose };
    this.w = 0;
    this.track = track;
    this.def = def;
    this.clearLooks();
    this.widen(clip);
    this.floor = clip ? null : this.clip?.def.ground ? this.clip : null;
    this.clip = clip;
    if (clip) this.setLooks(clip);
    this.dirty = true;
    this.allocate();
  }

  /** The change is complete: only the structures of the present movement bend from here on. */
  private settle() {
    this.w = 1;
    this.scope.clear();
    this.widen(this.clip);
    if (this.phase === 'pre') this.phase = 'cycle';
    for (const h of ['r', 'l'] as const) {
      const S = this.halves![h];
      S.snaps.clear();
      S.active = new Set(this.half(h, this.clip) && this.track ? this.track.moving.keys() : []);
    }
    this.allocate();
  }

  private finish() {
    this.phase = 'idle';
    this.pose = {};
    this.scope.clear();
    for (const h of ['r', 'l'] as const) {
      this.halves![h].active.clear();
      this.halves![h].snaps.clear();
    }
    this.release();
    this.track = null;
    this.def = null;
    this.host.setMotionActive(false);
    this.host.onPose();
  }

  private half(h: Half, clip: MotionClip | null) {
    return !!clip && this.sides(clip).includes(h);
  }

  /** Pose of a clip at a place on its track, with the side written in front of the angles where it matters. */
  private poseOf(clip: MotionClip, u: number): Pose {
    const tr = trackById.get(clip.def.track)!;
    const p = poseAt(tr.way, u, tr.loop);
    const on = (s: Half, q: Pose) => Object.entries(q).map(([k, v]) => [`${s}/${k}`, v] as const);
    if (tr.loop) return Object.fromEntries([...on('r', p), ...on('l', poseAt(tr.way, u + 0.5, true))]);
    if (clip.def.both) return p;
    return Object.fromEntries(on(clip.side, p));
  }

  // ---------------------------------------------------------------- posing
  private fireTick() {
    this.tickL.forEach((f) => f());
  }

  /** How far the movement has gone at the present place in the cycle: out and back, easing at both ends, or round. */
  private progress() {
    const o = this.clip?.def.out ?? 0.5, t = this.t;
    if (this.clip?.def.loop) return t;
    const x = t < o ? t / o : 1 - (t - o) / (1 - o);
    return 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
  }

  private place(p: number) {
    const e = ease(this.w);
    const c = this.clip;
    let goal: Pose = {};
    if (c && this.def) {
      const u = c.range[0] + (c.range[1] - c.range[0]) * p;
      goal = this.poseOf(c, u);
      this.halves!.r.u = u;
      this.halves!.l.u = this.def.loop ? (u + 0.5) % 1 : this.def.twoSided ? 1 - u : u;
    }
    if (e >= 1) this.pose = goal;
    else {
      const out: Pose = {};
      for (const k of new Set([...Object.keys(this.from), ...Object.keys(goal)])) {
        const v = (this.from[k] ?? 0) * (1 - e) + (goal[k] ?? 0) * e;
        if (v) out[k] = v;
      }
      this.pose = out;
    }
    const rise = (c ? ease(Math.min(1, this.w)) * (0.55 + 0.45 * ease(Math.min(1, p * 2.2))) : 1 - e) * ease(this.glow);
    for (const l of this.looks) {
      // muscles that take turns: strong inside their part of the cycle, fading over a few per cent at its ends
      let part = 1;
      if (l.when) {
        const at = (this.halves![l.o.rec.side === 'l' ? 'l' : 'r'].u % 1) * 100;
        part = 0;
        for (const [a, b] of l.when) part = Math.max(part, Math.min(1, Math.max(0, Math.min(at - a, b - at) / 3 + 0.5)), a === 0 && at > 97 ? (at - 97) / 6 : 0, b === 100 && at < 3 ? (3 - at) / 6 : 0);
      }
      for (const m of l.o.mats) {
        const org = (m as TissueMaterial).userData.org;
        if ((m as TissueMaterial).userData.kind !== 'muscle' && (m as TissueMaterial).userData.kind !== 'myocardium') continue;
        org.uContract.value = l.work * (l.when ? part * ease(Math.min(1, this.w)) * ease(this.glow) : rise);
        org.uStretch.value = l.give * rise;
      }
    }
  }

  private setLooks(clip: MotionClip) {
    const add = (ids: string[], work: number, give: number) => {
      for (const id of ids) {
        const o = this.host.objects.get(id);
        if (o) this.looks.push({ o, work, give, when: clip.def.work?.[o.rec.k] });
      }
    };
    add(clip.muscles, 1, 0);
    add(clip.assist, 0.5, 0);
    add(clip.stretch, 0, clip.solo ? 0.55 : 0.85);
  }

  private clearLooks() {
    for (const l of this.looks) for (const m of l.o.mats) {
      (m as TissueMaterial).userData.org.uContract.value = 0;
      (m as TissueMaterial).userData.org.uStretch.value = 0;
    }
    this.looks = [];
  }

  /** Gives every bending structure its rows in the node texture and collects everything that moves as one piece. */
  private allocate() {
    const st = this.st!, skel = this.skel!, H = this.halves!, objs = this.host.objects;
    this.release();
    const none: TrackData = { id: '', rig: '', keys: 1, loop: false, moving: new Map(), rigid: new Map(), ref: new Uint8Array(0), data: new Int16Array(0) };
    const list = this.structures(st, none, [], { r: H.r.active, l: H.l.active });
    this.bases.clear();
    let n = 0;
    const want = (ci: number, h: Half) => {
      const key = `${ci}${h}`;
      let b = this.bases.get(key);
      if (b === undefined) {
        b = n;
        this.bases.set(key, b);
        n += st.clusters[ci].n;
        if (st.clusters[ci].half) {
          // both halves of an unpaired muscle side by side
          this.bases.set(`${ci}l`, n);
          n += st.clusters[ci].n;
        }
      }
      return b;
    };
    for (const s of list) s.base = want(s.c, st.clusters[s.c].half && s.o.rec.side === null ? 'r' : s.half);
    const taken = new Set(list.map((s) => s.o));
    this.soft = list;
    // everything beside them that can be seen
    for (const f of st.followers) {
      let used = false;
      for (const [id, near] of f.members) {
        const o = objs.get(id);
        if (!o || taken.has(o) || !this.shown(o) || !this.moves(near)) continue;
        this.soft.push({ o, c: -1, half: 'r', base: n, fol: f });
        taken.add(o);
        used = true;
      }
      if (!used) continue;
      this.carried.push({ f, base: n, nodes: this.stirred(f, n) });
      n += f.n;
    }
    this.grow(n * 12);
    for (const s of this.soft) {
      s.o.rig.uNodeBase.value = s.base;
      for (const m of s.o.meshes) {
        m.frustumCulled = false;
        if (!m.customDepthMaterial) m.customDepthMaterial = makeRigDepthMaterial(s.o.rig);
      }
    }
    // one piece: bones, areas on bones, muscles that ride on one bone
    const rigid: { o: SObj; seg: string }[] = [];
    const att = this.host.attachBoneMap();
    for (const o of objs.values()) {
      if (taken.has(o)) continue;
      const seg = skel.boneSeg.get(o.rec.id) ?? (o.rec.pack === 'attachments' ? skel.boneSeg.get(att.get(o.rec.id) ?? '') : undefined);
      if (seg) rigid.push({ o, seg });
    }
    if (this.track) for (const h of ['r', 'l'] as const) {
      if (!this.half(h, this.clip)) continue;
      for (const [ci, si] of this.track.rigid) for (const key of st.clusters[ci].members) {
        const o = objs.get(`${key}-${h}`) ?? objs.get(key);
        if (o && !taken.has(o)) rigid.push({ o, seg: h === 'l' ? otherSide(st.segs[si]) : st.segs[si] });
      }
    }
    this.rigid = rigid;
  }

  /** Makes room in the node texture, keeping what is already written. */
  private grow(numbers: number) {
    const rows = Math.max(8, Math.ceil(numbers / (TEX_W * 4)));
    if (this.tex && this.tex.image.height >= rows) return;
    const old = this.texData, h = this.tex ? Math.max(rows, Math.ceil(this.tex.image.height * 1.5)) : rows;
    this.tex?.dispose();
    this.texData = new Float32Array(TEX_W * h * 4);
    this.texData.set(old);
    this.tex = new THREE.DataTexture(this.texData, TEX_W, h, THREE.RGBAFormat, THREE.FloatType);
    NODE_TEX.value = this.tex;
  }

  /** Hidden structures are left alone until they are shown. */
  private shown(o: SObj) {
    return o.root.visible;
  }

  /** Parts of the body that move at present: one half, or both with the bones of the midline. */
  private scope = new Set<Half | 'mid'>();
  private widen(clip: MotionClip | null) {
    if (clip) for (const h of clip.def.both ? (['r', 'l', 'mid'] as const) : ([clip.side] as const)) this.scope.add(h);
  }

  /** Does this bone or muscle move at present? Muscles are numbered after the segments; 32768 marks the left half. */
  private stirs(d: number): boolean {
    const st = this.st!, h: Half = d & 32768 ? 'l' : 'r', q = d & 32767;
    if (q < st.segs.length) return this.scope.has(st.segs[q].endsWith('-r') ? h : 'mid');
    return this.halves![h].active.has(q - st.segs.length) || this.scope.has(h);
  }

  /** Does anything beside a carried structure move at present? */
  private moves(near: number[]): boolean {
    return near.some((d) => this.stirs(d));
  }

  /** Nodes of a group with a moving neighbour; the others are written once, at rest. */
  private stirred(f: Follower, base: number): number[] {
    const st = this.st!, S = st.segs.length, out: number[] = [], known = new Map<number, boolean>();
    const need = (base + f.n) * 12;
    this.grow(need);
    for (let i = 0; i < f.n; i++) {
      let on = false;
      for (let k = 0; k < f.k && !on; k++) {
        if (!f.w[i * f.k + k]) continue;
        const d = f.drv[i * f.k + k], q = d & 32767;
        const key = q < S ? d : (S + st.clusterOf[q - S]) | (d & 32768);
        let m = known.get(key);
        if (m === undefined) known.set(key, (m = this.stirs(key)));
        on = m;
      }
      if (on) out.push(i);
      else this.texData.set(ID, (base + i) * 12);
    }
    return out;
  }

  /** Puts everything back to the shape of the model. */
  private release() {
    for (const s of this.soft) {
      s.o.rig.uRigOn.value = 0;
      for (const m of s.o.meshes) m.frustumCulled = true;
      this.restore(s.o);
    }
    for (const r of this.rigid) this.restore(r.o);
    this.soft = [];
    this.carried = [];
    this.rigid = [];
  }

  private restore(o: SObj) {
    if (o.root.matrixAutoUpdate) return;
    o.root.matrix.copy(o.restMatrix);
    o.root.matrixAutoUpdate = true;
    o.root.updateMatrixWorld(true);
  }

  private _m = new THREE.Matrix4();
  private setRigid(o: SObj, m: ArrayLike<number>) {
    if (still(m)) {
      this.restore(o);
      return;
    }
    o.root.matrixAutoUpdate = false;
    o.root.matrix.multiplyMatrices(toMatrix4(m, this._m), o.restMatrix);
    o.root.updateMatrixWorld(true);
  }

  /** Moves the whole body so that the feet stay on the floor, in height or also in place. */
  private stand(M: Map<string, Mat>, clip: MotionClip, share = 1) {
    const how = clip.def.ground;
    if (!how) return;
    let low = Infinity, z = 0;
    for (const s of ['r', 'l'] as const) for (const [seg, x, y0, z0] of SOLE) {
      const m = M.get(`${seg}-${s}`)!, q = s === 'l' ? -x : x;
      low = Math.min(low, m[4] * q + m[5] * y0 + m[6] * z0 + m[7] - y0);
      if (seg === 'foot') z += (m[8] * q + m[9] * y0 + m[10] * z0 + m[11] - z0) / 6;
    }
    for (const m of M.values()) {
      m[7] -= low * share;
      if (how === 'place') m[11] -= z * share;
    }
  }

  private L = new Float64Array(12);
  private applyPose() {
    const st = this.st, skel = this.skel, H = this.halves;
    if (!st || !skel || !H) return;
    ACCENT.fire.value = this.fire;
    skel.solve(this.pose, this.M);
    if (this.clip) this.stand(this.M, this.clip, ease(this.w));
    else if (this.floor && this.w < 1) this.stand(this.M, this.floor, 1 - ease(this.w));
    st.segs.forEach((id, i) => {
      H.r.T[i] = this.M.get(id)!;
      H.l.T[i] = mirrored(this.M.get(otherSide(id))!);
    });
    for (const r of this.rigid) this.setRigid(r.o, this.M.get(r.seg)!);
    const e = ease(this.w);
    for (const h of ['r', 'l'] as const) for (const ci of H[h].active) this.poseCluster(st.clusters[ci], ci, H[h], this.half(h, this.clip), e);
    // rows of the texture
    const d = this.texData;
    for (const [key, b] of this.bases) {
      const h = key.endsWith('l') ? 'l' : 'r';
      const c = st.clusters[+key.slice(0, -1)];
      const W = H[h].W;
      for (let i = 0; i < c.n; i++) {
        const s = (c.base + i) * 12, t = (b + i) * 12;
        if (h === 'r') for (let k = 0; k < 12; k++) d[t + k] = W[s + k];
        else {
          d[t] = W[s]; d[t + 1] = -W[s + 1]; d[t + 2] = -W[s + 2]; d[t + 3] = -W[s + 3];
          d[t + 4] = -W[s + 4]; d[t + 5] = W[s + 5]; d[t + 6] = W[s + 6]; d[t + 7] = W[s + 7];
          d[t + 8] = -W[s + 8]; d[t + 9] = W[s + 9]; d[t + 10] = W[s + 10]; d[t + 11] = W[s + 11];
        }
      }
    }
    for (const c of this.carried) this.poseFollower(c.f, c.base, c.nodes);
    for (const s of this.soft) {
      const ready = s.o.meshes.every((m) => (m.geometry as THREE.BufferGeometry).getAttribute('aNode'));
      s.o.rig.uRigOn.value = ready ? 1 : 0;
      if (ready) this.restore(s.o);
      else {
        // not tied up yet: ride on the node in the middle until it is
        const o = (s.base + this.middle(s)) * 12;
        this.setRigid(s.o, d.subarray(o, o + 12));
      }
    }
    if (this.tex) this.tex.needsUpdate = true;
    this.poseNo++;
    this.host.onPose();
  }

  private mids = new WeakMap<SObj, number>();
  /** The node nearest to the middle of a structure. */
  private middle(s: Soft): number {
    let q = this.mids.get(s.o);
    if (q === undefined) {
      const X = (s.fol ?? this.st!.clusters[s.c]).pos, c = s.o.box.getCenter(new THREE.Vector3());
      if (s.half === 'l') c.x = -c.x;
      let m = Infinity;
      q = 0;
      for (let i = 0; i < X.length; i += 3) {
        const e = (X[i] - c.x) ** 2 + (X[i + 1] - c.y) ** 2 + (X[i + 2] - c.z) ** 2;
        if (e < m) {
          m = e;
          q = i / 3;
        }
      }
      this.mids.set(s.o, q);
    }
    return q;
  }

  private poseCluster(c: Cluster, ci: number, S: HalfState, on: boolean, e: number) {
    const L = this.L, W = S.W, tr = on ? this.track : null;
    const at = tr?.moving.get(ci);
    const seg = tr?.rigid.get(ci);
    const snap = e < 1 ? S.snaps.get(ci) : undefined;
    for (let i = 0; i < c.n; i++) {
      const o = (c.base + i) * 12;
      let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0, a8 = 0, a9 = 0, aa = 0, ab = 0;
      if (snap) {
        const T = S.T[snap.ref[i]], q = i * 12, m = snap.m, f = 1 - e;
        a0 = f * (T[0] * m[q] + T[1] * m[q + 4] + T[2] * m[q + 8]);
        a1 = f * (T[0] * m[q + 1] + T[1] * m[q + 5] + T[2] * m[q + 9]);
        a2 = f * (T[0] * m[q + 2] + T[1] * m[q + 6] + T[2] * m[q + 10]);
        a3 = f * (T[0] * m[q + 3] + T[1] * m[q + 7] + T[2] * m[q + 11] + T[3]);
        a4 = f * (T[4] * m[q] + T[5] * m[q + 4] + T[6] * m[q + 8]);
        a5 = f * (T[4] * m[q + 1] + T[5] * m[q + 5] + T[6] * m[q + 9]);
        a6 = f * (T[4] * m[q + 2] + T[5] * m[q + 6] + T[6] * m[q + 10]);
        a7 = f * (T[4] * m[q + 3] + T[5] * m[q + 7] + T[6] * m[q + 11] + T[7]);
        a8 = f * (T[8] * m[q] + T[9] * m[q + 4] + T[10] * m[q + 8]);
        a9 = f * (T[8] * m[q + 1] + T[9] * m[q + 5] + T[10] * m[q + 9]);
        aa = f * (T[8] * m[q + 2] + T[9] * m[q + 6] + T[10] * m[q + 10]);
        ab = f * (T[8] * m[q + 3] + T[9] * m[q + 7] + T[10] * m[q + 11] + T[11]);
      }
      const g = snap ? e : 1;
      if (g > 0) {
        let T: Mat;
        if (at !== undefined && tr) {
          nodeMotion(tr, at + i, S.u, c.pos[i * 3], c.pos[i * 3 + 1], c.pos[i * 3 + 2], L);
          T = S.T[tr.ref[at + i]];
        } else {
          L.set(ID);
          T = S.T[seg ?? snap?.ref[i] ?? 0];
        }
        a0 += g * (T[0] * L[0] + T[1] * L[4] + T[2] * L[8]);
        a1 += g * (T[0] * L[1] + T[1] * L[5] + T[2] * L[9]);
        a2 += g * (T[0] * L[2] + T[1] * L[6] + T[2] * L[10]);
        a3 += g * (T[0] * L[3] + T[1] * L[7] + T[2] * L[11] + T[3]);
        a4 += g * (T[4] * L[0] + T[5] * L[4] + T[6] * L[8]);
        a5 += g * (T[4] * L[1] + T[5] * L[5] + T[6] * L[9]);
        a6 += g * (T[4] * L[2] + T[5] * L[6] + T[6] * L[10]);
        a7 += g * (T[4] * L[3] + T[5] * L[7] + T[6] * L[11] + T[7]);
        a8 += g * (T[8] * L[0] + T[9] * L[4] + T[10] * L[8]);
        a9 += g * (T[8] * L[1] + T[9] * L[5] + T[10] * L[9]);
        aa += g * (T[8] * L[2] + T[9] * L[6] + T[10] * L[10]);
        ab += g * (T[8] * L[3] + T[9] * L[7] + T[10] * L[11] + T[11]);
      }
      W[o] = a0; W[o + 1] = a1; W[o + 2] = a2; W[o + 3] = a3;
      W[o + 4] = a4; W[o + 5] = a5; W[o + 6] = a6; W[o + 7] = a7;
      W[o + 8] = a8; W[o + 9] = a9; W[o + 10] = aa; W[o + 11] = ab;
    }
  }

  /** Motion of a structure that is carried by the bones and muscles beside it. */
  private poseFollower(f: Follower, base: number, nodes: number[]) {
    const st = this.st!, H = this.halves!, d = this.texData, S = st.segs.length;
    const K = f.k;
    for (const i of nodes) {
      const o = (base + i) * 12;
      for (let k = 0; k < 12; k++) d[o + k] = 0;
      for (let k = 0; k < K; k++) {
        const w = f.w[i * K + k] / 255;
        if (!w) continue;
        const dr = f.drv[i * K + k];
        const left = dr >= 32768, q = dr & 32767;
        const h = H[left ? 'l' : 'r'];
        let m: ArrayLike<number>, at = 0;
        if (q < S) m = h.T[q];
        else {
          const node = q - S, ci = st.clusterOf[node];
          if (h.active.has(ci)) {
            m = h.W;
            at = node * 12;
          } else m = h.T[(this.half(h.half, this.clip) ? this.track?.rigid.get(ci) : undefined) ?? st.home[node]];
        }
        if (left) {
          d[o] += w * m[at]; d[o + 1] -= w * m[at + 1]; d[o + 2] -= w * m[at + 2]; d[o + 3] -= w * m[at + 3];
          d[o + 4] -= w * m[at + 4]; d[o + 5] += w * m[at + 5]; d[o + 6] += w * m[at + 6]; d[o + 7] += w * m[at + 7];
          d[o + 8] -= w * m[at + 8]; d[o + 9] += w * m[at + 9]; d[o + 10] += w * m[at + 10]; d[o + 11] += w * m[at + 11];
        } else for (let e = 0; e < 12; e++) d[o + e] += w * m[at + e];
      }
    }
  }

  // ---------------------------------------------------------------- picking
  /** Is this structure bent by nodes at present (so that its mesh is not where it is drawn)? */
  isSoft(o: SObj): boolean {
    return o.rig.uRigOn.value > 0.5;
  }

  /** Nearest point where a ray meets a bent structure. */
  raycast(ray: THREE.Ray, near: number, far: number, use: (o: SObj) => boolean): { o: SObj; mesh: THREE.Mesh; point: THREE.Vector3; distance: number }[] {
    const hits: { o: SObj; mesh: THREE.Mesh; point: THREE.Vector3; distance: number }[] = [];
    if (this.phase === 'idle' || !this.st) return hits;
    const sph = new THREE.Sphere(), box = new THREE.Box3(), v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const cand: { s: Soft; d: number }[] = [];
    for (const s of this.soft) {
      if (!this.isSoft(s.o) || !s.o.root.visible || !use(s.o)) continue;
      this.softBox(s, box);
      box.expandByScalar(0.025);
      if (!ray.intersectsBox(box)) continue;
      box.getBoundingSphere(sph);
      cand.push({ s, d: sph.center.distanceTo(ray.origin) - sph.radius });
    }
    cand.sort((p, q) => p.d - q.d);
    let best = Infinity;
    for (const { s, d } of cand) {
      if (d > best) break;
      for (const mesh of s.o.meshes) {
        const p = this.skinned(s, mesh);
        const ix = (mesh.geometry as THREE.BufferGeometry).index?.array;
        const cnt = ix ? ix.length : p.length / 3;
        let bd = Infinity;
        const at = new THREE.Vector3();
        for (let t = 0; t < cnt; t += 3) {
          const i = ix ? ix[t] : t, j = ix ? ix[t + 1] : t + 1, k = ix ? ix[t + 2] : t + 2;
          a.fromArray(p, i * 3);
          b.fromArray(p, j * 3);
          c.fromArray(p, k * 3);
          if (!ray.intersectTriangle(a, b, c, false, v)) continue;
          const e = v.distanceTo(ray.origin);
          if (e < bd && e >= near && e <= far) {
            bd = e;
            at.copy(v);
          }
        }
        if (bd < Infinity) {
          hits.push({ o: s.o, mesh, point: at.clone(), distance: bd });
          best = Math.min(best, bd);
        }
      }
    }
    return hits.sort((p, q) => p.distance - q.distance);
  }

  /** Box around the nodes of a bent structure. */
  private softBox(s: Soft, box = new THREE.Box3()): THREE.Box3 {
    const st = this.st!, set = s.fol ?? st.clusters[s.c], d = this.texData, flip = s.half === 'l' ? -1 : 1, v = new THREE.Vector3();
    box.makeEmpty();
    for (const i of this.nodesOf(s)) {
      const o = (s.base + i) * 12, x = flip * set.pos[i * 3], y = set.pos[i * 3 + 1], z = set.pos[i * 3 + 2];
      box.expandByPoint(v.set(d[o] * x + d[o + 1] * y + d[o + 2] * z + d[o + 3], d[o + 4] * x + d[o + 5] * y + d[o + 6] * z + d[o + 7], d[o + 8] * x + d[o + 9] * y + d[o + 10] * z + d[o + 11]));
    }
    if (s.c >= 0 && st.clusters[s.c].half && s.o.rec.side === null) box.union(new THREE.Box3(new THREE.Vector3(-box.max.x, box.min.y, box.min.z), new THREE.Vector3(-box.min.x, box.max.y, box.max.z)));
    return box;
  }

  /** Box around a structure where it is at present; null for one that has not moved. */
  boxNow(o: SObj): THREE.Box3 | null {
    if (this.phase === 'idle' || !this.st) return null;
    const s = this.isSoft(o) ? this.soft.find((x) => x.o === o) : undefined;
    if (s) return this.softBox(s).expandByScalar(0.008);
    return o.root.matrixAutoUpdate ? null : o.box.clone().applyMatrix4(o.restMatrix.clone().invert().premultiply(o.root.matrix));
  }

  /** The vertex of a structure nearest to a point in the world, so that a label can stay on it while it moves. */
  hold(id: string, p: THREE.Vector3): Hold | null {
    const o = this.host.objects.get(id);
    if (!o) return null;
    const s = this.isSoft(o) ? this.soft.find((x) => x.o === o) : undefined, q = new THREE.Vector3();
    let best = Infinity, out: { mesh: THREE.Mesh; i: number } | null = null;
    for (const mesh of o.meshes) {
      const a = s ? new THREE.BufferAttribute(this.skinned(s, mesh), 3) : (mesh.geometry as THREE.BufferGeometry).getAttribute('position');
      q.copy(p);
      if (!s) mesh.worldToLocal(q);
      // the parts of a structure share one scale, so distances in their own space can be compared
      for (let i = 0; i < a.count; i++) {
        const e = (a.getX(i) - q.x) ** 2 + (a.getY(i) - q.y) ** 2 + (a.getZ(i) - q.z) ** 2;
        if (e < best) {
          best = e;
          out = { mesh, i };
        }
      }
    }
    if (!out) return null;
    const local = new THREE.Vector3().fromBufferAttribute((out.mesh.geometry as THREE.BufferGeometry).getAttribute('position'), out.i);
    if (out.mesh !== o.root) local.applyMatrix4(out.mesh.matrix);
    return { o, ...out, local };
  }

  /** Where a held vertex is at present, in the world. */
  held(h: Hold): THREE.Vector3 {
    const s = this.isSoft(h.o) ? this.soft.find((x) => x.o === h.o) : undefined;
    if (!s) return h.o.root.localToWorld(h.local.clone());
    const x = h.local.clone().applyMatrix4(h.o.restMatrix), g = h.mesh.geometry as THREE.BufferGeometry, d = this.texData;
    const n = g.getAttribute('aNode').array, w = g.getAttribute('aNodeW').array, out = new THREE.Vector3();
    for (let k = 0; k < 4; k++) {
      const f = w[h.i * 4 + k] / 255, o = (s.base + n[h.i * 4 + k]) * 12;
      if (!f) continue;
      out.x += f * (d[o] * x.x + d[o + 1] * x.y + d[o + 2] * x.z + d[o + 3]);
      out.y += f * (d[o + 4] * x.x + d[o + 5] * x.y + d[o + 6] * x.z + d[o + 7]);
      out.z += f * (d[o + 8] * x.x + d[o + 9] * x.y + d[o + 10] * x.z + d[o + 11]);
    }
    return out;
  }

  private usedNodes = new WeakMap<SObj, number[]>();
  /** The nodes that a structure follows, out of those it shares with its neighbours. */
  private nodesOf(s: Soft): number[] {
    let l = this.usedNodes.get(s.o);
    if (!l) {
      const n = (s.fol ?? this.st!.clusters[s.c]).pos.length / 3, seen = new Uint8Array(n);
      for (const m of s.o.meshes) {
        const a = (m.geometry as THREE.BufferGeometry).getAttribute('aNode');
        // nodes above n are the mirrored half of an unpaired muscle
        if (a) for (const i of a.array as Uint16Array) if (i < n) seen[i] = 1;
      }
      l = [];
      for (let i = 0; i < n; i++) if (seen[i]) l.push(i);
      this.usedNodes.set(s.o, l);
    }
    return l;
  }

  /** World positions of a bent mesh, kept until the pose changes. */
  private skinned(s: Soft, mesh: THREE.Mesh): Float32Array {
    const c = this.skinCache.get(mesh);
    if (c && c.no === this.poseNo) return c.p;
    const rest = worldPositions(s.o, mesh, false);
    const g = mesh.geometry as THREE.BufferGeometry;
    const out = c?.p.length === rest.length ? c.p : new Float32Array(rest.length);
    skinPoints(rest, null, { idx: g.getAttribute('aNode').array as Uint16Array, w: g.getAttribute('aNodeW').array as Uint8Array }, this.texData.subarray(s.base * 12), out, null);
    this.skinCache.set(mesh, { no: this.poseNo, p: out, n: null });
    return out;
  }

  dispose() {
    this.token++;
    this.worker?.terminate();
    this.worker = null;
    this.tex?.dispose();
    this.tex = null;
  }
}
