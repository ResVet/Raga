// Rounds off what is still angular in the finished packs:  node pipeline/refine.mjs [ultra high lite]
//
// The source model is coarse in places: the outline of a phalanx or of the calcaneus shows its corners, many
// ligaments are plain boxes of twelve triangles, and a few sheets are shaded facet by facet. This step works on
// the files in public/models and leaves the vertices that were there where they are. What it does:
//
//   0  seams between bone and cartilage, or flesh and tendon, along which the optimizer kept different points on
//      either side: both sides get the same points, so that no background shines through
//   1  bones, joints, vessels, nerves and organs: edges that turn a corner are split and the new points moved out onto the curve
//      that the normals at both ends describe (the edge rule of PN triangles, Vlachos et al. 2001)
//   2  ligaments that are boxes: rounded, with ends that run out into the bone
//   3  sheets shaded facet by facet: one smooth surface, except across real edges
//   4  attachment areas: laid onto the rounded bones again, at the height they had
//   5  the three flat muscles of the belly are flesh up to the linea alba in the source. Their aponeuroses, which
//      form the sheath of the rectus, get the material of a tendon (and catalog.json says so)
//   6  tendons that pass over a joint: long edges are split, so that they bend in a curve
//   7  where the transverse colon and the folds of peritoneum cut into the organs that they lie on, they are lifted off;
//      the segments of the liver lie just below its surface instead of in it
//   8  normals without a length, which are drawn as black dots, are worked out anew
//   9  the pieces of a vessel, a nerve or an airway get the same points where one goes over into the next
//
// A file that has been through this carries `refined` in its extras and is left alone.
//   npm i --no-save @gltf-transform/core @gltf-transform/extensions meshoptimizer
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const models = process.env.RAGA_MODELS ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/models');
const att = JSON.parse(fs.readFileSync(path.join(models, '../data/attachments.json'), 'utf8'));
const MM = 0.001, RAD = Math.PI / 180;

// how far (mm) an edge may stay off the curve before it is split, and the number of passes; triangles of a band
const TIERS = {
  ultra: { dir: 'ultra/', skeleton: [0.09, 3], joints: [0.15, 3], soft: [0.15, 2], band: 800 },
  high: { dir: '', skeleton: [0.17, 2], joints: [0.25, 2], soft: [0.3, 2], band: 260 },
  lite: { dir: 'lite/', skeleton: [0.35, 1], joints: [0.5, 1], soft: [0.6, 1], band: 70 },
};
/** sheets whose triangles each have their own normal in the source */
const FACETED = /^(external-abdominal-oblique-muscle|multifidus-thoracis-muscle|anterior-intermuscular-septum-of-leg|interspinous-ligaments|intra-articular-ligament-of-head-of-rib|spinal-dura)(-[lr])?$/;

// ------------------------------------------------------------------ small vector helpers on flat arrays
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** A mesh with one list of points (welded) and, for every primitive, corners with their own normal and shade. */
function read(node) {
  const S = node.getScale(), T = node.getTranslation(), mesh = node.getMesh();
  const at = new Map(), P = [];
  const prims = mesh.listPrimitives().map((pr) => {
    const p = pr.getAttribute('POSITION'), n = pr.getAttribute('NORMAL'), ao = pr.getAttribute('_AO'), q = p.getArray(), a = [0, 0, 0];
    const w = [], N = [], A = [];
    for (let i = 0; i < p.getCount(); i++) {
      const key = (q[i * 3] + 32768) * 4294967296 + (q[i * 3 + 1] + 32768) * 65536 + (q[i * 3 + 2] + 32768);
      let id = at.get(key);
      if (id === undefined) { p.getElement(i, a); at.set(key, id = P.length); P.push([a[0] * S[0] + T[0], a[1] * S[1] + T[1], a[2] * S[2] + T[2]]); }
      w.push(id);
      n.getElement(i, a);
      N.push(len(a) < 0.5 ? null : unit([a[0] / S[0], a[1] / S[1], a[2] / S[2]]));
      A.push(ao ? ao.getScalar(i) : 1);
    }
    const I = [...pr.getIndices().getArray()];
    if (S[0] * S[1] * S[2] < 0) for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]]; // a mirrored node turns its triangles round
    return { pr, w, N, A, I };
  });
  const m = { P, prims, mended: 0 };
  // a normal without length turns the pixel black
  if (prims.some((p) => p.N.includes(null))) { const Q = pointNormals(m); for (const p of prims) p.N.forEach((v, i) => { if (!v) { p.N[i] = len(Q[p.w[i]]) > 0.5 ? Q[p.w[i]] : [0, 0, 1]; m.mended++; } }); }
  return m;
}

/** Normals of the welded points, each face weighted with its angle there. */
function pointNormals(m) {
  const N = m.P.map(() => [0, 0, 0]);
  for (const { w, I } of m.prims) for (let t = 0; t < I.length; t += 3) {
    const id = [w[I[t]], w[I[t + 1]], w[I[t + 2]]], p = id.map((i) => m.P[i]), g = cross(sub(p[1], p[0]), sub(p[2], p[0])), l = len(g);
    if (l < 1e-14) continue;
    for (let k = 0; k < 3; k++) {
      const u = unit(sub(p[(k + 1) % 3], p[k])), v = unit(sub(p[(k + 2) % 3], p[k])), a = Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / l;
      for (let j = 0; j < 3; j++) N[id[k]][j] += g[j] * a;
    }
  }
  return N.map(unit);
}

