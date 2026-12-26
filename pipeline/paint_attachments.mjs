// Origins and insertions that the source model has no painted area for:  node pipeline/paint_attachments.mjs [ultra high lite]
//
// The areas of the source are good where they exist, but about sixty ends of muscles have none, and some are filed
// under a name that no muscle has. This step runs after refine.mjs, can be repeated, and does two things:
//
//   1  Areas are filed under the muscle they belong to. One that several muscles share (the common origin of the
//      flexors, the tendon of the quadriceps) lists all of them in `with`.
//   2  A missing area is worked out from the model: the part of the bone that the muscle or its tendon touches,
//      within a distance given below, cut out along a smooth line and laid just above the bone. The left side is
//      the mirror image. The table says which bone the textbooks (Gray's Anatomy, Moore) name for each end.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { io, models, TIERS, read, write, split, organTree, MM, sub, dot, len, unit } from './refine.mjs';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';

await MeshoptSimplifier.ready;
const data = path.join(models, '../data');
const json = (f) => JSON.parse(fs.readFileSync(path.join(data, f), 'utf8'));

// ------------------------------------------------------------------ 1: whose area it is
const RENAME = {
  'flexor-carpi-ulnaris': 'flexor-carpi-ulnaris-muscle', 'adductor-pollicis': 'adductor-pollicis-muscle', 'pronator-teres': 'pronator-teres-muscle',
  'flexor-digitorum-superficialis': 'flexor-digitorum-superficialis-muscle', 'extensor-carpi-ulnaris': 'extensor-carpi-ulnaris-muscle',
};
// named after the wrong muscle: on the front of the ulna lies the deep flexor, on the border of the first metacarpal the
// opponens, and the medial cuneiform and the first metatarsal carry the tendon of the fibularis longus
const OWNER = {
  'ulnar-head-of-flexor-carpi-ulnaris-o': ['flexor-digitorum-profundus', 'origin'],
  'deep-head-of-flexor-pollicis-brevis-o1': ['opponens-pollicis-muscle', 'insertion'],
  'lateral-head-of-flexor-hallucis-brevis-o': ['fibularis-longus-muscle', 'insertion'], 'lateral-head-of-flexor-hallucis-brevis-o1': ['fibularis-longus-muscle', 'insertion'],
  'extensor-indicis-e': ['extensor-digitorum', 'insertion'],
};
// the dorsal aponeurosis of a finger or toe belongs to all extensors that end in it
const SHARED = {
  'extensor-digitorum-e3': ['extensor-indicis'], 'extensor-digitorum-e': ['extensor-digiti-minimi'],
  'extensor-digitorum-brevis-e': ['extensor-digitorum-longus'], 'extensor-digitorum-brevis-e1': ['extensor-digitorum-longus'], 'extensor-digitorum-brevis-e2': ['extensor-digitorum-longus'],
};
const QUADRICEPS = ['rectus-femoris-muscle', 'vastus-lateralis-muscle', 'vastus-medialis-muscle', 'vastus-intermedius-muscle'];
const WITH = {
  'common-flexor-tendon': ['pronator-teres-muscle', 'flexor-carpi-radialis', 'palmaris-longus-muscle', 'flexor-digitorum-superficialis-muscle', 'flexor-carpi-ulnaris-muscle'],
  'common-extensor-tendon': ['extensor-carpi-radialis-brevis', 'extensor-digitorum', 'extensor-digiti-minimi', 'extensor-carpi-ulnaris-muscle'],
  'quadriceps-femoris-muscle': QUADRICEPS, 'patellar-ligament-insertion': ['quadriceps-femoris-muscle', ...QUADRICEPS],
  'triceps-surae-muscle': ['gastrocnemius-muscle', 'lateral-head-of-gastrocnemius', 'medial-head-of-gastrocnemius', 'soleus-muscle', 'plantaris-muscle', 'calcaneal-tendon'],
  'trochanteric-insertion': ['obturator-internus', 'superior-gemellus-muscle', 'inferior-gemellus-muscle', 'obturator-externus'],
  'masseter': ['superficial-part-of-masseter', 'deep-part-of-masseter'],
  'levator-ani': ['iliococcygeus-muscle', 'pubococcygeus-muscle'],
  'erector-spinae': ['iliocostalis-lumborum-muscle', 'longissimus-thoracis-muscle'],
};

