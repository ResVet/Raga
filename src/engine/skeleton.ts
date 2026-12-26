// The moving skeleton: a tree of bone segments with joint centres and axes fitted to the real bones.
//
// The tree comes from public/motion/skeleton.json (written by pipeline/rig/frames.py). It holds the right
// side and the midline; the left side is the mirror image. A pose is a set of joint angles in degrees, for
// example { 'r/el.flex': 90 }. Limb angles carry the side in front (`r/`, `l/`), trunk angles do not.
//
// Every matrix maps the rest position of a point (anatomical position, world space, metres) to its posed
// position, as twelve numbers in row order. No dependency on three.js: the simulation that bakes the muscle
// shapes (pipeline/rig) runs the same code in node, so bones and muscles can never disagree.

export type Mat = Float64Array;
export type Pose = Record<string, number>;

/** [degree of freedom, factor, name of a table that shapes the value] */
type Drive = [string, number, string?];
interface Elem {
  /** rotation: pivot xyz, axis xyz */
  r?: number[];
  /** translation per unit of the driven value */
  t?: number[];
  d: Drive[];
}
export interface SegDef {
  id: string;
  /** parent: carries the pivot */
  p: string | null;
  /** frame: gives the orientation when it is not the parent (the arm keeps the orientation of the trunk) */
  f?: string;
  b: string[];
  e: Elem[];
}
export interface SkeletonDef {
  segs: SegDef[];
  /** costal cartilages: they bend between a rib and the sternum */
  cart: Record<string, string>;
  /** name -> [x values, y values], linear in between */
  tables: Record<string, [number[], number[]]>;
}

export const identity = (): Mat => new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

export function mul(a: ArrayLike<number>, b: ArrayLike<number>, out: Mat = new Float64Array(12)): Mat {
  for (let r = 0; r < 3; r++) {
    const o = r * 4, a0 = a[o], a1 = a[o + 1], a2 = a[o + 2], a3 = a[o + 3];
    out[o] = a0 * b[0] + a1 * b[4] + a2 * b[8];
    out[o + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9];
    out[o + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10];
    out[o + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3;
  }
  return out;
}

export function apply(m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
}

/** Rotation by `deg` about an axis through a point. */
export function rotation(p: ArrayLike<number>, a: ArrayLike<number>, deg: number): Mat {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), k = 1 - c;
  const [x, y, z] = [a[0], a[1], a[2]];
  const m = new Float64Array([
    c + x * x * k, x * y * k - z * s, x * z * k + y * s, 0,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s, 0,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k, 0,
  ]);
  m[3] = p[0] - (m[0] * p[0] + m[1] * p[1] + m[2] * p[2]);
  m[7] = p[1] - (m[4] * p[0] + m[5] * p[1] + m[6] * p[2]);
  m[11] = p[2] - (m[8] * p[0] + m[9] * p[1] + m[10] * p[2]);
  return m;
}

/** Inverse of a rigid motion. */
export function invert(m: ArrayLike<number>): Mat {
  const o = new Float64Array([m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0]);
  o[3] = -(o[0] * m[3] + o[1] * m[7] + o[2] * m[11]);
  o[7] = -(o[4] * m[3] + o[5] * m[7] + o[6] * m[11]);
  o[11] = -(o[8] * m[3] + o[9] * m[7] + o[10] * m[11]);
  return o;
}

export const otherSide = (id: string) => (id.endsWith('-r') ? id.slice(0, -2) + '-l' : id.endsWith('-l') ? id.slice(0, -2) + '-r' : id);

export class Skeleton {
  /** Segment ids in an order in which every parent comes before its children. */
  readonly ids: string[] = [];
  readonly segs = new Map<string, SegDef & { side: 'r' | 'l' | null }>();
  /** bone (structure id) -> segment id */
  readonly boneSeg = new Map<string, string>();
  /** cartilage (structure id) -> rib segment */
  readonly cart = new Map<string, string>();
  readonly tables: SkeletonDef['tables'];