/** Splits every edge for which `want` gives a new point, and the triangles with it. */
function split(m, want) {
  const mid = new Map(), key = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a);
  const point = (a, b) => {
    const k = key(a, b);
    let v = mid.get(k);
    if (v === undefined) { const p = want(a, b); v = p ? m.P.push(p) - 1 : -1; mid.set(k, v); }
    return v;
  };
  for (const pr of m.prims) {
    const { w, N, A, I } = pr, own = new Map(), out = [];
    const corner = (i, j) => { // the corner in the middle of the edge between corners i and j
      const k = key(i, j);
      let v = own.get(k);
      if (v !== undefined) return v;
      const id = point(w[i], w[j]);
      if (id < 0) { own.set(k, -1); return -1; }
      const d = sub(m.P[w[j]], m.P[w[i]]), s = [N[i][0] + N[j][0], N[i][1] + N[j][1], N[i][2] + N[j][2]], f = (2 * dot(d, s)) / (dot(d, d) || 1);
      v = w.push(id) - 1;
      const v2 = [0, 1, 2].map((q) => 1.5 * s[q] - 0.5 * f * d[q]);
      N.push(len(v2) > 0.05 ? unit(v2) : N[i]); // at a knife edge the two normals can cancel out
      A.push((A[i] + A[j]) / 2);
      own.set(k, v);
      return v;
    };
    const dist = (i, j) => len(sub(m.P[w[i]], m.P[w[j]]));
    for (let t = 0; t < I.length; t += 3) {
      let [a, b, c] = [I[t], I[t + 1], I[t + 2]];
      let ab = corner(a, b), bc = corner(b, c), ca = corner(c, a);
      const n = (ab >= 0) + (bc >= 0) + (ca >= 0);
      if (n === 0) { out.push(a, b, c); continue; }
      if (n === 3) { out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); continue; }
      // turn the triangle until its first edge is split and, if two are, the last one is not
      while (n === 1 ? ab < 0 : ca >= 0) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
      if (n === 1) out.push(a, ab, c, ab, b, c);
      else if (dist(a, bc) < dist(ab, c)) out.push(ab, b, bc, a, ab, bc, a, bc, c);
      else out.push(ab, b, bc, a, ab, c, ab, bc, c);
    }
    pr.I = out;
  }
}

/** Puts points on edges and divides the triangles there. `add`: "primitive:from:to" -> the points in order, for both directions. */
function insert(m, add) {
  m.prims.forEach((pr, k) => {
    const { w, N, A, I } = pr, out = [], made = new Map();
    const corner = (i, j, p) => { // a corner at point p on the edge between corners i and j
      const key = `${Math.min(i, j)}:${Math.max(i, j)}:${p}`;
      if (!made.has(key)) { const u = len(sub(m.P[p], m.P[w[i]])), v = len(sub(m.P[p], m.P[w[j]])), f = u / (u + v || 1); made.set(key, w.push(p) - 1); N.push(unit([0, 1, 2].map((q) => N[i][q] * (1 - f) + N[j][q] * f))); A.push(A[i] * (1 - f) + A[j] * f); }
      return made.get(key);
    };
    const cut = (tri, on) => { // `on`: the points to put on each of the three edges
      const e = on.findIndex((x) => x.length);
      if (e < 0) { out.push(...tri); return; }
      const [a, b, c] = [tri[e], tri[(e + 1) % 3], tri[(e + 2) % 3]], mid = on[e].length >> 1, v = corner(a, b, on[e][mid]);
      cut([a, v, c], [on[e].slice(0, mid), [], on[(e + 2) % 3]]);
      cut([v, b, c], [on[e].slice(mid + 1), on[(e + 1) % 3], []]);
    };
    const n = I.length;
    for (let t = 0; t < n; t += 3) { const q = [I[t], I[t + 1], I[t + 2]]; cut(q, [0, 1, 2].map((c) => add.get(`${k}:${w[q[c]]}:${w[q[(c + 1) % 3]]}`) ?? [])); }
    pr.I = out;
  });
}

/**
 * 0: closes the cracks between two tissues of one mesh. Where the optimizer thinned out the border, one side runs
 * straight past a point of the other. Both sides of such a crack get all points of the two; points that nearly
 * coincide become one. Real openings are round and stay. With `fill`, what is still open between two tissues gets
 * new triangles. Returns how many cracks were closed.
 */
