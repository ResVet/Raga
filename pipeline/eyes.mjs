// The eyes:  node pipeline/eyes.mjs [ultra high lite]
//
// The source model has the muscles, lids and bones of the orbit, but no eyeball that may be shared under this
// licence, so the face looked out of empty sockets. An eyeball is a body of revolution whose measurements stand in
// every textbook, so it is made here from scratch: each coat is an outline (distance from the axis, height along it,
// in mm) that is turned around the axis. Only three places in the model decide where it sits: the inner faces of the
// four straight muscles, the lids, and the end of the optic nerve.
//
//   1  Writes senses.glb for every tier: eleven parts for each eye, the left one mirrored, with baked shade from the lids.
//   2  Takes the leftover ring of zonular fibres out of nerves.glb (a new one is in step 1) and ends the optic nerve
//      at the back of the sclera instead of inside the globe.
//   3  Lays the ends of the four straight muscles flat on the globe.
//   4  Files the parts in catalog.json.
//
// Can be repeated. Afterwards: rig/geometry.mjs nerves, then rig/follow.mjs.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { Document } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { io, models, TIERS, read, write, shade, triangles, unit, cross, dot, MM, RAD } from './refine.mjs';

const AT = [-30.2, 1590.6, 65.4]; // centre of the right globe in mm; it looks straight ahead (z)
const R = 11.7; // outer radius of the sclera
const SIDES = { ultra: 128, high: 84, lite: 44 };
const LIMBUS = 30, ORA = 62; // degrees from the axis: where the cornea begins, where the retina ends

// ------------------------------------------------------------------ outlines, from the front along the outside to the back
const arc = (r, from, to, n, z = 0) => Array.from({ length: n + 1 }, (_, i) => { const a = (from + ((to - from) * i) / n) * RAD; return [Math.abs(r * Math.sin(a)) < 1e-9 ? 0 : r * Math.sin(a), z + r * Math.cos(a)]; });
const soft = (x, x0, y0, x1, y1) => { const t = Math.min(1, Math.max(0, (x - x0) / (x1 - x0))); return y0 + (y1 - y0) * t * t * (3 - 2 * t); };
/** thickness of the sclera: 0.7 at the limbus, thinnest at the equator, 1 at the back */
const wall = (a) => (a < 90 ? soft(a, LIMBUS, 0.7, 90, 0.5) : soft(a, 90, 0.5, 170, 1));
const inside = (a, d) => { const r = R - wall(a) - d; return [a === 180 ? 0 : r * Math.sin(a * RAD), r * Math.cos(a * RAD)]; };
const along = (from, to, n, d) => Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return inside(a, typeof d === 'function' ? d(a) : d); });