  constructor(def: SkeletonDef) {
    this.tables = def.tables;
    const mirror = (s: SegDef): SegDef => ({
      id: otherSide(s.id),
      p: s.p && otherSide(s.p),
      f: s.f && otherSide(s.f),
      b: s.b.map(otherSide),
      // a mirrored turn runs the other way round, so the axis is mirrored and then reversed
      e: s.e.map((e) => ({ d: e.d, ...(e.r ? { r: [-e.r[0], e.r[1], e.r[2], e.r[3], -e.r[4], -e.r[5]] } : {}), ...(e.t ? { t: [-e.t[0], e.t[1], e.t[2]] } : {}) })),
    });
    for (const s of def.segs) {
      const sided = s.id.endsWith('-r');
      const list: [SegDef, 'r' | 'l' | null][] = sided ? [[s, 'r'], [mirror(s), 'l']] : [[s, null]];
      for (const [q, side] of list) {
        this.ids.push(q.id);
        this.segs.set(q.id, { ...q, side });
        for (const b of q.b) this.boneSeg.set(b, q.id);
      }
    }
    for (const [c, rib] of Object.entries(def.cart)) {
      this.cart.set(c, rib);
      this.cart.set(otherSide(c), otherSide(rib));
    }
  }

  private table(name: string, v: number): number {
    const t = this.tables[name];
    if (!t) return v;
    const [x, y] = t;
    if (v <= x[0]) return y[0];
    for (let i = 1; i < x.length; i++)
      if (v <= x[i]) {
        const f = (v - x[i - 1]) / (x[i] - x[i - 1]);
        return y[i - 1] + (y[i] - y[i - 1]) * f;
      }
    return y[y.length - 1];
  }

  private value(d: Drive[], side: 'r' | 'l' | null, pose: Pose): number {
    let s = 0;
    for (const [dof, k, tab] of d) {
      const v = pose[side ? `${side}/${dof}` : dof] ?? pose[dof] ?? 0;
      s += k * (tab ? this.table(tab, v) : v);
    }
    return s;
  }

  /** Motion of every segment for a pose. */
  solve(pose: Pose, out: Map<string, Mat> = new Map()): Map<string, Mat> {
    const p = withArmElevation(pose);
    for (const id of this.ids) {
      const s = this.segs.get(id)!;
      let base = s.p ? out.get(s.p)! : identity();
      if (s.f && s.p) {
        // orientation of the frame, position of the joint on the parent
        const piv = s.e.find((e) => e.r)!.r!;
        const at = apply(base, piv[0], piv[1], piv[2]);
        const F = out.get(s.f)!;
        const b = Float64Array.from(F);
        b[3] = at[0] - (F[0] * piv[0] + F[1] * piv[1] + F[2] * piv[2]);
        b[7] = at[1] - (F[4] * piv[0] + F[5] * piv[1] + F[6] * piv[2]);
        b[11] = at[2] - (F[8] * piv[0] + F[9] * piv[1] + F[10] * piv[2]);
        base = b;
      }
      let m = Float64Array.from(base);
      for (const e of s.e) {
        const v = this.value(e.d, s.side, p);
        if (!v) continue;
        if (e.r) m = mul(m, rotation(e.r, e.r.slice(3), v));
        else if (e.t) m = mul(m, new Float64Array([1, 0, 0, e.t[0] * v, 0, 1, 0, e.t[1] * v, 0, 0, 1, e.t[2] * v]));
      }
      out.set(id, m);
    }
    return out;
  }
}

/**
 * How far each arm is lifted from the side, whatever the direction. The shoulder blade and the collar bone
 * follow this angle (scapulohumeral rhythm), so it is worked out from the joint angles instead of being set.
 */
export function withArmElevation(pose: Pose): Pose {
  const out: Pose = { ...pose };
  for (const s of ['r', 'l'] as const) {
    const g = (k: string) => pose[`${s}/${k}`] ?? pose[k] ?? 0;
    const f = (g('sh.flex') * Math.PI) / 180, a = (g('sh.abd') * Math.PI) / 180;
    if (!f && !a) continue;
    // the arm points along Rx(-f) Rz(-a) applied to straight down
    const down = Math.cos(f) * Math.cos(a);
    let el = (Math.acos(Math.max(-1, Math.min(1, down))) * 180) / Math.PI;
    // share of the lift that goes forward rather than sideways: the shoulder blade glides further round the chest
    const fwd = Math.sin(f), side = Math.cos(f) * Math.sin(a);
    const w = (fwd * fwd) / (fwd * fwd + side * side + 1e-9);
    if (f < 0 && Math.abs(a) < 0.2) el = -el * 0.5; // extension carries the shoulder blade the other way, and less
    out[`${s}/arm.fl`] = el * w;
    out[`${s}/arm.ab`] = el * (1 - w);
  }
  return out;
}