function seams(m, fill = false) {
  const id = (a, b) => a * 4294967296 + b, count = new Map(), open = [];
  m.prims.forEach(({ w, I }) => { for (let t = 0; t < I.length; t += 3) for (let c = 0; c < 3; c++) { const k = id(w[I[t + c]], w[I[t + (c + 1) % 3]]); count.set(k, (count.get(k) ?? 0) + 1); } });
  m.prims.forEach(({ w, I }, k) => { for (let t = 0; t < I.length; t += 3) for (let c = 0; c < 3; c++) { const a = w[I[t + c]], b = w[I[t + (c + 1) % 3]]; if (a !== b && (count.get(id(b, a)) ?? 0) < count.get(id(a, b))) open.push({ k, a, b, d: unit(sub(m.P[b], m.P[a])), used: false }); } });
  if (!open.length) return 0;
  const from = new Map(), same = m.P.map((_, i) => i), add = new Map();
  for (const e of open) (from.get(e.a) ?? from.set(e.a, []).get(e.a)).push(e);
  let closed = 0;
  for (const first of open) {
    if (first.used) continue;
    // once round the crack: where several meet, the way goes back along the other side
    const way = [first], seen = new Set([first.a]);
    let e = first;
    for (let n = 0; n < 80 && e.b !== first.a; n++) {
      const next = (from.get(e.b) ?? []).filter((x) => !x.used && x.b !== e.a && !seen.has(x.a) && (x.b === first.a || !seen.has(x.b))).sort((x, y) => dot(e.d, x.d) - dot(e.d, y.d))[0];
      if (!next) break;
      seen.add(next.a);
      way.push(e = next);
    }
    if (e.b !== first.a || way.length < 3) continue;
    if (fill) {
      if (way.length > 12 || !way.some((x) => x.k !== first.k)) continue;
      const pr = m.prims[first.k], ring = way.map((x) => x.a).reverse(), c = ring.map((i) => { let v = pr.w.indexOf(i); if (v < 0) { const o = m.prims.find((q) => q.w.includes(i)), j = o.w.indexOf(i); v = pr.w.push(i) - 1; pr.N.push(o.N[j]); pr.A.push(o.A[j]); } return v; });
      for (let i = 1; i < c.length - 1; i++) pr.I.push(c[0], c[i], c[i + 1]);
      for (const x of way) { x.used = true; for (const y of from.get(x.a)) if (y.b === x.b) y.used = true; }
      closed++;
      continue;
    }
    // its two sides run between the points that are farthest apart
    let far = [0, 0, 0];
    way.forEach((x, i) => way.forEach((y, j) => { const d = len(sub(m.P[x.a], m.P[y.a])); if (j > i && d > far[2]) far = [i, j, d]; }));
    const A = way.slice(far[0], far[1]), B = [...way.slice(far[1]), ...way.slice(0, far[0])].reverse(); // both from the same end
    const pa = [A[0].a, ...A.map((x) => x.b)], pb = [B[0].b, ...B.map((x) => x.a)], L = far[2];
    const run = (c) => { const s = [0]; for (let i = 1; i < c.length; i++) s.push(s[i - 1] + len(sub(m.P[c[i]], m.P[c[i - 1]]))); return s.map((x) => x / (s[s.length - 1] || 1)); };
    const sa = run(pa), sb = run(pb);
    const at = (c, s, x) => { let i = 1; while (i < s.length - 1 && s[i] < x) i++; const f = (x - s[i - 1]) / (s[i] - s[i - 1] || 1); return m.P[c[i - 1]].map((v, j) => v + (m.P[c[i]][j] - v) * f); };
    const gap = Math.max(...sb.map((x, i) => len(sub(m.P[pb[i]], at(pa, sa, x)))), ...sa.map((x, i) => len(sub(m.P[pa[i]], at(pb, sb, x)))));
    const both = way.some((x) => x.k !== first.k); // between two tissues there is never a real opening
    if (gap > Math.max(0.6 * MM, both ? Math.min(8 * MM, L * 0.8) : Math.min(3 * MM, L * 0.3))) continue;
    for (const x of way) { x.used = true; for (const y of from.get(x.a)) if (y.b === x.b) y.used = true; }
    // inner points in order; two that are close to each other become one
    const all = [...sa.slice(1, -1).map((x, i) => [x, pa[i + 1], 0]), ...sb.slice(1, -1).map((x, i) => [x, pb[i + 1], 1])].sort((x, y) => x[0] - y[0]);
    const near = Math.min(0.2, 0.35 / (Math.max(sa.length, sb.length) - 1 || 1));
    for (let i = 1; i < all.length; i++) if (all[i][2] !== all[i - 1][2] && all[i][0] - all[i - 1][0] < near) { same[all[i][1]] = all[i - 1][1]; all[i][2] = all[i - 1][2] = 2; i++; }
    for (const [chain, s, side, edges] of [[pa, sa, 0, A], [pb, sb, 1, B]]) for (let i = 1; i < chain.length; i++) {
      const between = all.filter((q) => q[2] === 1 - side && q[0] > s[i - 1] && q[0] < s[i]).map((q) => q[1]);
      if (between.length) { const k = edges[i - 1].k; add.set(`${k}:${chain[i - 1]}:${chain[i]}`, between); add.set(`${k}:${chain[i]}:${chain[i - 1]}`, [...between].reverse()); }
    }
    closed++;
  }
  if (!closed || fill) return closed;
  insert(m, add);
  for (const pr of m.prims) {
    pr.w = pr.w.map((i) => { while (same[i] !== i) i = same[i]; return i; });
    const I = []; for (let t = 0; t < pr.I.length; t += 3) { const [a, b, c] = [pr.w[pr.I[t]], pr.w[pr.I[t + 1]], pr.w[pr.I[t + 2]]]; if (a !== b && b !== c && c !== a) I.push(pr.I[t], pr.I[t + 1], pr.I[t + 2]); }
    pr.I = I;
  }
  return closed;
}

/** All cracks of a mesh. */
function mend(m) {
  let n = 0;
  if (m.prims.length > 1) { for (let k = 0, c = 1; k < 5 && c; k++) n += c = seams(m); n += seams(m, true); }
  return n;
}

/** The open ends of a mesh: closed chains of edges that have a triangle on one side only. */
function rings(m) {
  const id = (a, b) => a * 4294967296 + b, have = new Set(), next = new Map(), out = [];
  for (const { w, I } of m.prims) for (let t = 0; t < I.length; t += 3) for (let c = 0; c < 3; c++) have.add(id(w[I[t + c]], w[I[t + (c + 1) % 3]]));
  m.prims.forEach(({ w, I }, k) => { for (let t = 0; t < I.length; t += 3) for (let c = 0; c < 3; c++) { const a = w[I[t + c]], b = w[I[t + (c + 1) % 3]]; if (a !== b && !have.has(id(b, a))) next.set(a, next.has(a) ? null : { b, k }); } });
  const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const at = [], k = [];
    let i = start;
    while (next.get(i) && !seen.has(i)) { seen.add(i); at.push(i); k.push(next.get(i).k); i = next.get(i).b; }
    if (i !== start || at.length < 3) continue;
    const c = [0, 1, 2].map((j) => at.reduce((x, q) => x + m.P[q][j], 0) / at.length);
    out.push({ m, at, k, c, r: at.reduce((x, q) => x + len(sub(m.P[q], c)), 0) / at.length });
  }
  return out;
}

/**
 * 9: a vessel is made of several pieces, and where one goes over into the next their ends have different corners, so
 * that a thin dark line shows. Both ends get the same points and normals. Returns the number of joints that were closed.
 */