// ------------------------------------------------------------------ 2: the missing ends
// areas of the source that are too small to be made out, or only an outline; the table below has them again
const SMALL = new Set(['sartorius-muscle-o', ...['flexor-digitorum-profundus-e', 'flexor-digitorum-longus-e', 'extensor-digitorum-longus-e', 'levator-scapulae-o'].flatMap((k) => [k, `${k}1`, `${k}2`, `${k}3`]), 'plantar-interossei-muscles-e', 'plantar-interossei-muscles-e1', 'plantar-interossei-muscles-e2']);
// muscle | role | bones | distance in mm | options: mesh (when it is not called like the muscle), with, face (only the side of the bone that looks this way), rough (fewer triangles, for long borders),
// strip (from and to along a long bone as shares of its length from the upper or rear end, the side it faces, half its width in degrees),
// tip (mm around the hindmost point of a vertebra, on its spinous process), touch (a direction and mm around the point of the bone that lies furthest that way), mark (a landmark, mm around it, and how far the middle is moved from it)
const PP = (list, part) => list.map((n) => `proximal-phalanx-of-${n}-finger-of-${part}`).join(' ');
const RIB = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth'.split(' ').map((n) => `${n}-rib-r`);
const DP = (part) => ['second', 'third', 'fourth', 'fifth'].map((n) => `distal-phalanx-of-${n}-finger-of-${part}`).join(' ');
const PAINT = [
  ['levator-scapulae', 'origin', 'atlas-c1 axis-c2 vertebra-c3 vertebra-c4', 0, { touch: [[-1, 0, -0.35], 5] }],
  ['transverse-part-of-trapezius-muscle', 'origin', 'vertebra-c7 vertebra-t1 vertebra-t2 vertebra-t3', 0, { tip: 6.5 }],
  ['ascending-part-of-trapezius-muscle', 'origin', 'vertebra-t4 vertebra-t5 vertebra-t6 vertebra-t7 vertebra-t8 vertebra-t9 vertebra-t10 vertebra-t11 vertebra-t12', 0, { tip: 6.5 }],
  ['rhomboid-major-muscle', 'origin', 'vertebra-t2 vertebra-t3 vertebra-t4 vertebra-t5', 0, { tip: 6.5 }],
  ['rhomboid-minor-muscle', 'origin', 'vertebra-c7 vertebra-t1', 0, { tip: 6.5 }],
  ['subclavius-muscle', 'origin', 'first-rib-r costal-cartilage-of-first-rib-r', 1.8],
  ['latissimus-dorsi-muscle', 'origin', 'vertebra-t7 vertebra-t8 vertebra-t9 vertebra-t10 vertebra-t11 vertebra-t12', 0, { tip: 6.5 }],
  ['latissimus-dorsi-muscle', 'origin', 'ninth-rib-r tenth-rib-r eleventh-rib-r twelfth-rib-r', 1.5],
  ['latissimus-dorsi-muscle', 'insertion', 'humerus-r', 3],
  ['teres-major-muscle', 'insertion', 'humerus-r', 2.5],
  ['coracobrachialis-muscle', 'insertion', 'humerus-r', 2],
  ['ulnar-head-of-flexor-carpi-ulnaris', 'origin', 'ulna-r', 2],
  ['flexor-carpi-radialis', 'insertion', 'second-metacarpal-bone-r', 2],
  ['flexor-digitorum-profundus', 'insertion', DP('hand-r'), 0, { strip: [0.04, 0.34, [0, 0, 1], 48] }],
  ['extensor-carpi-ulnaris-muscle', 'insertion', 'fifth-metacarpal-bone-r', 2, { mesh: 'ulnar-head-of-extensor-carpi-ulnaris-r humeral-head-of-extensor-carpi-ulnaris-r' }],
  // the bellies of the model stop at the joint: the areas are laid on the base of the phalanx by hand
  ['flexor-pollicis-brevis-muscle', 'insertion', 'proximal-phalanx-of-first-finger-of-hand-r', 0, { strip: [0.05, 0.26, [-0.35, 0.2, 0.9], 34] }],
  ['abductor-pollicis-brevis', 'origin', 'scaphoid-bone-r trapezium-bone-r', 2],
  ['abductor-pollicis-brevis', 'insertion', 'proximal-phalanx-of-first-finger-of-hand-r', 0, { strip: [0.05, 0.24, [-0.85, 0.5, 0.1], 32] }],
  ['opponens-pollicis-muscle', 'origin', 'trapezium-bone-r', 2],
  ['adductor-pollicis-muscle', 'origin', 'second-metacarpal-bone-r', 0, { strip: [0.03, 0.16, [0.25, 0, 1], 34] }],
  ['adductor-pollicis-muscle', 'origin', 'third-metacarpal-bone-r', 0, { strip: [0.03, 0.8, [0, 0, 1], 24] }],
  ['opponens-digiti-minimi-muscle-of-hand', 'insertion', 'fifth-metacarpal-bone-r', 1.5],
  ['dorsal-interossei-muscles-of-hand', 'insertion', PP(['second', 'third', 'fourth'], 'hand-r'), 2],
  // the bands of the dorsal aponeurosis that reach the last phalanx; the source has the one of the index finger
  ['extensor-digitorum', 'insertion', 'distal-phalanx-of-third-finger-of-hand-r distal-phalanx-of-fourth-finger-of-hand-r distal-phalanx-of-fifth-finger-of-hand-r', 0, { strip: [0.04, 0.2, [0, 0.1, -1], 40] }],
  // the model has the one of the little finger only
  ['palmar-interossei-muscles', 'origin', 'fifth-metacarpal-bone-r', 2.5],
  ['palmar-interossei-muscles', 'origin', 'second-metacarpal-bone-r', 0, { strip: [0.22, 0.78, [0.55, 0, 0.83], 38] }],
  ['palmar-interossei-muscles', 'origin', 'fourth-metacarpal-bone-r', 0, { strip: [0.22, 0.78, [-0.55, 0, 0.83], 38] }],
  ['palmar-interossei-muscles', 'insertion', PP(['fifth'], 'hand-r'), 4],
  ['palmar-interossei-muscles', 'insertion', PP(['second'], 'hand-r'), 0, { strip: [0.04, 0.24, [0.95, 0, 0.3], 34] }],
  ['palmar-interossei-muscles', 'insertion', PP(['fourth'], 'hand-r'), 0, { strip: [0.04, 0.24, [-0.95, 0, 0.3], 34] }],
  ['psoas-major', 'origin', 'vertebra-t12 vertebra-l1 vertebra-l2 vertebra-l3 vertebra-l4 vertebra-l5', 1.5, { half: 1 }],
  ['gluteus-maximus-muscle', 'origin', 'sacrum coccyx', 2, { half: 1 }],
  ['sartorius-muscle', 'origin', 'hip-bone-r', 0, { mark: ['anterior-superior-iliac-spine', 7.5, [0, -3, 0]] }],
  ['gluteus-minimus-muscle', 'insertion', 'femur-r', 2.5],
  ['tensor-fasciae-latae', 'insertion', 'tibia-r', 1.2, { mesh: 'iliotibial-tract-r', with: ['gluteus-maximus-muscle'] }],
  ['adductor-brevis', 'origin', 'hip-bone-r', 2],
  ['adductor-brevis', 'insertion', 'femur-r', 2],
  ['adductor-minimus', 'origin', 'hip-bone-r', 2],
  ['adductor-minimus', 'insertion', 'femur-r', 2],
  ['extensor-digitorum-longus', 'insertion', DP('foot-r'), 0, { strip: [0.04, 0.36, [0, 1, 0], 45] }],
  ['flexor-digitorum-longus', 'insertion', DP('foot-r'), 0, { strip: [0.04, 0.42, [0, -1, 0], 50] }],
  ['plantar-interossei-muscles', 'insertion', PP(['third', 'fourth', 'fifth'], 'foot-r'), 0, { strip: [0.03, 0.3, [1, -0.35, 0], 42] }],
  // the tendon of the model stops at the first phalanx
  ['extensor-hallucis-longus', 'insertion', 'distal-phalanx-of-first-finger-of-foot-r', 0, { strip: [0.03, 0.3, [0, 1, 0.1], 42] }],
  ['flexor-hallucis-brevis', 'origin', 'cuboid-bone-r', 0, { touch: [[0.9, -1, -0.2], 5.5] }],
  ['flexor-hallucis-brevis', 'origin', 'lateral-cuneiform-bone-r', 0, { touch: [[0, -1, 0], 4.5] }],
  // the source has it on three toes only
  ['flexor-digitorum-brevis', 'insertion', 'middle-phalanx-of-fourth-finger-of-foot-r', 0, { strip: [0.1, 0.55, [0, -1, 0], 50] }],
  ['tibialis-posterior-muscle', 'insertion', 'navicular-bone-r medial-cuneiform-bone-r intermediate-cuneiform-bone-r lateral-cuneiform-bone-r cuboid-bone-r second-metatarsal-bone-r third-metatarsal-bone-r fourth-metatarsal-bone-r', 2],
  ['abductor-digiti-minimi-of-foot', 'origin', 'calcaneus-r', 2],
  ['extensor-digitorum-brevis', 'origin', 'calcaneus-r', 2],
  ['quadratus-plantae-muscle', 'origin', 'calcaneus-r', 2],
  ['dorsal-interossei-muscles-of-foot', 'origin', 'first-metatarsal-bone-r second-metatarsal-bone-r third-metatarsal-bone-r fourth-metatarsal-bone-r fifth-metatarsal-bone-r', 1.5],
  ['dorsal-interossei-muscles-of-foot', 'insertion', PP(['second', 'third', 'fourth'], 'foot-r'), 2],
  ['flexor-digiti-minimi-of-foot', 'origin', 'fifth-metatarsal-bone-r', 2],
  ['cricothyroid-muscle', 'origin', 'cricoid-cartilage', 1.2, { mesh: 'straight-part-of-cricothyroid-muscle-r oblique-part-of-cricothyroid-muscle-r', half: 1 }],
  ['cricothyroid-muscle', 'insertion', 'thyroid-cartilage', 1.2, { mesh: 'straight-part-of-cricothyroid-muscle-r oblique-part-of-cricothyroid-muscle-r', half: 1 }],
  ['thyro-arytenoid-muscle', 'origin', 'thyroid-cartilage', 1.2, { mesh: 'external-part-of-thyro-arytenoid-muscle-r', half: 1 }],
  ['thyro-arytenoid-muscle', 'insertion', 'arytenoid-cartilage-r', 1.2, { mesh: 'external-part-of-thyro-arytenoid-muscle-r' }],
  ['transverse-arytenoid-muscle', 'insertion', 'arytenoid-cartilage-r', 1.2, { mesh: 'transverse-arytenoid-muscle' }],
  ['lateral-crico-arytenoid-muscle', 'origin', 'cricoid-cartilage', 2.8, { half: 1 }],
  ['lateral-crico-arytenoid-muscle', 'insertion', 'arytenoid-cartilage-r', 3.5],
  ['posterior-crico-arytenoid-muscle', 'origin', 'cricoid-cartilage', 7, { half: 1 }],
  ['posterior-crico-arytenoid-muscle', 'insertion', 'arytenoid-cartilage-r', 5.5],
  ['levatores-costarum', 'origin', 'vertebra-c7 vertebra-t1 vertebra-t2 vertebra-t3 vertebra-t4 vertebra-t5 vertebra-t6 vertebra-t7 vertebra-t8 vertebra-t9 vertebra-t10 vertebra-t11', 3.5, { mesh: 'levatores-breves-costarum-r', half: 1 }],
  ['levatores-costarum', 'insertion', RIB.join(' '), 1.5, { mesh: 'levatores-breves-costarum-r' }],
  // from the lower border of a rib to the upper border of the next one
  ...['external', 'internal', 'innermost'].flatMap((k) => [
    [`${k}-intercostal-muscles`, 'origin', RIB.slice(0, 11).join(' '), 2.4, { face: [0, -1, 0], rough: 1 }],
    [`${k}-intercostal-muscles`, 'insertion', RIB.slice(1).join(' '), 2.4, { face: [0, 1, 0], rough: 1 }],
  ]),
  ['transversus-thoracis-muscle', 'insertion', 'second third fourth fifth sixth'.split(' ').map((n) => `costal-cartilage-of-${n}-rib-r`).join(' '), 1.5],
];
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;

