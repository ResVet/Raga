// Rounds off what is still angular in the finished packs:  node pipeline/refine.mjs [ultra high lite]
//
// The source model is coarse in places: the outline of a phalanx or of the calcaneus shows its corners, many
// ligaments are plain boxes of twelve triangles, and a few sheets are shaded facet by facet. This step works on
// the files in public/models and leaves every vertex that was there where it is. What it does:
//
//   1  bones, joints and skin: edges that turn a corner are split and the new points moved out onto the curve
//      that the normals at both ends describe (the edge rule of PN triangles, Vlachos et al. 2001)
//   2  ligaments that are boxes: rounded, with ends that run out into the bone
//   3  sheets shaded facet by facet: one smooth surface, except across real edges
//   4  attachment areas: laid onto the rounded bones again, at the height they had
//   5  the three flat muscles of the belly are flesh up to the linea alba in the source. Their aponeuroses, which
//      form the sheath of the rectus, get the material of a tendon (and catalog.json says so)
//   6  tendons that pass over a joint: long edges are split, so that they bend in a curve
//   7  normals without a length, which are drawn as black dots, are worked out anew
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
  ultra: { dir: 'ultra/', skeleton: [0.09, 3], joints: [0.15, 3], skin: [0.2, 2], band: 800 },
  high: { dir: '', skeleton: [0.17, 2], joints: [0.25, 2], skin: [0.35, 1], band: 260 },
  lite: { dir: 'lite/', skeleton: [0.35, 1], joints: [0.5, 1], skin: [0.8, 1], band: 70 },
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
    return { pr, w, N, A, I: [...pr.getIndices().getArray()] };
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

const triangles = (doc) => doc.getRoot().listMeshes().reduce((s, m) => s + m.listPrimitives().reduce((v, p) => v + p.getIndices().getCount() / 3, 0), 0);
export { io, models, TIERS, FACETED, SLAB, read, write, round, split, shade, parts, band, boneTree, pointNormals, triangles, att, MM, RAD, sub, dot, cross, len, unit };

// ------------------------------------------------------------------ run
async function pack(tier, name, change) {
  const file = path.join(models, TIERS[tier].dir, `${name}.glb`), doc = await io.read(file);
  if (doc.getRoot().getExtras().refined) { console.log(tier, name, 'has been refined before'); return doc; }
  const size = fs.statSync(file).size, before = triangles(doc);
  await change(doc);
  doc.getRoot().setExtras({ ...doc.getRoot().getExtras(), refined: 1 });
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: tier === 'ultra' ? EXTMeshoptCompression.EncoderMethod.QUANTIZE : EXTMeshoptCompression.EncoderMethod.FILTER });
  if (!process.env.DRY) await io.write(file, doc);
  console.log(tier.padEnd(6), name.padEnd(12), before, '->', triangles(doc), 'triangles', (size / 1e6).toFixed(2), '->', (process.env.DRY ? 0 : fs.statSync(file).size / 1e6).toFixed(2), 'MB');
  return doc;
}

/** 4: an area painted on a bone follows its new surface at the height it had over the old one. */
function drape(m, old, now, off, passes) {
  const hit = {}, v = new THREE.Vector3(), reach = 4 * MM;
  const on = (tree, p) => { hit.point = null; tree.closestPointToPoint(v.set(...p), hit, 0, reach); return hit.point && hit.distance < reach ? [hit.point.toArray(), tree.normal(hit.faceIndex)] : null; };
  const h = m.P.map((p) => { const q = on(old, p); return q ? Math.max(0, dot(sub(p, q[0]), q[1])) : NaN; });
  const lay = (p, up) => { if (Number.isNaN(up)) return p; const q = on(now, p); return q ? q[0].map((x, j) => x + q[1][j] * up) : p; };
  m.P = m.P.map((p, i) => lay(p, h[i]));
  for (let k = 0; k < passes; k++) {
    const before = m.P.length;
    split(m, (a, b) => {
      const p = [0, 1, 2].map((j) => (m.P[a][j] + m.P[b][j]) / 2), up = (h[a] + h[b]) / 2, q = lay(p, up);
      if (len(sub(p, q)) < off * MM) return null;
      h.push(up);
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
    const flat = boneTree(await io.read(path.join(models, t.dir, 'skeleton.glb')));
    const skeleton = await pack(tier, 'skeleton', (doc) => each(doc, (node) => { const m = read(node), n = m.P.length; round(m, t.skeleton); if (m.P.length > n || m.mended) write(doc, node, m); }));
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
    await pack(tier, 'attachments', (doc) => each(doc, (node) => { const m = read(node); drape(m, flat, bones, t.skeleton[0], 3); write(doc, node, m); }));
    await pack(tier, 'muscles', (doc) => each(doc, (node, id) => {
      const flat = APONEUROSIS[id.replace(/-[lr]$/, '')], bends = !BROAD.test(id) && node.getMesh().listPrimitives().some((p) => p.getMaterial().getName() === 'tendon');
      const m = read(node);
      if (!FACETED.test(id) && !flat && !bends && !m.mended) return;
      if (FACETED.test(id)) shade(m, 50);
      if (bends) supple(m, { ultra: 4.5, high: 6.5, lite: 10 }[tier]);
      if (flat) aponeurosis(doc, node, m, flat, { ultra: 2.3, high: 3.4, lite: 5.5 }[tier]);
      write(doc, node, m);
    }));
    await pack(tier, 'nerves', (doc) => each(doc, (node, id) => { if (!FACETED.test(id)) return; const m = read(node); shade(m, 50); write(doc, node, m); }));
  }
  const file = path.join(models, '../data/catalog.json');
  if (!process.env.DRY && fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8'), catalog = JSON.parse(text);
    for (const x of catalog.structures ?? catalog) if (APONEUROSIS[x.k] && !x.mats.includes('tendon')) x.mats.push('tendon');
    const now = JSON.stringify(catalog);
    if (now !== text.trim()) { fs.writeFileSync(file, now); console.log('catalog.json: aponeuroses of', Object.keys(APONEUROSIS).length, 'muscles'); }
  }
}