function dock(meshes) {
  const ends = meshes.flatMap(rings).filter((e) => e.r > 0.7 * MM), done = new Set();
  let closed = 0;
  const pairs = [];
  for (let x = 0; x < ends.length; x++) for (let y = x + 1; y < ends.length; y++) {
    const A = ends[x], B = ends[y], r = Math.max(A.r, B.r), off = (len(sub(A.c, B.c)) + Math.abs(A.r - B.r)) / r;
    if (A.m !== B.m && off < 0.45) pairs.push([off, A, B]);
  }
  // the best match first: at some places three pieces end in the same ring
  for (const [, A, B] of pairs.sort((u, v) => u[0] - v[0])) {
    if (done.has(A) || done.has(B)) continue;
    const p = A.at.map((i) => A.m.P[i]), n = p.length, side = p.map((q, i) => len(sub(p[(i + 1) % n], q)));
    // every corner of B is set down on the edge line of A
    const near = B.at.map((i) => {
      let best = [9];
      for (let e = 0; e < n; e++) {
        const d = sub(p[(e + 1) % n], p[e]), v = sub(B.m.P[i], p[e]), t = Math.max(0, Math.min(1, dot(v, d) / (dot(d, d) || 1))), q = p[e].map((c, j) => c + d[j] * t), h = len(sub(B.m.P[i], q));
        if (h < best[0]) best = [h, e, t, q];
      }
      return best;
    });
    if (Math.max(...near.map((q) => q[0])) > Math.max(0.6 * MM, 0.3 * A.r)) continue;
    // place along A, in corners; one that is close to a corner takes it
    const place = near.map(([, e, t]) => (t * side[e] < 0.22 * side[e] ? e : t > 0.78 ? (e + 1) % n : e + t));
    // B runs the other way round
    let turns = 0;
    for (let i = 0; i < place.length; i++) { const d = place[(i + 1) % place.length] - place[i]; if (d > n / 2 || (d < 0 && d > -n / 2)) turns++; }
    if (turns < place.length - 2 || new Set(place).size !== place.length) continue;
    done.add(A).add(B);
    A.m.docked = B.m.docked = true;
    closed++;
    const on = (s) => { const e = Math.floor(s), f = s - e; return p[e % n].map((c, j) => c + (p[(e + 1) % n][j] - c) * f); };
    B.at.forEach((i, j) => { B.m.P[i] = on(place[j]); });
    const addA = new Map(), addB = new Map(), both = (add, k, a, b, list) => { add.set(`${k}:${a}:${b}`, list); add.set(`${k}:${b}:${a}`, [...list].reverse()); };
    for (let e = 0; e < n; e++) {
      const inner = place.filter((s) => s > e && s < e + 1).sort((u, v) => u - v).map((s) => A.m.P.push(on(s)) - 1);
      if (inner.length) both(addA, A.k[e], A.at[e], A.at[(e + 1) % n], inner);
    }
    const taken = new Set(place);
    for (let i = 0; i < place.length; i++) {
      const j = (i + 1) % place.length, from = place[i], to = place[j], span = ((from - to) % n + n) % n, inner = [];
      for (let e = Math.ceil(from - 1); e > from - span; e--) { const c = ((e % n) + n) % n; if (!taken.has(c)) inner.push(B.m.P.push([...p[c]]) - 1); }
      if (inner.length) both(addB, B.k[i], B.at[i], B.at[j], inner);
    }
    insert(A.m, addA);
    insert(B.m, addB);
    // one normal for both sides, unless there is a real edge
    const corners = new Map();
    for (const { m } of [A, B]) for (const pr of m.prims) pr.w.forEach((i, c) => { const q = m.P[i]; if (len(sub(q, A.c)) > 1.6 * A.r) return; const key = q.map((v) => Math.round(v / 2e-7)).join(); (corners.get(key) ?? corners.set(key, []).get(key)).push([m, pr, c]); });
    for (const list of corners.values()) {
      if (!list.some((q) => q[0] === A.m) || !list.some((q) => q[0] === B.m)) continue;
      const sum = unit(list.reduce((v, [, pr, c]) => v.map((u, j) => u + pr.N[c][j]), [0, 0, 0]));
      if (list.every(([, pr, c]) => dot(pr.N[c], sum) > 0.6)) for (const [, pr, c] of list) pr.N[c] = sum;
    }
  }
  return closed;
}

/** Middle of an edge on the curve that the normals at its ends describe, and how far that is off the straight line. */
function bow(m, N, a, b) {
  const p = m.P[a], q = m.P[b], d = sub(q, p), l = len(d), u = dot(d, N[a]), v = dot(d, N[b]);
  const e = [0, 1, 2].map((j) => (N[b][j] * v - N[a][j] * u) / 8), h = len(e), f = h > l * 0.14 ? (l * 0.14) / h : 1;
  return [[0, 1, 2].map((j) => (p[j] + q[j]) / 2 + e[j] * f), h];
}

/** 1: rounds corners. Points that were there stay. */
function round(m, [off, passes]) {
  for (let k = 0; k < passes; k++) {
    const N = pointNormals(m), before = m.P.length;
    split(m, (a, b) => { const [p, h] = bow(m, N, a, b); return h < off * MM ? null : p; });
    if (m.P.length === before) break;
  }
}

// Where flesh gives way to aponeurosis on the front of the belly: distance from the midline (mm) at a height (mm),
// and the direction of the fibres, along which the two interlock. The outer oblique is all aponeurosis below the
// line from the navel to the anterior superior iliac spine; the transversus is fleshy behind the upper rectus.
const APONEUROSIS = {
  'external-abdominal-oblique-muscle': { edge: [[925, 160], [945, 126], [965, 108], [990, 96], [1020, 88], [1060, 85], [1140, 89], [1190, 75], [1300, 72]], across: [0.75, 0.66] },
  'internal-abdominal-oblique-muscle': { edge: [[850, 36], [880, 46], [910, 60], [940, 71], [1000, 78], [1060, 80], [1150, 86], [1250, 80]], across: [0.7, -0.7] },
  'transversus-abdominis-muscle': { edge: [[850, 38], [880, 50], [910, 66], [950, 84], [1000, 95], [1060, 93], [1120, 80], [1180, 58], [1220, 45], [1260, 38]], across: [0, 1] },
};
const along = (t, x) => { let k = 1; while (k < t.length - 1 && x > t[k][0]) k++; const [a, b] = [t[k - 1], t[k]], f = Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0]))); return a[1] + (b[1] - a[1]) * f; };