function outlines(fine) {
  const n = (x) => Math.max(3, Math.round(x * fine));
  // cornea: 0.55 mm at the top, 0.7 at the edge; its front is more curved than the globe
  const rc = 7.8, zc = R * Math.cos(LIMBUS * RAD) - Math.sqrt(rc * rc - (R * Math.sin(LIMBUS * RAD)) ** 2), top = zc + rc;
  const edge = Math.asin((R * Math.sin(LIMBUS * RAD)) / rc) / RAD, ri = 6.75, zi = top - 0.55 - ri, re = (R - 0.7) * Math.sin(LIMBUS * RAD);
  const lens = { front: 9.02, back: 5.0 }, bulge = (r) => lens.front - (10 - Math.sqrt(100 - r * r)), hollow = (r) => lens.back + (6 - Math.sqrt(36 - r * r));
  const row = (from, to, k, f) => Array.from({ length: k + 1 }, (_, i) => { const r = from + ((to - from) * i) / k; return [r, f(r)]; });
  const fovea = (a) => (a > 172 ? 0.17 + 0.19 * (1 - Math.exp(-(((180 - a) / 3) ** 2))) : 0.36);
  return {
    sclera: [...arc(R, LIMBUS, 180, n(34)), ...along(180, LIMBUS, n(20), 0)],
    cornea: [...arc(rc, 0, edge, n(14), zc), ...arc(ri, Math.asin(re / ri) / RAD, 0, n(8), zi)],
    // the front of the iris is highest at the collarette, a third of the way out
    iris: [[2.3, 9.06], [2.18, 9.18], [2.3, 9.31], [2.6, 9.44], [2.95, 9.55], [3.3, 9.58], [3.7, 9.5], [4.3, 9.42], [5.0, 9.3], [5.62, 9.12], [5.72, 8.96], [5.55, 8.8], [4.4, 8.86], [3.3, 8.94]],
    'ciliary-body': [[5.72, 9.18], ...along(32, ORA, n(10), 0.02), ...along(ORA, 54, n(4), (a) => 0.3 + (ORA - a) * 0.02), [7.75, 6.75], [7.0, 7.25], [6.45, 7.85], [6.15, 8.45], [5.78, 8.75]],
    choroid: [...along(ORA, 180, n(18), 0.03), ...along(180, ORA, n(18), 0.33)],
    retina: [...along(ORA, 180, n(18), 0.35), ...along(180, 172, 4, (a) => 0.35 + fovea(a)), ...along(172, ORA, n(17), 0.71).slice(1)],
    lens: [...row(0, 4.62, n(12), bulge), [4.8, 7.72], [4.84, 7.55], [4.78, 7.38], ...row(4.6, 0, n(12), hollow)],
    'vitreous-body': [...row(0, 4.5, n(8), (r) => hollow(r) - 0.05), [5.6, 6.75], [7.4, 6.2], [8.8, 5.3], ...along(ORA + 2, 180, n(18), 0.75)],
  };
}
/** the ciliary processes: 72 ridges on the inner side, highest in the middle of the bulge */
const folds = (r, z, a) => (z > 6.4 && z < 8.6 && r < 8 ? 0.42 * Math.sin(((z - 6.4) / 2.2) * Math.PI) * (0.5 - 0.5 * Math.cos(72 * a)) ** 0.7 : 0);

/** Turns an outline around the axis; a point on the axis becomes one point. */
function turn(line, sides, bend) {
  const P = [], I = [], rings = [];
  for (const [r, z] of line) {
    const first = P.length;
    if (r === 0) P.push([0, 0, z]);
    else for (let k = 0; k < sides; k++) { const a = (k / sides) * 2 * Math.PI, q = r - (bend ? bend(r, z, a) : 0); P.push([q * Math.cos(a), q * Math.sin(a), z]); }
    rings.push([first, r === 0 ? 1 : sides]);
  }
  const closed = line[0][0] !== 0, last = closed ? line.length : line.length - 1;
  for (let i = 0; i < last; i++) {
    const [a, na] = rings[i], [b, nb] = rings[(i + 1) % line.length];
    if (na === 1 && nb === 1) continue;
    for (let k = 0; k < sides; k++) {
      const q = (k + 1) % sides, a0 = na === 1 ? a : a + k, a1 = na === 1 ? a : a + q, b0 = nb === 1 ? b : b + k, b1 = nb === 1 ? b : b + q;
      if (na > 1) I.push(a0, b0, a1);
      if (nb > 1) I.push(a1, b0, b1);
    }
  }
  return { P, I };
}
/** Triangles must look outwards: the volume tells. */
function outwards({ P, I }) {
  let v = 0;
  for (let t = 0; t < I.length; t += 3) v += dot(P[I[t]], cross(P[I[t + 1]], P[I[t + 2]]));
  if (v < 0) for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
  return { P, I };
}
/** The fibres that hold the lens: thin rods from the valleys between the processes to the rim of the lens. */
function fibres(count, thick) {
  const P = [], I = [];
  for (let k = 0; k < count; k++) {
    const a = ((k + 0.5) / count) * 2 * Math.PI, front = k % 2 === 0, u = [Math.cos(a), Math.sin(a)];
    const from = front ? [6.62, 7.95] : [7.3, 7.0], to = front ? [4.6, 7.93] : [4.62, 7.22], o = P.length;
    for (const [r, z] of [from, to]) for (let q = 0; q < 3; q++) { const w = (q / 3) * 2 * Math.PI, s = Math.cos(w) * thick, h = Math.sin(w) * thick; P.push([r * u[0] - s * u[1], r * u[1] + s * u[0], z + h]); }
    for (let q = 0; q < 3; q++) { const n = (q + 1) % 3; I.push(o + q, o + n, o + 3 + q, o + n, o + 3 + n, o + 3 + q); }
    I.push(o, o + 2, o + 1, o + 3, o + 4, o + 5);
  }
  return outwards({ P, I });
}
/** The caruncle lies in the inner corner between the lids. */
function caruncle(fine) {
  const g = new THREE.SphereGeometry(1, Math.round(28 * fine), Math.round(18 * fine)), p = g.getAttribute('position'), at = new Map(), P = [], w = [];
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i)], key = v.map((x) => Math.round(x * 1e4)).join();
    if (!at.has(key)) { at.set(key, P.length); const b = 1 + 0.05 * Math.sin(v[0] * 7 + 1) * Math.sin(v[1] * 6) + 0.04 * Math.sin(v[2] * 8 + v[1] * 5); P.push([11.7 + v[0] * 1.8 * b, -0.3 + v[1] * 2.3 * b, 7.7 + v[2] * 2.7 * b]); }
    w.push(at.get(key));
  }
  const I = [], x = g.getIndex().array;
  for (let t = 0; t < x.length; t += 3) { const q = [w[x[t]], w[x[t + 1]], w[x[t + 2]]]; if (new Set(q).size === 3) I.push(...q); }
  return outwards({ P, I });
}