/** The part of a bone within `reach` of the muscle, as a sheet of its own just above the bone. */
function area(bone, muscle, reach, { half = 0, face = null, rough = 0, fine = 1, off = 0.05, strip = null, tip = 0, touch = null, mark = null } = {}) {
  const v = new THREE.Vector3(), hit = {}, far = (reach + 6) * MM, tall = (rough ? 0.5 : 0.3) * MM;
  let along = null;
  if (strip) { // the long axis of the bone: from the middle of its upper (or rear) end to the middle of the other one
    const c = [0, 1, 2].map((j) => bone.P.reduce((x, p) => x + p[j], 0) / bone.P.length), k = [0, 1, 2].map((j) => Math.max(...bone.P.map((p) => p[j])) - Math.min(...bone.P.map((p) => p[j])));
    let d = [0, k[1] > k[2] ? -1 : 0, k[1] > k[2] ? 0 : 1];
    for (let i = 0; i < 30; i++) { const s = [0, 0, 0]; for (const p of bone.P) { const q = sub(p, c), w = dot(q, d); for (let j = 0; j < 3; j++) s[j] += q[j] * w; } d = unit(s); }
    if (k[1] > k[2] ? d[1] > 0 : d[2] < 0) d = d.map((x) => -x);
    const t = bone.P.map((p) => dot(sub(p, c), d)), lo = t.reduce((a, b) => Math.min(a, b)), hi = t.reduce((a, b) => Math.max(a, b)), side = unit(sub(strip[2], d.map((x) => x * dot(strip[2], d))));
    along = (p) => { const q = sub(p, c), s = dot(q, d), r = sub(q, d.map((x) => x * s)), a = Math.acos(Math.max(-1, Math.min(1, dot(unit(r), side)))) * 180 / Math.PI, u = (s - lo) / (hi - lo), h = (hi - lo) / MM, x = Math.max((a - strip[3]) * Math.PI / 180 * len(r) / MM, 0.001), y = Math.max((strip[0] - u) * h, (u - strip[1]) * h, 0.001); return Math.hypot(x, y); };
    reach = 1;
  }
  if (tip) { const back = bone.P.reduce((a, b) => (b[2] < a[2] ? b : a)), c = [0, back[1], back[2] + 1.5 * MM]; along = (p) => len(sub(p, c)) / MM; reach = tip; }
  if (touch) { const d = unit(touch[0]), c = bone.P.reduce((a, b) => (dot(b, d) > dot(a, d) ? b : a)); along = (p) => len(sub(p, c)) / MM; reach = touch[1]; }
  if (mark) { along = (p) => len(sub(p, mark[0])) / MM; reach = mark[1]; }
  const gap = (p, n) => { // distance to the muscle in mm; 0 inside it, large when it lies on the other face of a thin bone
    if (along) return along(p);
    hit.point = null;
    muscle.tree.closestPointToPoint(v.set(...p), hit, 0, far);
    if (!hit.point) return 99;
    const q = hit.point.toArray(), d = sub(q, p), l = len(d);
    if (dot(sub(p, q), muscle.tree.smooth(hit.faceIndex, q)) < 0) return 0;
    return l > 0.4 * MM && dot(unit(d), n) < -0.25 ? 99 : l / MM;
  };
  const inside = (p) => !half || p[0] < -0.2 * MM;
  const turned = (p, n) => (face ? Math.max(gap(p, n), reach + (0.15 - dot(n, face)) * 8) : gap(p, n));
  // triangles that can take part, as a mesh with one normal and one shade per point
  const N = bone.P.map(() => [0, 0, 0]), A = bone.P.map(() => [0, 0]), I = [];
  for (const { w, N: n, A: a, I: t } of bone.prims) { w.forEach((i, c) => { for (let j = 0; j < 3; j++) N[i][j] += n[c][j]; A[i][0] += a[c]; A[i][1]++; }); for (const c of t) I.push(w[c]); }
  const wide = new Float64Array(bone.P.length).fill(-1), of = (i) => (wide[i] >= 0 ? wide[i] : (wide[i] = inside(bone.P[i]) ? turned(bone.P[i], unit(N[i])) : 99));
  const own = new Map(), m = { P: [], prims: [{ w: [], N: [], A: [], I: [] }] }, pr = m.prims[0];
  for (let t = 0; t < I.length; t += 3) {
    const id = [I[t], I[t + 1], I[t + 2]];
    if (Math.min(...id.map(of)) > reach + 4) continue;
    for (const i of id) { let c = own.get(i); if (c === undefined) { own.set(i, c = m.P.length); m.P.push(bone.P[i]); pr.w.push(c); pr.N.push(unit(N[i])); pr.A.push(A[i][0] / (A[i][1] || 1)); } pr.I.push(c); }
  }
  if (!pr.I.length) return null;
  // only the band along the edge needs small triangles
  let f = [];
  const measure = () => { const at = new Map(); pr.w.forEach((i, c) => at.set(i, c)); for (let i = f.length; i < m.P.length; i++) f.push(Math.min(reach + 4, inside(m.P[i]) ? turned(m.P[i], pr.N[at.get(i)]) : 99)); return at; };
  let at = measure();
  for (let k = 0; k < 6; k++) {
    const n = m.P.length;
    split(m, (a, b) => {
      const l = len(sub(m.P[a], m.P[b])) / MM, x = f[a] - reach, y = f[b] - reach;
      return l > fine && (x * y < 0 || Math.min(Math.abs(x), Math.abs(y)) < 1.6 + 0.5 * l) ? [0, 1, 2].map((j) => (m.P[a][j] + m.P[b][j]) / 2) : null;
    });
    at = measure();
    if (m.P.length === n) break;
  }
  const by = m.P.map(() => new Set()); for (let t = 0; t < pr.I.length; t += 3) { const id = [0, 1, 2].map((c) => pr.w[pr.I[t + c]]); id.forEach((i) => id.forEach((j) => i !== j && by[i].add(j))); }
  for (let k = 0; k < (rough ? 24 : 10); k++) f = f.map((x, i) => { const n = [...by[i]]; return n.length ? 0.4 * x + (0.6 * n.reduce((s, j) => s + f[j], 0)) / n.length : x; });
  // small holes are closed
  const seen = new Set();
  f.forEach((x, i) => {
    if (x < reach || seen.has(i)) return;
    const patch = [i], lo = [9, 9, 9], hi = [-9, -9, -9];
    seen.add(i);
    for (let q = 0; q < patch.length; q++) { m.P[patch[q]].forEach((c, j) => { lo[j] = Math.min(lo[j], c); hi[j] = Math.max(hi[j], c); }); for (const j of by[patch[q]]) if (f[j] >= reach && !seen.has(j)) { seen.add(j); patch.push(j); } }
    if (len(sub(hi, lo)) < 13 * MM && !patch.some((j) => f[j] > reach + 3.5)) for (const j of patch) f[j] = reach - 0.2;
  });
  // cut along the line where the distance is `reach`
  const out = { P: [], prims: [{ w: [], N: [], A: [], I: [] }] }, o = out.prims[0], made = new Map();
  const put = (key, p, n, a) => { if (!made.has(key)) { made.set(key, out.P.length); out.P.push(p.map((x, j) => x + n[j] * tall)); o.w.push(o.w.length); o.N.push(n); o.A.push(a); } return made.get(key); };
  const corner = (i) => put(`${i}`, m.P[i], pr.N[at.get(i)], pr.A[at.get(i)]);
  const cross = (i, j) => { if (i > j) [i, j] = [j, i]; const t = Math.max(0.03, Math.min(0.97, (reach - f[i]) / (f[j] - f[i]))), c = at.get(i), d = at.get(j); return put(`${i}:${j}`, [0, 1, 2].map((q) => m.P[i][q] + (m.P[j][q] - m.P[i][q]) * t), unit([0, 1, 2].map((q) => pr.N[c][q] + (pr.N[d][q] - pr.N[c][q]) * t)), pr.A[c] + (pr.A[d] - pr.A[c]) * t); };
  for (let t = 0; t < pr.I.length; t += 3) {
    const id = [0, 1, 2].map((c) => pr.w[pr.I[t + c]]), poly = [];
    for (let c = 0; c < 3; c++) { const i = id[c], j = id[(c + 1) % 3]; if (f[i] < reach) poly.push(corner(i)); if (f[i] < reach !== f[j] < reach) poly.push(cross(i, j)); }
    for (let c = 1; c + 1 < poly.length; c++) o.I.push(poly[0], poly[c], poly[c + 1]);
  }
  if (!o.I.length) return null;
  // no crumbs
  const up = out.P.map((_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let t = 0; t < o.I.length; t += 3) { up[top(o.I[t])] = top(o.I[t + 1]); up[top(o.I[t + 1])] = top(o.I[t + 2]); }
  const size = new Map(), extent = (t) => { const [a, b, c] = [0, 1, 2].map((k) => out.P[o.I[t + k]]), u = sub(b, a), w = sub(c, a); return len([u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]) / 2 / MM / MM; };
  for (let t = 0; t < o.I.length; t += 3) size.set(top(o.I[t]), (size.get(top(o.I[t])) ?? 0) + extent(t));
  const most = Math.max(...size.values()), keep = [];
  for (let t = 0; t < o.I.length; t += 3) if (size.get(top(o.I[t])) > Math.max(0.15 * most, 2)) keep.push(o.I[t], o.I[t + 1], o.I[t + 2]);
  if (!keep.length) return null;
  // the fine band is not needed any more: fewer triangles, never more than `off` mm away from the ones above
  const flat = new Float32Array(out.P.flat());
  const less = keep.length > 60 ? [...MeshoptSimplifier.simplify(new Uint32Array(keep), flat, 3, 3, (off * MM) / MeshoptSimplifier.getScale(flat, 3), [])[0]] : [];
  o.I = less.length > 11 ? less : keep;
  return { m: out, size: [...size.values()].filter((x) => x > Math.max(0.15 * most, 2)).reduce((a, b) => a + b, 0) };
}

const mirror = (id) => (/-r$/.test(id) ? id.replace(/-r$/, '-l') : id);
const catalog = json('catalog.json'), records = json('attachments.json'), marks = json('landmarks.json');
// every tier is worked out first: an area that one of them has not is left out of all, so that they agree on the names
const tiers = [];
for (const tier of process.argv.length > 2 ? process.argv.slice(2) : ['high', 'ultra', 'lite']) {
  const dir = path.join(models, TIERS[tier].dir), load = (p) => io.read(path.join(dir, `${p}.glb`)), pick = (doc) => new Map(doc.getRoot().listNodes().filter((n) => n.getMesh()).map((n) => [n.getName(), n]));
  const skeleton = pick(await load('skeleton')), muscles = pick(await load('muscles')), doc = await load('attachments'), root = doc.getRoot();
  for (const n of root.listNodes()) if (n.getExtras().painted || SMALL.has(n.getName().slice(0, -1))) { const me = n.getMesh(); n.dispose(); if (me && !me.listParents().some((x) => x.propertyType === 'Node')) { me.listPrimitives().forEach((p) => p.dispose()); me.dispose(); } }
  for (const n of root.listNodes()) { const own = OWNER[n.getName().slice(0, -1)]; if (own && n.getMesh()) for (const p of n.getMesh().listPrimitives()) p.setMaterial(root.listMaterials().find((m) => m.getName() === own[1])); }
  const bones = new Map(), trees = new Map(), areas = new Map();
  for (const [row, [muscle, kind, list, reach, o = {}]] of PAINT.entries()) {
    if (only && !only.test(`${muscle}-${kind}`)) continue;
    const ids = (o.mesh ?? `${muscle}-r`).split(' '), key = ids.join(' ');
    if (!o.strip && !o.tip && !o.touch && !o.mark && !trees.has(key)) { const parts = ids.map((id) => { if (!muscles.has(id)) throw new Error(`no muscle ${id}`); return read(muscles.get(id)); }); let k = 0; const all = { P: parts.flatMap((p) => p.P), prims: parts.flatMap((p) => { const from = k; k += p.P.length; return p.prims.map((q) => ({ ...q, w: q.w.map((i) => i + from) })); }) }; trees.set(key, organTree(all)); }
    const mark = o.mark && [marks.find((l) => l.k === o.mark[0] && l.side !== 'l').p.map((x, j) => x + (o.mark[2]?.[j] ?? 0) * MM), o.mark[1]];
    const sizes = [];
    for (const b of list.split(' ')) {
      if (!skeleton.has(b)) throw new Error(`no bone ${b}`);
      if (!bones.has(b)) bones.set(b, read(skeleton.get(b)));
      const got = area(bones.get(b), trees.get(key), reach, { half: o.half, face: o.face, rough: o.rough, strip: o.strip, tip: o.tip, touch: o.touch, mark, fine: { ultra: 0.8, high: 1.1, lite: 1.6 }[tier] * (o.rough ? 1.8 : 1), off: { ultra: 0.08, high: 0.1, lite: 0.15 }[tier] * (o.rough ? 2.5 : 1) });
      if (got && got.size > 5) areas.set(`${row} ${b}`, got.m);
      sizes.push(`${b} ${got ? got.size.toFixed(0) : 0}`);
    }
    console.log(tier, muscle, kind, sizes.join(', '));
  }
  tiers.push({ tier, dir, doc, areas });
}
const made = [];
{
  const taken = new Set(tiers[0].doc.getRoot().listNodes().map((n) => n.getName()));
  for (const [row, [muscle, kind, list, , o = {}]] of PAINT.entries()) for (const b of list.split(' ')) {
    if (only && !only.test(`${muscle}-${kind}`)) continue;
    const has = tiers.filter((t) => t.areas.has(`${row} ${b}`));
    if (has.length < tiers.length) { console.log('no area:', muscle, kind, b, has.length ? `(only in ${has.map((t) => t.tier).join(', ')})` : ''); continue; }
    let q = 0; while (taken.has(`${muscle}-${kind === 'origin' ? 'o' : 'e'}${q || ''}r`)) q++;
    const id = `${muscle}-${kind === 'origin' ? 'o' : 'e'}${q || ''}`;
    for (const side of ['r', 'l']) { taken.add(id + side); made.push({ id: id + side, m: muscle, kind, side, bone: side === 'r' ? b : mirror(b), with: o.with, area: `${row} ${b}` }); }
  }
}
for (const { tier, dir, doc, areas } of tiers) {
  const root = doc.getRoot(), scene = root.listScenes()[0], like = root.listMeshes()[0].listPrimitives()[0];
  let n = 0;
  for (const { id, kind, side, area: key } of made) {
    const m = areas.get(key), p0 = m.prims[0], s = side === 'r' ? 1 : -1, pr = doc.createPrimitive().setMaterial(root.listMaterials().find((x) => x.getName() === kind)).setIndices(like.getIndices());
    for (const x of like.listSemantics()) pr.setAttribute(x, like.getAttribute(x));
    const node = doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(pr)).setExtras({ painted: 1 });
    scene.addChild(node);
    const I = [...p0.I]; if (s < 0) for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
    write(doc, node, { P: m.P.map((p) => [p[0] * s, p[1], p[2]]), prims: [{ pr, w: p0.w, N: p0.N.map((v) => [v[0] * s, v[1], v[2]]), A: p0.A, I }] });
    n += I.length / 3;
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: tier === 'ultra' ? EXTMeshoptCompression.EncoderMethod.QUANTIZE : EXTMeshoptCompression.EncoderMethod.FILTER });
  for (const x of root.listAccessors()) if (!x.listParents().some((y) => y.propertyType === 'Primitive')) x.dispose(); // what an earlier run left behind
  if (!process.env.DRY) await io.write(path.join(dir, 'attachments.glb'), doc);
  console.log(tier, 'areas:', n, 'triangles added,', (fs.statSync(path.join(dir, 'attachments.glb')).size / 1e6).toFixed(2), 'MB');
}