/** 5: hands the triangles on the aponeurosis over to a second primitive with the material `tendon`. */
function aponeurosis(doc, node, m, { edge, across }, fine) {
  // mm inside the aponeurosis; bundles of uneven width and length where the fibres change over
  const chance = (k) => { const r = Math.sin(k * 91.7 + 3.1) * 43758.5453; return r - Math.floor(r); };
  const wave = (u) => { const k = Math.floor(u), f = u - k, e = f * f * (3 - 2 * f); return chance(k) * (1 - e) + chance(k + 1) * e; };
  const inside = (p) => {
    if (p[2] < 0) return -99;
    const x = Math.abs(p[0]) / MM, y = p[1] / MM, u = x * across[0] + y * across[1];
    return along(edge, y) - x + 9 * (wave(u / 13) - 0.5) + 9 * (wave(u / 3.1 + 40) - 0.5) + 2.4 * (wave(u / 1.3 + 90) - 0.5);
  };
  for (let k = 0; k < 5; k++) {
    const N = pointNormals(m), f = m.P.map(inside), before = m.P.length;
    split(m, (a, b) => {
      const near = f[a] * f[b] < 0 ? 0 : Math.min(Math.abs(f[a]), Math.abs(f[b]));
      return near < 8 && Math.abs(f[a]) < 60 && Math.abs(f[b]) < 60 && len(sub(m.P[a], m.P[b])) > (near < 2.5 ? 0.6 : 1.4) * fine * MM ? bow(m, N, a, b)[0] : null;
    });
    if (m.P.length === before) break;
  }
  const f = m.P.map(inside);
  split(m, (a, b) => { if (f[a] * f[b] >= 0 || Math.min(Math.abs(f[a]), Math.abs(f[b])) < 0.12) return null; const t = f[a] / (f[a] - f[b]); return m.P[a].map((x, j) => x + (m.P[b][j] - x) * t); });
  const src = m.prims[0], n = src.I.length / 3, pale = new Uint8Array(n), id = (t, c) => src.w[src.I[t * 3 + c]];
  for (let t = 0; t < n; t++) { const q = [0, 1, 2].map((c) => m.P[id(t, c)]); pale[t] = inside([0, 1, 2].map((j) => (q[0][j] + q[1][j] + q[2][j]) / 3)) > 0 ? 1 : 0; }
  // no islands: a patch of one kind smaller than 12 square mm takes the kind around it
  for (let k = 0; k < 2; k++) {
    const up = Array.from({ length: n }, (_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, side = new Map(), size = new Float64Array(n);
    for (let t = 0; t < n; t++) for (let c = 0; c < 3; c++) { const a = id(t, c), b = id(t, (c + 1) % 3), e = a < b ? a * 4294967296 + b : b * 4294967296 + a, o = side.get(e); if (o === undefined) side.set(e, t); else if (pale[o] === pale[t]) up[top(o)] = top(t); }
    for (let t = 0; t < n; t++) size[top(t)] += len(cross(sub(m.P[id(t, 1)], m.P[id(t, 0)]), sub(m.P[id(t, 2)], m.P[id(t, 0)]))) / 2 / MM / MM;
    for (let t = 0; t < n; t++) if (size[top(t)] < 12) pale[t] ^= 1;
  }
  const flesh = [], white = [];
  for (let t = 0; t < n; t++) (pale[t] ? white : flesh).push(src.I[t * 3], src.I[t * 3 + 1], src.I[t * 3 + 2]);
  const pr = doc.createPrimitive().setMaterial(doc.getRoot().listMaterials().find((x) => x.getName() === 'tendon')).setIndices(src.pr.getIndices());
  for (const s of src.pr.listSemantics()) pr.setAttribute(s, src.pr.getAttribute(s));
  node.getMesh().addPrimitive(pr);
  const part = (I) => { const own = new Map(), o = { w: [], N: [], A: [], I: [] }; for (const i of I) { let v = own.get(i); if (v === undefined) { own.set(i, v = o.w.length); o.w.push(src.w[i]); o.N.push(src.N[i]); o.A.push(src.A[i]); } o.I.push(v); } return o; };
  m.prims = [{ pr: src.pr, ...part(flesh) }, { pr, ...part(white) }, ...m.prims.slice(1)];
}

/** New corner normals from the faces around each point; faces that meet at more than `crease` degrees stay apart. */
function shade(m, crease = 180) {
  const least = Math.cos(crease * RAD), at = m.P.map(() => []);
  m.prims.forEach(({ w, I }, k) => {
    for (let t = 0; t < I.length; t += 3) {
      const id = [w[I[t]], w[I[t + 1]], w[I[t + 2]]], p = id.map((i) => m.P[i]), g = cross(sub(p[1], p[0]), sub(p[2], p[0])), n = unit(g);
      if (len(g) < 1e-14) continue;
      for (let c = 0; c < 3; c++) at[id[c]].push([k, t + c, n, Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(p[(c + 1) % 3], p[c])), unit(sub(p[(c + 2) % 3], p[c]))))))]);
    }
  });
  const out = m.prims.map(({ w, A, I }) => { const shadeAt = new Map(); w.forEach((id, i) => { const x = shadeAt.get(id) ?? [0, 0]; x[0] += A[i]; x[1]++; shadeAt.set(id, x); }); return { w: [], N: [], A: [], I: new Array(I.length).fill(-1), shadeAt }; });
  at.forEach((faces, id) => {
    const made = [];
    for (const [k, c, n] of faces) {
      const s = [0, 0, 0];
      for (const [, , q, a] of faces) if (dot(n, q) >= least) for (let j = 0; j < 3; j++) s[j] += q[j] * a;
      const v = len(s) > 1e-6 ? unit(s) : n, o = out[k];
      let hit = made.find((x) => x[0] === k && dot(x[1], v) > 0.9998);
      if (!hit) { const x = o.shadeAt.get(id); made.push(hit = [k, v, o.w.length]); o.w.push(id); o.N.push(v); o.A.push(x[0] / x[1]); }
      o.I[c] = hit[2];
    }
  });
  m.prims.forEach((p, k) => { const o = out[k], I = []; for (let t = 0; t < o.I.length; t += 3) if (o.I[t] >= 0 && o.I[t + 1] >= 0 && o.I[t + 2] >= 0) I.push(o.I[t], o.I[t + 1], o.I[t + 2]); Object.assign(p, { w: o.w, N: o.N, A: o.A, I }); });
}