/**
 * The conjunctiva between the edge of the lids and the globe. The opening is read off the skin from in front; `d` is
 * the way from its edge inwards. For the first millimetre the sheet stays at the level of the lid (that is how thick
 * its edge is), then it drops to the globe; in the corners, where there is no globe behind, to a shallow floor.
 */
function conjunctiva(step) {
  const front = (list) => {
    const P = [], I = [];
    for (const n of list) { const m = read(n), o = P.length / 3; for (const q of m.P) P.push(...q.map((v, k) => v / MM - AT[k])); for (const p of m.prims) for (const i of p.I) I.push(o + p.w[i]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setIndex(I);
    const tree = new MeshBVH(g), ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
    return (x, y) => { ray.origin.set(x, y, 60); const h = tree.raycastFirst(ray, THREE.DoubleSide); return h && h.point.z > -2 ? h.point.z : null; };
  };
  const lid = front(skin), under = front(lids), F = 0.1, W = 340, H = 220, X0 = -16, Y0 = -11;
  // the opening on a fine grid: 1 inside, softened so that its edge is a smooth line
  let mask = new Float32Array(W * H);
  const seen = new Uint8Array(W * H), todo = [Math.round(-Y0 / F) * W + Math.round(-X0 / F)];
  while (todo.length) { const c = todo.pop(), x = c % W, y = (c - x) / W; if (x < 1 || y < 1 || x > W - 2 || y > H - 2 || seen[c]) continue; seen[c] = 1; if (lid(X0 + x * F, Y0 + y * F) !== null) continue; mask[c] = 1; todo.push(c + 1, c - 1, c + W, c - W); }
  for (let k = 0; k < 10; k++) { const b = mask.slice(); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const c = y * W + x; b[c] = (mask[c] * 4 + mask[c + 1] + mask[c - 1] + mask[c + W] + mask[c - W]) / 8; } mask = b; }
  const rim = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const a = mask[y * W + x] - 0.5, b = mask[(y + dy) * W + x + dx] - 0.5;
    if (a > 0 === b > 0) continue;
    const t = a / (a - b), px = X0 + (x + dx * t) * F, py = Y0 + (y + dy * t) * F, out = a > 0 ? 1 : -1;
    let z = null;
    for (let k = 2; k < 9 && z === null; k++) z = lid(px + dx * out * k * F, py + dy * out * k * F);
    if (z !== null) rim.push([px, py, z]);
  }
  const at = (x, y) => {
    let near = 1e9, sum = 0, all = 0;
    for (const q of rim) { const e = (q[0] - x) ** 2 + (q[1] - y) ** 2, w = 1 / (e + 0.05) ** 2; near = Math.min(near, e); sum += w * q[2]; all += w; }
    const gx = Math.min(W - 2, Math.max(1, Math.round((x - X0) / F))), gy = Math.min(H - 2, Math.max(1, Math.round((y - Y0) / F)));
    const d = Math.sqrt(near) * (mask[gy * W + gx] > 0.5 ? 1 : -1), L = sum / all, r = Math.hypot(x, y);
    // the highest point of the muscles in the neighbourhood, so that none of them comes through between two points of the sheet
    const m = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([i, j]) => under(x + i * step * 0.8, y + j * step * 0.8)).reduce((a, b) => (b === null ? a : a === null ? b : Math.max(a, b)), null);
    const dome = R * Math.cos(LIMBUS * RAD) - Math.sqrt(7.8 ** 2 - (R * Math.sin(LIMBUS * RAD)) ** 2); // centre of the curve of the cornea
    const globe = r < R * Math.sin(LIMBUS * RAD) ? dome + Math.sqrt(7.8 ** 2 - r * r) : r < 10.9 ? Math.sqrt(R * R - r * r) : Math.sqrt(R * R - 10.9 ** 2) - (r - 10.9);
    let z = L - 0.35 + (Math.max(globe - 0.5, L - 4.6) - L + 0.35) * soft(d, 0.5, 0, 1.9, 1);
    if (m !== null && d > 0) z = Math.max(z, m + 0.12);
    if (d < 0) z += (Math.min(z, m === null ? z - 0.6 : m + 0.05) - z) * soft(-d, 0, 0, 0.9, 1);
    return { d, z, globe: r > 10.7 ? -99 : globe, least: m !== null && d > 0 ? m + 0.04 : -99 };
  };
  const P = [], V = [], I = [], nx = Math.ceil(31 / step), ny = Math.ceil(20 / step), id = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const x = -15 + i * step + (j % 2) * step * 0.5, y = -10 + j * step, v = at(x, y); if (v.d < -2 * step - 0.9) continue; id[j * (nx + 1) + i] = P.length; P.push([x, y, v.z]); V.push(v); }
  // the edges of the muscles below leave steps in the sheet: they are evened out
  for (let k = 0; k < 5; k++) {
    const z = P.map((p) => p[2]);
    for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) {
      const c = id[j * (nx + 1) + i], o = j % 2, near = [[j, i - 1], [j, i + 1], [j - 1, i - 1 + o], [j - 1, i + o], [j + 1, i - 1 + o], [j + 1, i + o]].map(([b, a]) => id[b * (nx + 1) + a]).filter((q) => q >= 0);
      if (c >= 0 && near.length === 6) P[c][2] = Math.max(V[c].least, z[c] * 0.4 + (near.reduce((q, n) => q + z[n], 0) / 6) * 0.6);
    }
  }
  V.forEach((v, i) => { v.up = P[i][2] - v.globe; });
  // cut off along two smooth lines: 0.9 mm under the lid, and where the sheet meets the globe (the cornea is clear, so its end would show)
  const cut = new Map();
  const trim = (poly, f, name) => {
    const out = [];
    poly.forEach((a, c) => {
      const b = poly[(c + 1) % poly.length], u = f(V[a]), v = f(V[b]);
      if (u >= 0) out.push(a);
      if (u >= 0 === v >= 0) return;
      const k = name + (a < b ? `${a}_${b}` : `${b}_${a}`);
      if (!cut.has(k)) { const t = u / (u - v); cut.set(k, P.length); P.push(P[a].map((q, i) => q + (P[b][i] - q) * t)); V.push({ d: V[a].d + (V[b].d - V[a].d) * t, up: V[a].up + (V[b].up - V[a].up) * t }); }
      out.push(cut.get(k));
    });
    return out;
  };
  const tri = (...t) => {
    if (t.some((a) => a < 0)) return;
    const poly = trim(trim(t, (v) => v.d + 0.9, 'lid'), (v) => v.up + 0.03, 'globe');
    for (let c = 2; c < poly.length; c++) I.push(poly[0], poly[c - 1], poly[c]);
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = id[j * (nx + 1) + i], b = id[j * (nx + 1) + i + 1], c = id[(j + 1) * (nx + 1) + i], e = id[(j + 1) * (nx + 1) + i + 1];
    if (j % 2) { tri(a, b, e); tri(a, e, c); } else { tri(a, b, c); tri(b, e, c); }
  }
  const used = new Map(), Q = [];
  for (let t = 0; t < I.length; t++) { if (!used.has(I[t])) { used.set(I[t], Q.length); Q.push(P[I[t]]); } I[t] = used.get(I[t]); }
  return { P: Q, I };
}