// ------------------------------------------------------------------ data
const mine = new Set([...records.filter((r) => r.painted).map((r) => r.id), ...made.map((x) => x.id)]);
const list = records.filter((r) => !mine.has(r.id) && !SMALL.has(r.id.slice(0, -1))).map((r) => {
  const [m, kind] = OWNER[r.id.slice(0, -1)] ?? [RENAME[r.m] ?? r.m, r.kind], shared = SHARED[r.id.slice(0, -1)] ?? (m === 'patellar-ligament' ? (r.kind === 'insertion' ? WITH['patellar-ligament-insertion'] : undefined) : WITH[m]);
  const { with: _, ...rest } = r;
  return shared ? { ...rest, m, kind, with: shared } : { ...rest, m, kind };
});
for (const { id, m, kind, side, bone, with: w } of made) list.push({ id, m, kind, side, bone, ...(w ? { with: w } : {}), painted: true });
const path0 = new Map(catalog.structures.map((s) => [s.id, s.path]));
catalog.structures = catalog.structures.filter((s) => !mine.has(s.id) && !(s.pack === 'attachments' && SMALL.has(s.id.slice(0, -1))));
for (const s of catalog.structures) if (s.pack === 'attachments' && OWNER[s.id.slice(0, -1)]) s.mats = [OWNER[s.id.slice(0, -1)][1]];
for (const { id, kind, bone, m } of made) {
  const words = m.replace(/-/g, ' ');
  catalog.structures.push({ id, k: id, en: `${words[0].toUpperCase()}${words.slice(1)}.${id.slice(m.length + 1)}`, la: null, side: null, pack: 'attachments', mats: [kind], path: path0.get(bone) });
}
if (!process.env.DRY) {
  fs.writeFileSync(path.join(data, 'attachments.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(data, 'catalog.json'), JSON.stringify(catalog));
}
console.log('areas', records.length, '->', list.length);