/** Parts of a mesh that hang together: the numbers of their points. */
function parts(m) {
  const up = m.P.map((_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const faces = new Map();
  for (const { w, I } of m.prims) for (let t = 0; t < I.length; t += 3) { up[top(w[I[t]])] = top(w[I[t + 1]]); up[top(w[I[t + 1]])] = top(w[I[t + 2]]); }
  for (const { w, I } of m.prims) for (let t = 0; t < I.length; t += 3) { const k = top(w[I[t]]); faces.set(k, (faces.get(k) ?? 0) + 1); }
  const list = new Map();
  m.P.forEach((_, i) => { const k = top(i); if (faces.has(k)) (list.get(k) ?? list.set(k, []).get(k)).push(i); });
  return [...list].map(([k, points]) => ({ points, faces: faces.get(k) }));
}

const SLAB = 90; // a part with fewer triangles than this is taken for a box

/** 2: a box becomes a band: rounded across, with ends that dip into the bone they come from. */
function band(m, passes, bones) {
  for (let k = 0; k < passes; k++) split(m, (a, b) => [0, 1, 2].map((j) => (m.P[a][j] + m.P[b][j]) / 2));
  const near = m.P.map(() => new Set());
  for (const { w, I } of m.prims) for (let t = 0; t < I.length; t += 3) for (let c = 0; c < 3; c++) { near[w[I[t + c]]].add(w[I[t + (c + 1) % 3]]); near[w[I[t + (c + 1) % 3]]].add(w[I[t + c]]); }
  const hit = {}, v = new THREE.Vector3();
  for (const { points } of parts(m)) {
    // long axis of the part
    const c = [0, 0, 0]; for (const i of points) for (let j = 0; j < 3; j++) c[j] += m.P[i][j] / points.length;
    let a = [0.3, 1, 0.2];
    for (let k = 0; k < 40; k++) { const n = [0, 0, 0]; for (const i of points) { const d = sub(m.P[i], c), f = dot(d, a); for (let j = 0; j < 3; j++) n[j] += d[j] * f; } a = unit(n); }
    const s = new Map(points.map((i) => [i, dot(sub(m.P[i], c), a)])), lo = Math.min(...s.values()), hi = Math.max(...s.values());
    for (let k = 0; k < 2 + passes * 3; k++) { // evened out across the band, hardly along it
      const to = points.map((i) => { const q = [0, 0, 0]; for (const n of near[i]) for (let j = 0; j < 3; j++) q[j] += m.P[n][j] / near[i].size; const d = sub(q, m.P[i]), f = dot(d, a) * 0.9; return m.P[i].map((x, j) => x + (d[j] - a[j] * f) * 0.5); });
      points.forEach((i, k) => { m.P[i] = to[k]; });
    }
    for (const i of points) {
      const t = (s.get(i) - lo) / (hi - lo || 1), e = Math.max(0, 1 - Math.min(t, 1 - t) / 0.24), f = e * e * (3 - 2 * e);
      if (!f) continue;
      bones.closestPointToPoint(v.set(...m.P[i]), hit, 0, 6 * MM);
      if (!hit.point || hit.distance > 6 * MM) { hit.point = null; continue; }
      const n = bones.normal(hit.faceIndex), h = dot(sub(m.P[i], hit.point.toArray()), n), down = Math.max(0, h + 0.25 * MM) * f;
      m.P[i] = m.P[i].map((x, j) => x - n[j] * down);
      hit.point = null;
    }
  }
  shade(m);
}

/** All bones of a pack as one search tree. */
function boneTree(doc) {
  const P = [], I = [];
  for (const node of doc.getRoot().listNodes()) {
    if (!node.getMesh()) continue;
    const m = read(node), o = P.length / 3;
    for (const p of m.P) P.push(...p);
    for (const { w, I: x } of m.prims) for (const i of x) I.push(o + w[i]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(I), 1));
  const t = new MeshBVH(g), q = g.getAttribute('position').array, x = g.getIndex().array;
  t.normal = (f) => { const p = [0, 1, 2].map((k) => { const i = x[f * 3 + k] * 3; return [q[i], q[i + 1], q[i + 2]]; }); return unit(cross(sub(p[1], p[0]), sub(p[2], p[0]))); };
  return t;
}

/** Stores a changed mesh: positions on their own 14 bit grid, normals and shade in the type they had. */
function write(doc, node, m) {
  const lo = [9, 9, 9], hi = [-9, -9, -9];
  for (const { w } of m.prims) for (const i of w) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.P[i][k]); hi[k] = Math.max(hi[k], m.P[i][k]); }
  const c = lo.map((v, k) => (v + hi[k]) / 2), s = Math.max(...hi.map((v, k) => v - lo[k])) / 2 || 1e-6, buffer = doc.getRoot().listBuffers()[0];
  node.setTranslation(c).setScale([s, s, s]);
  for (const { pr, w, N, A, I } of m.prims) {
    const [order, count] = MeshoptEncoder.reorderMesh(new Uint32Array(I), true, true), idx = new Uint32Array(I.map((i) => order[i]));
    const T = pr.getAttribute('NORMAL').getArray().constructor, top = T === Int8Array ? 127 : 32767, bits = T === Int8Array ? 127 : 2047;
    const p = new Int16Array(count * 3), n = new T(count * 3), a = new Uint8Array(count);
    for (let i = 0; i < w.length; i++) {
      const o = order[i];
      if (o === 0xffffffff) continue;
      for (let k = 0; k < 3; k++) {
        p[o * 3 + k] = Math.round((Math.round(((m.P[w[i]][k] - c[k]) / s) * 8191) / 8191) * 32767);
        n[o * 3 + k] = Math.round((Math.round(N[i][k] * bits) / bits) * top);
      }
      a[o] = Math.round(A[i] * 255);
    }
    const put = (name, array, type) => { const old = pr.getAttribute(name); pr.setAttribute(name, doc.createAccessor().setType(type).setArray(array).setNormalized(true).setBuffer(buffer)); if (old && !old.listParents().some((x) => x.propertyType === 'Primitive')) old.dispose(); };
    put('POSITION', p, 'VEC3'); put('NORMAL', n, 'VEC3'); if (pr.getAttribute('_AO')) put('_AO', a, 'SCALAR');
    const was = pr.getIndices();
    pr.setIndices(doc.createAccessor().setType('SCALAR').setArray(count < 65535 ? new Uint16Array(idx) : idx).setBuffer(buffer));
    if (!was.listParents().some((x) => x.propertyType === 'Primitive')) was.dispose();
  }
}

// broad sheets of tendon that do not bend sharply
const BROAD = /iliotibial|epicranial|latissimus|diaphragm|trapezius|gluteus|abdominal|abdominis|frontal|occipital/;

/** 6: no edge between two points of a tendon longer than `most` mm */
function supple(m, most) {
  for (let k = 0; k < 4; k++) {
    const N = pointNormals(m), before = m.P.length, firm = new Set();
    for (const p of m.prims) if (p.pr.getMaterial().getName() === 'tendon') for (const i of p.I) firm.add(p.w[i]);
    split(m, (a, b) => (firm.has(a) && firm.has(b) && len(sub(m.P[a], m.P[b])) > most * MM ? bow(m, N, a, b)[0] : null));
    if (m.P.length === before) break;
  }
}