const EYE = ['Nervous system & Sense organs', 'Sense organs', 'Eye', 'Eyeball'];
// pull: how far (mm) a part moves forwards when the model is taken apart, so that the coats leave each other
const PARTS = {
  sclera: { en: 'Sclera', la: 'Sclera', mats: ['sclera'] },
  cornea: { pull: 78, en: 'Cornea', la: 'Cornea', mats: ['cornea'] },
  choroid: { pull: 22, en: 'Choroid', la: 'Choroidea', mats: ['uvea'] },
  'ciliary-body': { pull: 61, en: 'Ciliary body', la: 'Corpus ciliare', mats: ['uvea'] },
  iris: { pull: 74, en: 'Iris', la: 'Iris', mats: ['iris', 'pupil'] },
  retina: { pull: 40, en: 'Retina', la: 'Retina', mats: ['retina'] },
  lens: { pull: 70, en: 'Lens', la: 'Lens', mats: ['lens'] },
  'zonular-fibres': { pull: 65, en: 'Zonular fibres', la: 'Fibrae zonulares', mats: ['ligament'] },
  'vitreous-body': { pull: 58, en: 'Vitreous body', la: 'Corpus vitreum', mats: ['vitreous'] },
  conjunctiva: { pull: 86, en: 'Conjunctiva', la: 'Tunica conjunctiva', mats: ['conjunctiva'], path: [...EYE.slice(0, 3), 'Accessory visual structures'], open: true },
  'lacrimal-caruncle': { pull: 86, en: 'Lacrimal caruncle', la: 'Caruncula lacrimalis', mats: ['conjunctiva'], path: [...EYE.slice(0, 3), 'Accessory visual structures'] },
};

const packing = (doc, tier) => doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: tier === 'ultra' ? EXTMeshoptCompression.EncoderMethod.QUANTIZE : EXTMeshoptCompression.EncoderMethod.FILTER });
const want = process.argv.slice(2).filter((a) => TIERS[a]), tiers = want.length ? want : Object.keys(TIERS);

// ------------------------------------------------------------------ the tendons of the straight muscles lie flat on the globe
for (const tier of tiers) {
  const file = path.join(models, TIERS[tier].dir, 'muscles.glb'), doc = await io.read(file);
  let n = 0;
  for (const node of doc.getRoot().listNodes()) {
    if (!/^(superior|inferior|medial|lateral)-rectus-muscle-[lr]$/.test(node.getName())) continue;
    const m = read(node), s = node.getName().endsWith('r') ? 1 : -1;
    let k = 0;
    for (const p of m.P) {
      const v = [(p[0] * s) / MM - AT[0], p[1] / MM - AT[1], p[2] / MM - AT[2]], far = Math.hypot(...v), most = R + soft(v[2], -4, 1.6, 4.5, 0.3);
      if (v[2] < -4 || far < most + 0.06) continue;
      for (let i = 0; i < 3; i++) v[i] *= most / far;
      p[0] = (v[0] + AT[0]) * MM * s; p[1] = (v[1] + AT[1]) * MM; p[2] = (v[2] + AT[2]) * MM; k++;
    }
    if (k) { shade(m, 60); write(doc, node, m); n += k; }
  }
  if (!n) continue;
  packing(doc, tier);
  await io.write(file, doc);
  console.log(tier.padEnd(6), 'muscles', n, 'points of the eye muscles laid on the globe');
}