/** 7: takes the points of a mesh out of the organs that it lies on, `up` above their surface; below 0, into them. */
function lift(m, organs, up = 0.5 * MM) {
  const v = new THREE.Vector3(), hit = {}, reach = 7 * MM;
  const out = (p) => {
    let q = p;
    for (const { tree, box } of organs) {
      if (!box.containsPoint(v.set(...q))) continue;
      hit.point = null;
      tree.closestPointToPoint(v, hit, 0, reach);
      if (!hit.point || hit.distance >= reach) continue;
      const at = hit.point.toArray(), n = tree.smooth(hit.faceIndex, at), h = dot(sub(q, at), n);
      if (up > 0 ? h < up : h > up) q = at.map((x, j) => x + n[j] * up);
    }
    return q;
  };
  let moved = 0;
  m.P = m.P.map((p) => { const q = out(p); if (q !== p) moved++; return q; });
  for (let k = 0; k < 3; k++) {
    const before = m.P.length;
    split(m, (a, b) => { const p = [0, 1, 2].map((j) => (m.P[a][j] + m.P[b][j]) / 2), q = out(p); return len(sub(p, q)) < 0.15 * MM ? null : q; });
    if (m.P.length === before) break;
  }
  return moved || m.P.length;
}
/** Search tree of one organ, with a normal that runs smoothly over its faces. */
function organTree(m) {
  const g = new THREE.BufferGeometry(), N = pointNormals(m), v = [0, 1, 2].map(() => new THREE.Vector3()), p = new THREE.Vector3(), w = new THREE.Vector3();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.P.flat()), 3)); g.setIndex(m.prims.flatMap(({ w: c, I }) => I.map((i) => c[i])));
  const tree = new MeshBVH(g), x = g.getIndex().array;
  tree.smooth = (f, at) => { const c = [0, 1, 2].map((k) => x[f * 3 + k]); c.forEach((i, k) => v[k].set(...m.P[i])); THREE.Triangle.getBarycoord(p.set(...at), ...v, w); return unit([0, 1, 2].map((j) => N[c[0]][j] * w.x + N[c[1]][j] * w.y + N[c[2]][j] * w.z)); };
  g.computeBoundingBox();
  return { tree, box: g.boundingBox.clone() };
}

const triangles = (doc) => doc.getRoot().listMeshes().reduce((s, m) => s + m.listPrimitives().reduce((v, p) => v + p.getIndices().getCount() / 3, 0), 0);
export { io, models, TIERS, FACETED, SLAB, read, write, mend, round, rings, dock, organTree, split, shade, parts, band, boneTree, pointNormals, triangles, att, MM, RAD, sub, dot, cross, len, unit };

// ------------------------------------------------------------------ run
async function pack(tier, name, change) {
  const file = path.join(models, TIERS[tier].dir, `${name}.glb`), doc = await io.read(file);
  if (doc.getRoot().getExtras().refined) { console.log(tier, name, 'has been refined before'); return doc; }
  const size = fs.statSync(file).size, before = triangles(doc);
  // the left and the right side can be one mesh, drawn mirrored; each gets its own before anything is changed
  for (const mesh of doc.getRoot().listMeshes()) for (const node of mesh.listParents().filter((x) => x.propertyType === 'Node').slice(1)) {
    const own = doc.createMesh(node.getName());
    for (const pr of mesh.listPrimitives()) { const q = pr.clone().setIndices(pr.getIndices().clone()); for (const x of pr.listSemantics()) q.setAttribute(x, pr.getAttribute(x).clone()); own.addPrimitive(q); }
    node.setMesh(own);
  }
  await change(doc);
  doc.getRoot().setExtras({ ...doc.getRoot().getExtras(), refined: 1 });
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: tier === 'ultra' ? EXTMeshoptCompression.EncoderMethod.QUANTIZE : EXTMeshoptCompression.EncoderMethod.FILTER });
  if (!process.env.DRY) await io.write(file, doc);
  console.log(tier.padEnd(6), name.padEnd(12), before, '->', triangles(doc), 'triangles', (size / 1e6).toFixed(2), '->', (process.env.DRY ? 0 : fs.statSync(file).size / 1e6).toFixed(2), 'MB');
  return doc;
}

/** 4: an area painted on a bone follows its new surface at the height it had over the old one and is never sunk into it.
 *  `own` are the trees of the bone it lies on: the base of a metatarsal is closer to the next one than its area is thick. */
function drape(m, all, own, off, passes) {
  const hit = {}, v = new THREE.Vector3(), reach = 4 * MM, least = Math.max(0.2, 1.4 * off) * MM; // the middle of a triangle may lie `off` lower than its corners
  const on = (tree, p) => { hit.point = null; tree.closestPointToPoint(v.set(...p), hit, 0, reach); if (!hit.point || hit.distance > reach) return null; const q = hit.point.toArray(); return [q, tree.smooth ? tree.smooth(hit.faceIndex, q) : tree.normal(hit.faceIndex)]; };
  const alone = own && m.P.filter((p) => on(own[0], p)).length > 0.8 * m.P.length, [old, now] = alone ? own : all;
  // the part of an area that lies on a membrane between two bones stands across their edges and stays as it is
  const N = pointNormals(m), flat = (q, n) => q && (alone || Math.abs(dot(q[1], n)) > 0.4);
  const h = m.P.map((p, i) => { const q = on(old, p); return flat(q, N[i]) ? Math.max(least, Math.abs(dot(sub(p, q[0]), q[1]))) : NaN; });
  const lay = (p, up) => { if (Number.isNaN(up)) return p; const q = on(now, p); return q ? q[0].map((x, j) => x + q[1][j] * up) : p; };
  m.P = m.P.map((p, i) => lay(p, h[i]));
  for (let k = 0; k < passes; k++) {
    const before = m.P.length;
    split(m, (a, b) => {
      if (len(sub(m.P[a], m.P[b])) < 6 * off * MM) return null;
      const at = (t) => { const p = [0, 1, 2].map((j) => m.P[a][j] + (m.P[b][j] - m.P[a][j]) * t), q = lay(p, h[a] + (h[b] - h[a]) * t); return [len(sub(p, q)), q]; };
      // one look at the middle misses a bone that waves
      const [half, q] = at(0.5);
      if (Math.max(half, at(0.25)[0], at(0.75)[0]) < off * MM) return null;
      h.push((h[a] + h[b]) / 2);
      return q;
    });
    if (m.P.length === before) break;
  }
  shade(m, 70);
}