// ------------------------------------------------------------------ the shade that the lids throw on the globe
const lids = (await io.read(path.join(models, 'muscles.glb'))).getRoot().listNodes().filter((n) => n.getMesh() && /^((palpebral|orbital)-part-of-orbicularis-oculi|(superior|inferior)-tarsus|(superior|inferior|medial|lateral)-rectus-muscle|(superior|inferior)-oblique-muscle|levator-palpebrae-superioris)-r$/.test(n.getName()));
const skin = (await io.read(path.join(models, 'skin.glb'))).getRoot().listNodes().filter((n) => n.getMesh() && /^(orbital-region|infra-orbital-region|nasal-region|eyebrow|frontal-region)-r$/.test(n.getName()));
function shader(own) {
  const P = [], I = [];
  const add = (Q, J) => { const o = P.length / 3; for (const p of Q) P.push(...p); for (const i of J) I.push(o + i); };
  for (const n of skin) { const m = read(n); for (const p of m.prims) add(m.P.map((q) => q.map((v) => v / MM)), p.I.map((i) => p.w[i])); }
  for (const m of own) add(m.P.map((p) => p.map((v, k) => v + AT[k])), m.I);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setIndex(I);
  const tree = new MeshBVH(g), ray = new THREE.Ray(), RAYS = 128, FAR = 16;
  return (p, n) => {
    const s = unit(Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0])), t = cross(n, s);
    let dark = 0;
    for (let i = 0; i < RAYS; i++) {
      const u = (i + 0.5) / RAYS, a = i * 2.399963, r = Math.sqrt(u), h = Math.sqrt(1 - u), d = [0, 1, 2].map((k) => s[k] * r * Math.cos(a) + t[k] * r * Math.sin(a) + n[k] * h);
      ray.origin.set(...p.map((v, k) => v + AT[k] + n[k] * 0.04)); ray.direction.set(...d);
      const hit = tree.raycastFirst(ray, THREE.DoubleSide, 0, FAR);
      if (hit) dark += 1 - (hit.distance / FAR) ** 2;
    }
    return 1 - dark / RAYS;
  };
}