/** Pulls the parts that `test` picks out of a mesh; returns [picked, rest], both with their own points. */
function take(m, test) {
  const pick = new Set(parts(m).filter(test).flatMap((p) => p.points)), sides = [true, false].map((side) => {
    const at = new Map(), P = [];
    const prims = m.prims.map(({ pr, w, N, A, I }) => {
      const own = new Map(), o = { pr, w: [], N: [], A: [], I: [] };
      for (let t = 0; t < I.length; t += 3) {
        if (pick.has(w[I[t]]) !== side) continue;
        for (let c = 0; c < 3; c++) {
          const i = I[t + c];
          let v = own.get(i);
          if (v === undefined) { let id = at.get(w[i]); if (id === undefined) { at.set(w[i], id = P.length); P.push(m.P[w[i]]); } own.set(i, v = o.w.length); o.w.push(id); o.N.push(N[i]); o.A.push(A[i]); }
          o.I.push(v);
        }
      }
      return o;
    });
    return { P, prims };
  });
  return sides;
}
/** Puts two halves of a mesh together again. */
function join(a, b) {
  const o = a.P.length;
  return { P: [...a.P, ...b.P], prims: a.prims.map((p, k) => { const q = b.prims[k], c = p.w.length; return { pr: p.pr, w: [...p.w, ...q.w.map((i) => i + o)], N: [...p.N, ...q.N], A: [...p.A, ...q.A], I: [...p.I, ...q.I.map((i) => i + c)] }; }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const tier of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(TIERS)) {
    const t = TIERS[tier], each = (doc, change) => { for (const node of doc.getRoot().listNodes()) if (node.getMesh()) change(node, node.getName()); };
    const before = await io.read(path.join(models, t.dir, 'skeleton.glb')), flat = boneTree(before), single = new Map();
    const skeleton = await pack(tier, 'skeleton', (doc) => each(doc, (node) => { const m = read(node), n = m.P.length, c = mend(m); round(m, t.skeleton); if (c || m.P.length > n || m.mended) write(doc, node, m); }));
    const bones = boneTree(skeleton);
    await pack(tier, 'joints', (doc) => each(doc, (node, id) => {
      const m = read(node);
      if (FACETED.test(id)) shade(m, 50);
      let [, rest] = take(m, () => false);
      const done = [];
      for (const passes of [3, 2, 1]) {
        const [boxes, other] = take(rest, (p) => p.faces < SLAB && Math.min(3, Math.max(1, Math.round(Math.log(t.band / p.faces) / Math.log(4)))) === passes);
        if (boxes.P.length) { band(boxes, passes, bones); done.push(boxes); }
        rest = other;
      }
      if (rest.P.length && !/membrane/.test(id)) round(rest, t.joints);
      write(doc, node, done.reduce(join, rest));
    }));
    const own = (id) => { const b = att.find((a) => a.id === id)?.bone; if (b && !single.has(b)) single.set(b, [before, skeleton].map((doc) => organTree(read(doc.getRoot().listNodes().find((n) => n.getMesh() && n.getName() === b))).tree)); return single.get(b); };
    await pack(tier, 'attachments', (doc) => each(doc, (node, id) => { const m = read(node); drape(m, [flat, bones], own(id), t.skeleton[0], 6); write(doc, node, m); }));
    await pack(tier, 'muscles', (doc) => each(doc, (node, id) => {
      const flat = APONEUROSIS[id.replace(/-[lr]$/, '')], bends = !BROAD.test(id) && node.getMesh().listPrimitives().some((p) => p.getMaterial().getName() === 'tendon');
      const m = read(node), c = mend(m);
      if (!FACETED.test(id) && !flat && !bends && !m.mended && !c) return;
      if (FACETED.test(id)) shade(m, 50);
      if (bends) supple(m, { ultra: 4.5, high: 6.5, lite: 10 }[tier]);
      if (flat) aponeurosis(doc, node, m, flat, { ultra: 2.3, high: 3.4, lite: 5.5 }[tier]);
      write(doc, node, m);
    }));
    await pack(tier, 'viscera', (doc) => {
      const organ = new Map();
      each(doc, (node, id) => { const m = read(node); mend(m); round(m, t.soft); organ.set(id, m); });
      console.log(tier, 'viscera', dock([...organ].filter(([id]) => /bronch|trachea|colon|caecum|ileum|jejunum|duodenum|oesophagus|ureter|urethra|duct/.test(id)).map((x) => x[1])), 'joints closed');
      lift(organ.get('transverse-colon'), [organTree(organ.get('stomach'))], 1.3 * MM);
      const liver = organTree(organ.get('liver'));
      const under = ['stomach', 'duodenum', 'jejunum', 'transverse-colon', 'liver', 'pancreas'].filter((id) => organ.has(id)).map((id) => organTree(organ.get(id)));
      each(doc, (node, id) => {
        const m = organ.get(id);
        if (/omentum|mesocolon|mesentery/.test(id) && lift(m, under)) shade(m, 70);
        if (/segment-of-liver/.test(id)) lift(m, [liver], -0.7 * MM);
        write(doc, node, m);
      });
    });
    await pack(tier, 'vessels', (doc) => {
      const kind = new Map();
      each(doc, (node) => { const m = read(node), k = m.prims[0].pr.getMaterial().getName(), n = m.P.length; round(m, t.soft); (kind.get(k) ?? kind.set(k, []).get(k)).push([node, m, m.P.length > n]); });
      for (const [k, list] of kind) { console.log(tier, 'vessels', k, dock(list.map((x) => x[1])), 'joints closed'); for (const [node, m, changed] of list) if (changed || m.docked) write(doc, node, m); }
    });
    await pack(tier, 'nerves', (doc) => {
      const all = [];
      each(doc, (node, id) => { const m = read(node), n = m.P.length, flat = FACETED.test(id); if (flat) shade(m, 50); round(m, t.soft); all.push([node, m, flat || m.P.length > n]); });
      console.log(tier, 'nerves', dock(all.map((x) => x[1])), 'joints closed');
      for (const [node, m, changed] of all) if (changed || m.docked) write(doc, node, m);
    });
  }
  const file = path.join(models, '../data/catalog.json');
  if (!process.env.DRY && fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8'), catalog = JSON.parse(text);
    for (const x of catalog.structures ?? catalog) if (APONEUROSIS[x.k] && !x.mats.includes('tendon')) x.mats.push('tendon');
    const now = JSON.stringify(catalog);
    if (now !== text.trim()) { fs.writeFileSync(file, now); console.log('catalog.json: aponeuroses of', Object.keys(APONEUROSIS).length, 'muscles'); }
  }
}