// ------------------------------------------------------------------ 1: senses.glb
for (const tier of tiers) {
  const dir = path.join(models, TIERS[tier].dir), sides = SIDES[tier], fine = { ultra: 1, high: 0.7, lite: 0.4 }[tier], line = outlines(fine);
  const doc = new Document(), scene = doc.createScene('senses'), buffer = doc.createBuffer(), mats = new Map();
  doc.getRoot().setDefaultScene(scene);
  const material = (name) => mats.get(name) ?? mats.set(name, doc.createMaterial(name)).get(name);
  const blank = () => doc.createPrimitive()
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(3)).setBuffer(buffer))
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Int16Array(3)).setNormalized(true).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Int8Array(3)).setNormalized(true).setBuffer(buffer))
    .setAttribute('_AO', doc.createAccessor().setType('SCALAR').setArray(new Uint8Array(1)).setNormalized(true).setBuffer(buffer));
  const shape = {};
  for (const [k, l] of Object.entries(line)) shape[k] = outwards(k === 'ciliary-body' ? turn(l, tier === 'ultra' ? 288 : tier === 'high' ? 216 : 144, folds) : turn(l, /sclera|cornea|iris/.test(k) ? sides : Math.round(sides * 0.75)));
  shape['zonular-fibres'] = fibres(tier === 'lite' ? 72 : 144, tier === 'lite' ? 0.06 : 0.04);
  shape['lacrimal-caruncle'] = caruncle(fine);
  shape.conjunctiva = conjunctiva({ ultra: 0.34, high: 0.42, lite: 0.7 }[tier]);
  const lit = shader([shape.sclera, shape['lacrimal-caruncle'], shape.conjunctiva]), byLids = shader([]);
  for (const [k, part] of Object.entries(PARTS)) {
    const pieces = [shape[k]];
    // the pupil is an opening; the dark inside of the eye behind it is a plain black disc in the opening
    if (k === 'iris') pieces.push({ P: [[0, 0, 9.12], ...Array.from({ length: sides }, (_, i) => [2.34 * Math.cos((i / sides) * 2 * Math.PI), 2.34 * Math.sin((i / sides) * 2 * Math.PI), 9.12])], I: Array.from({ length: sides }, (_, i) => [0, i + 1, ((i + 1) % sides) + 1]).flat() });
    const m = { P: [], prims: [] };
    pieces.forEach(({ P, I }) => { const o = m.P.length; m.P.push(...P); const w = P.map((_, i) => o + i); m.prims.push({ w, I: [...I], N: P.map(() => [0, 0, 1]), A: P.map(() => 1) }); });
    shade(m, k === 'conjunctiva' ? 180 : 38);
    const open = /^(sclera|cornea|iris|conjunctiva|lacrimal-caruncle)$/.test(k);
    for (const p of m.prims) p.A = p.w.map((id, i) => { const q = m.P[id]; return !open ? 0.88 : k !== 'sclera' ? lit(q, p.N[i]) : Math.hypot(...q) < R - 0.05 ? 0.6 : 0.4 + 0.6 * byLids(q, p.N[i]); });
    for (const side of ['r', 'l']) {
      const s = side === 'r' ? 1 : -1, id = `${k}-${side}`, mesh = doc.createMesh(id), node = doc.createNode(id).setMesh(mesh);
      scene.addChild(node);
      const prims = m.prims.map((p, i) => {
        const pr = blank().setMaterial(material(part.mats[i])), I = [...p.I];
        mesh.addPrimitive(pr);
        if (s < 0) for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
        return { pr, w: p.w, N: p.N.map((v) => [v[0] * s, v[1], v[2]]), A: p.A, I };
      });
      write(doc, node, { P: m.P.map((p) => [(p[0] + AT[0]) * MM * s, (p[1] + AT[1]) * MM, (p[2] + AT[2]) * MM]), prims });
    }
  }
  packing(doc, tier);
  const file = path.join(dir, 'senses.glb');
  await io.write(file, doc);
  console.log(tier.padEnd(6), 'senses', triangles(doc), 'triangles', (fs.statSync(file).size / 1e3).toFixed(0), 'KB');

  // ---------------------------------------------------------------- 2: the nerves
  const nf = path.join(dir, 'nerves.glb'), nerves = await io.read(nf), was = fs.statSync(nf).size;
  let gone = 0, moved = 0;
  for (const node of nerves.getRoot().listNodes()) {
    const id = node.getName();
    if (/^zonular-fibres-[lr]$/.test(id)) {
      const mesh = node.getMesh();
      node.dispose();
      if (mesh && !mesh.listParents().some((x) => x.propertyType === 'Node')) { mesh.listPrimitives().forEach((p) => p.dispose()); mesh.dispose(); }
      gone++;
    } else if (/^optic-nerve-ii-[lr]$/.test(id)) {
      const m = read(node), s = id.endsWith('r') ? 1 : -1;
      let n = 0;
      for (const p of m.P) {
        const x = (p[0] * s) / MM - AT[0], y = p[1] / MM - AT[1], z = p[2] / MM - AT[2], back = -Math.sqrt(Math.max(0, (R - 0.45) ** 2 - x * x - y * y));
        if (Math.hypot(x, y) < R - 1 && z > back + 0.02) { p[2] = (back + AT[2]) * MM; n++; }
      }
      if (n) { shade(m, 60); write(nerves, node, m); moved += n; }
    }
  }
  if (gone || moved) {
    for (const a of nerves.getRoot().listAccessors()) if (!a.listParents().some((x) => x.propertyType === 'Primitive')) a.dispose();
    packing(nerves, tier);
    await io.write(nf, nerves);
    console.log(tier.padEnd(6), 'nerves', gone, 'leftovers out,', moved, 'points of the optic nerve moved back,', (was / 1e6).toFixed(2), '->', (fs.statSync(nf).size / 1e6).toFixed(2), 'MB');
  }
}

// ------------------------------------------------------------------ 4: the catalogue
const file = path.join(models, '../data/catalog.json'), catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
const mine = new Set(Object.keys(PARTS));
catalog.structures = catalog.structures.filter((s) => !(mine.has(s.k) && (s.pack === 'senses' || s.k === 'zonular-fibres')));
for (const [k, p] of Object.entries(PARTS)) for (const side of ['r', 'l']) {
  if (catalog.structures.some((s) => s.id === `${k}-${side}`)) throw new Error(`${k}-${side} is taken`);
  catalog.structures.push({ id: `${k}-${side}`, k, en: p.en, la: p.la, side, pack: 'senses', mats: p.mats, path: p.path ?? EYE, ...(p.open ? { open: true } : {}), on: 'sphenoid-bone', ...(p.pull ? { pull: p.pull * MM } : {}) });
}
for (const g of new Set(Object.values(PARTS).flatMap((p) => p.path ?? EYE))) if (!catalog.groups[g]) throw new Error(`no group ${g}`);
fs.writeFileSync(file, JSON.stringify(catalog));
console.log('catalogue:', mine.size * 2, 'parts of the eyes');
