// The moving skeleton, the baked muscle shapes and the table of movements, checked against each other.
import fs from 'node:fs';
const A = await import('../.cache/app.mjs');
const { Skeleton, TRACKS, BLADE, MOVEMENTS, MUSCLES, JOINT_GROUPS, JOINT_NAMES, JOINT_KEYS, poseAt, bindVertices, skinPoints, decodeTrack, nodeMotion, POS_Q, MeshoptDecoder } = A;
await MeshoptDecoder.ready;

let failed = 0;
const check = (ok, msg, more = '') => {
  console.log(ok ? 'ok  ' : 'FAIL', msg, ok ? '' : more);
  if (!ok) failed++;
};
const dir = 'public/motion/';
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const bin = (f) => { const b = fs.readFileSync(dir + f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const catalog = json('public/data/catalog.json').structures;
const keys = new Set(catalog.filter((s) => s.pack !== 'attachments').map((s) => s.k)), ids = new Set(catalog.map((s) => s.id));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const go = (m, p) => [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]);

// ------------------------------------------------------------------ skeleton
const skel = new Skeleton(json(dir + 'skeleton.json'));
const boneless = catalog.filter((s) => s.pack === 'skeleton' && !skel.boneSeg.has(s.id) && !/costal-cartilage/.test(s.id)).map((s) => s.id);
check(boneless.length === 0, 'every bone belongs to a segment', boneless.join(' '));
const rest = skel.solve({});
check([...rest.values()].every((m) => m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-9)), 'the anatomical position leaves every bone where it is');
const both = skel.solve({ 'hip.flex': 60, 'kn.flex': 80, 'sh.abd': 100, 'el.flex': 70 });
let worst = 0;
for (const [id, m] of both) if (id.endsWith('-r')) {
  const p = go(m, [-0.2, 0.9, 0.03]), q = go(both.get(id.slice(0, -1) + 'l'), [0.2, 0.9, 0.03]);
  worst = Math.max(worst, dist([-p[0], p[1], p[2]], q));
}
check(worst < 1e-9, 'left and right are mirror images', worst);
const lim = (id, pose, p) => go(skel.solve(pose).get(id), p);
check(lim('foot-r', { 'r/kn.flex': 90 }, [-0.08, 0.03, 0])[2] < -0.3, 'bending the knee takes the foot backwards');
check(lim('foot-r', { 'r/hip.flex': 90 }, [-0.08, 0.03, 0])[2] > 0.5, 'bending the hip takes the leg forwards');
check(lim('humerus-r', { 'r/sh.abd': 90 }, [-0.22, 1.1, -0.03])[0] < -0.4, 'lifting the arm sideways takes it away from the body');
check(dist(lim('humerus-l', { 'r/sh.abd': 90 }, [0.22, 1.1, -0.03]), [0.22, 1.1, -0.03]) < 1e-9, 'the other arm stays down');

// ------------------------------------------------------------------ binding
const line = { pos: new Float32Array([0, 0, 0, 0, 0.02, 0, 0, 0.04, 0, 0, 0.06, 0]), link: new Uint16Array([0, 1, 1, 2, 2, 3]) };
const verts = new Float32Array(Array.from({ length: 60 }, (_, i) => [0.004 * Math.cos(i), i * 0.001, 0.004 * Math.sin(i)]).flat());
const b = bindVertices(verts, line);
check(Array.from({ length: 60 }, (_, v) => b.w.slice(v * 4, v * 4 + 4).reduce((s, x) => s + x, 0)).every((s) => s === 255), 'the weights of every vertex add up');
const turn = [0, -1, 0, 0.3, 1, 0, 0, 0.1, 0, 0, 1, 0];
const out = new Float32Array(180);
skinPoints(verts, null, b, new Float32Array([...turn, ...turn, ...turn, ...turn]), out, null);
check(Array.from({ length: 60 }, (_, v) => dist(go(turn, verts.slice(v * 3, v * 3 + 3)), out.slice(v * 3, v * 3 + 3))).every((d) => d < 1e-6), 'nodes that move as one carry the surface without bending it');

// ------------------------------------------------------------------ baked shapes
const info = json(dir + 'rig.json'), rb = bin('rig.bin');
const clusters = [];
for (let o = 0, i = 0; i < info.clusters.length; i++) {
  const c = info.clusters[i];
  const pos = Float32Array.from(new Int16Array(rb.slice(o, o + c.n * 6)), (v) => v / POS_Q);
  o += c.n * 6;
  clusters.push({ ...c, pos, link: new Uint16Array(rb.slice(o, o + c.l * 4)) });
  o += c.l * 4;
}
check(clusters.every((c) => c.m.every((k) => keys.has(k))), 'every simulated muscle is in the catalogue', clusters.flatMap((c) => c.m.filter((k) => !keys.has(k))).join(' '));
const segs = skel.ids.filter((i) => !i.endsWith('-l'));
check(JSON.stringify(segs) === JSON.stringify(info.segs), 'the files agree on the numbering of the bones');
const byKey = new Map(clusters.flatMap((c, i) => c.m.map((k) => [k, i])));
const tracks = new Map();
let kink = [], home = [], gap = [];
const L = new Float64Array(12);
for (const t of TRACKS) {
  if (!fs.existsSync(`${dir}${t.id}.bin`)) { check(false, `${t.id} is baked`); continue; }
  const d = decodeTrack(bin(`${t.id}.bin`), clusters.map((c) => c.n));
  tracks.set(t.id, d);
  if (d.rig !== info.stamp) { check(false, `${t.id} belongs to the same bake as the nodes`); continue; }
  if (d.keys !== t.keys) check(false, `${t.id} has the right number of positions`);
  const steps = (t.keys - 1) * 2;
  for (let q = 0; q <= steps; q++) {
    const u = q / steps, pose = poseAt(t.way, u, t.loop), M = skel.solve(pose), T = segs.map((s) => M.get(s));
    const atRest = Object.values(pose).every((v) => Math.abs(v) < 1e-6);
    for (const [ci, at] of d.moving) {
      const c = clusters[ci], P = [];
      for (let i = 0; i < c.n; i++) {
        const x = [c.pos[i * 3], c.pos[i * 3 + 1], c.pos[i * 3 + 2]];
        nodeMotion(d, at + i, u, ...x, L);
        P.push(go(T[d.ref[at + i]], go(L, x)));
        if (atRest && dist(P[i], x) > 0.0025) home.push(`${t.id} ${c.id} ${(dist(P[i], x) * 1000).toFixed(1)} mm`);
      }
      for (let e = 0; e < c.l; e++) {
        const [i, j] = [c.link[e * 2], c.link[e * 2 + 1]];
        const l0 = dist(c.pos.slice(i * 3, i * 3 + 3), c.pos.slice(j * 3, j * 3 + 3)), l = dist(P[i], P[j]);
        if (l > l0 * 2.8 + 0.012) kink.push([l - l0, `${t.id} at ${u.toFixed(2)}: ${c.id} ${(l0 * 1000).toFixed(0)} -> ${(l * 1000).toFixed(0)} mm`]);
      }
    }
  }
}
kink.sort((a, b) => b[0] - a[0]);
check(home.length === 0, 'muscles are in their own shape in the anatomical position', [...new Set(home)].slice(0, 6).join('; '));
check(kink.length === 0, 'no muscle is torn apart in any movement', `${kink.length}: ` + kink.slice(0, 12).map((k) => k[1]).join('; '));

// ------------------------------------------------------------------ carried structures
const fol = json(dir + 'follow.json'), fb = bin('follow.bin');
check(fol.rig === info.stamp, 'the carried structures belong to the same bake');
let bad = [], seen = new Set(), o = 0;
for (const g of fol.groups) {
  const drv = new Uint16Array(fb.slice(o + g.n * 6 + g.l * 4, o + g.n * 6 + g.l * 4 + g.n * fol.k * 2)), w = new Uint8Array(fb.slice(o + g.n * 6 + g.l * 4 + g.n * fol.k * 2, o + g.n * 6 + g.l * 4 + g.n * fol.k * 3));
  o += g.n * 6 + g.l * 4 + g.n * fol.k * 3;
  const total = clusters.reduce((s, c) => s + c.n, 0) + segs.length;
  for (let i = 0; i < g.n; i++) { let s = 0; for (let k = 0; k < fol.k; k++) { s += w[i * fol.k + k]; if ((drv[i * fol.k + k] & 32767) >= total) bad.push('driver'); } if (s !== 255) bad.push('weights'); }
  for (const [id] of g.m) { if (!ids.has(id) || seen.has(id)) bad.push(id); seen.add(id); }
}
check(bad.length === 0 && o === fb.byteLength, 'carried structures hold on to existing bones and muscles', bad.slice(0, 5).join(' '));
const free = fol.groups.flatMap((g) => g.m).filter((m) => m.length < 2).map((m) => m[0]);
check(free.length === 0, 'every carried structure knows which bones and muscles move it', free.slice(0, 14).join(' '));
const cl = new Set(clusters.flatMap((c) => c.m));
const loose = catalog.filter((s) => s.pack !== 'attachments' && !skel.boneSeg.has(s.id) && !skel.boneSeg.has(s.on) && !seen.has(s.id) && !cl.has(s.k)).map((s) => s.id);
check(loose.length === 0, 'nothing in the model is left behind by a movement', loose.slice(0, 12).join(' '));

// ------------------------------------------------------------------ table of movements
const known = (k) => keys.has(k.replace(/^~/, ''));
const names = MOVEMENTS.flatMap((m) => [...m.prime, ...m.assist, ...m.anta]);
check(names.every(known), 'every muscle in the table exists', [...new Set(names.filter((k) => !known(k)))].join(' '));
check(MOVEMENTS.every((m) => new Set([...m.prime, ...m.assist, ...m.anta]).size === m.prime.length + m.assist.length + m.anta.length), 'no muscle has two roles in one movement', MOVEMENTS.filter((m) => new Set([...m.prime, ...m.assist, ...m.anta]).size !== m.prime.length + m.assist.length + m.anta.length).map((m) => `${m.joint}:${m.movement}`).join(' '));
check(new Set(MOVEMENTS.map((m) => `${m.joint}:${m.movement}`)).size === MOVEMENTS.length, 'every movement is listed once');
const [armAt, bladeAt] = json(dir + 'skeleton.json').tables.scap_up_ab;
check(BLADE.every(([a, v]) => Math.abs(bladeAt[armAt.indexOf(a)] - v) <= 0.5), 'the angle shown for the shoulder blade is the angle by which it turns');
check(MOVEMENTS.every((m) => TRACKS.some((t) => t.id === m.track)), 'every movement has a track');
check(MOVEMENTS.every((m) => JOINT_NAMES[m.joint] && JOINT_GROUPS.some((g) => g.joints.includes(m.joint))), 'every joint is listed in the panel');
check(Object.values(JOINT_KEYS).every((j) => MOVEMENTS.some((m) => m.joint === j)), 'every joint of the atlas has a movement');
const off = MOVEMENTS.filter((m) => !m.loop).filter((m) => {
  const t = TRACKS.find((x) => x.id === m.track), dof = m.show[0].dof;
  return [m.from, m.to].some((v) => Math.abs((poseAt(t.way, A.placeOf(t, dof, v))[dof] ?? 0) - v) > 1);
});
check(off.length === 0, 'the ends of every movement lie on its track', off.map((m) => `${m.joint}:${m.movement}`).join(' '));
// which way a point of the right side goes from the start of a movement to its end: x to the left, y up, z forwards
const HAND = ['third-metacarpal-bone-r', [-0.27, 0.77, 0.03]], THUMB = ['distal-phalanx-of-first-finger-of-hand-r', [-0.327, 0.778, 0.069]], TOES = ['first-metatarsal-bone-r', [-0.08, 0.02, 0.1]], SHIN = ['tibia-r', [-0.09, 0.08, -0.03]], NOSE = ['frontal-bone', [0, 1.6, 0.09]], TOP = ['frontal-bone', [0, 1.72, 0]], CHIN = ['mandible', [0, 1.518, 0.083]];
const WAYS = {
  'scapula:elevation': ['scapula-r', [-0.12, 1.36, -0.09], 'y'], 'scapula:depression': ['scapula-r', [-0.12, 1.36, -0.09], '-y'], 'scapula:protraction': ['scapula-r', [-0.17, 1.38, -0.05], 'z'], 'scapula:retraction': ['scapula-r', [-0.17, 1.38, -0.05], '-z'],
  'scapula:upward-rotation': ['scapula-r', [-0.1, 1.22, -0.1], '-x'], 'scapula:downward-rotation': ['scapula-r', [-0.1, 1.22, -0.1], 'x'],
  'shoulder:flexion': [...HAND, 'z', 0.5], 'shoulder:extension': [...HAND, '-z'], 'shoulder:abduction': [...HAND, '-x', 0.5], 'shoulder:adduction': [...HAND, 'x'], 'shoulder:medial-rotation': [...HAND, 'x'], 'shoulder:lateral-rotation': [...HAND, '-x'], 'shoulder:horizontal-adduction': [...HAND, 'x'], 'shoulder:horizontal-abduction': [...HAND, '-z'],
  'elbow:flexion': [...HAND, 'y'], 'elbow:extension': [...HAND, '-y'], 'radioulnar:pronation': [...THUMB, 'x'], 'radioulnar:supination': [...THUMB, '-x'],
  'wrist:flexion': [...HAND, 'z'], 'wrist:extension': [...HAND, '-z'], 'wrist:radial-deviation': [...HAND, '-x'], 'wrist:ulnar-deviation': [...HAND, 'x'],
  'fingers:flexion': ['distal-phalanx-of-third-finger-of-hand-r', [-0.29, 0.69, 0.08], 'y'], 'fingers:extension': ['distal-phalanx-of-third-finger-of-hand-r', [-0.29, 0.69, 0.08], '-y'], 'fingers:abduction': ['distal-phalanx-of-second-finger-of-hand-r', [-0.32, 0.7, 0.08], '-x'], 'fingers:adduction': ['distal-phalanx-of-second-finger-of-hand-r', [-0.32, 0.7, 0.08], 'x'], 'fingers:intrinsic-grip': ['proximal-phalanx-of-third-finger-of-hand-r', [-0.28, 0.73, 0.05], 'z'],
  'thumb:flexion': [...THUMB, 'x'], 'thumb:extension': [...THUMB, '-x'], 'thumb:abduction': [...THUMB, 'z'], 'thumb:adduction': [...THUMB, '-z'], 'thumb:opposition': [...THUMB, 'x'],
  'hip:flexion': ['femur-r', [-0.09, 0.5, 0], 'z'], 'hip:extension': ['femur-r', [-0.09, 0.5, 0], '-z'], 'hip:abduction': ['femur-r', [-0.09, 0.5, 0], '-x'], 'hip:adduction': ['femur-r', [-0.09, 0.5, 0], 'x'], 'hip:medial-rotation': [...SHIN, '-x'], 'hip:lateral-rotation': [...SHIN, 'x'], 'hip:tailor': ['femur-r', [-0.09, 0.5, 0], '-x'],
  'knee:flexion': [...SHIN, '-z'], 'knee:extension': [...SHIN, 'z'], 'knee:medial-rotation': [...TOES, 'x'], 'knee:lateral-rotation': [...TOES, '-x'],
  'ankle:dorsiflexion': [...TOES, 'y'], 'ankle:plantarflexion': [...TOES, '-y'], 'subtalar:inversion': [...TOES, 'x'], 'subtalar:eversion': [...TOES, '-x'], 'toes:flexion': ['distal-phalanx-of-third-finger-of-foot-r', [-0.11, 0.01, 0.17], '-y'], 'toes:extension': ['distal-phalanx-of-third-finger-of-foot-r', [-0.11, 0.01, 0.17], 'y'],
  'toes:abduction': ['distal-phalanx-of-first-finger-of-foot-r', [-0.08, 0.01, 0.17], 'x'], 'toes:adduction': ['distal-phalanx-of-fifth-finger-of-foot-r', [-0.14, 0.01, 0.12], 'x'],
  'spine:flexion': [...TOP, 'z'], 'spine:extension': [...TOP, '-z'], 'spine:lateral-flexion': [...TOP, '-x'], 'spine:rotation': [...NOSE, '-x'], 'neck:flexion': [...TOP, 'z'], 'neck:extension': [...TOP, '-z'], 'neck:lateral-flexion': [...TOP, '-x'], 'neck:rotation': [...NOSE, '-x'],
  'jaw:opening': [...CHIN, '-y'], 'jaw:closing': [...CHIN, 'y'], 'jaw:protrusion': [...CHIN, 'z'], 'jaw:laterotrusion': [...CHIN, '-x'], 'breathing:inspiration': ['eighth-rib-r', [-0.134, 1.176, 0.006], '-x'], 'breathing:expiration': ['body-of-sternum', [0, 1.296, 0.092], '-z'],
  'larynx:vocal-abduction': ['arytenoid-cartilage-r', [-0.0029, 1.4739, 0.0108], '-x'], 'larynx:vocal-adduction': ['arytenoid-cartilage-r', [-0.0029, 1.4739, 0.0108], 'x'], 'larynx:vocal-tension': ['cricoid-cartilage', [0, 1.4614, 0.0202], 'y'], 'larynx:swallowing': ['hyoid-bone', [0, 1.502, 0.025], 'y'],
};
const lost = MOVEMENTS.filter((m) => !m.loop && m.track !== 'fx-squat' && !WAYS[`${m.joint}:${m.movement}`]).map((m) => `${m.joint}:${m.movement}`);
check(lost.length === 0, 'every movement has a direction to be checked against', lost.join(' '));
const wrong = [];
for (const [id, [bone, p, way, part = 1]] of Object.entries(WAYS)) {
  const m = MOVEMENTS.find((q) => `${q.joint}:${q.movement}` === id), t = TRACKS.find((q) => q.id === m?.track), seg = skel.boneSeg.get(bone);
  if (!m || !seg) { wrong.push(`${id} ${bone}?`); continue; }
  const u0 = A.placeOf(t, m.show[0].dof, m.from), u1 = A.placeOf(t, m.show[0].dof, m.to), at = (u) => go(skel.solve(poseAt(t.way, u)).get(seg), p);
  const a = at(u0), b = at(u0 + (u1 - u0) * part), d = (b['xyz'.indexOf(way.at(-1))] - a['xyz'.indexOf(way.at(-1))]) * (way[0] === '-' ? -1 : 1);
  if (d < 0.35 * dist(a, b) || d < 0.0008) wrong.push(`${id} goes ${b.map((v, i) => ((v - a[i]) * 1000).toFixed(0)).join(' ')} mm`);
}
check(wrong.length === 0, 'every movement goes the way its name says', wrong.join('; '));
{
  // the front ends of the ribs and the sternum rise together, or the cartilages between them would be torn
  const m = skel.solve({ breath: 1 }), up = (id, p) => (go(m.get(skel.boneSeg.get(id)), p)[1] - p[1]) * 1000, st = up('body-of-sternum', [0, 1.296, 0.092]);
  const ends = { third: [-0.062, 1.33, 0.08], fourth: [-0.075, 1.31, 0.083], fifth: [-0.086, 1.27, 0.087], sixth: [-0.098, 1.24, 0.083], seventh: [-0.103, 1.2, 0.08] };
  const apart = Object.entries(ends).map(([n, p]) => [n, up(`${n}-rib-r`, p)]).filter(([, v]) => Math.abs(v - st) > 8);
  check(st > 8 && apart.length === 0, 'ribs and sternum rise together in a breath', `sternum ${st.toFixed(0)} mm, ${apart.map(([n, v]) => `${n} rib ${v.toFixed(0)} mm`).join(', ')}`);
}
{
  const t = TRACKS.find((q) => q.id === 'th-opp'), end = skel.solve(poseAt(t.way, 1));
  const gap = dist(go(end.get(skel.boneSeg.get(THUMB[0])), [-0.3266, 0.7778, 0.0688]), go(end.get(skel.boneSeg.get('distal-phalanx-of-fifth-finger-of-hand-r')), [-0.2295, 0.7268, 0.0822]));
  check(gap < 0.018, 'in opposition the thumb meets the little finger', `${(gap * 1000).toFixed(0)} mm apart`);
}
const idle = MOVEMENTS.filter((m) => { const d = tracks.get(m.track); return d && !m.prime.some((k) => { const c = byKey.get(k.replace(/^~/, '')); return c === undefined || d.moving.has(c); }); });
check(idle.length === 0, 'the prime movers of every movement change shape', idle.map((m) => `${m.joint}:${m.movement}`).join(' '));
const clips = Object.entries(MUSCLES).flatMap(([k, e]) => e.clips.map((c) => [k, c.split('@')[0]]));
check(clips.every(([, c]) => MOVEMENTS.some((m) => `${m.joint}:${m.movement}` === c)), 'the clips of every muscle exist', clips.filter(([, c]) => !MOVEMENTS.some((m) => `${m.joint}:${m.movement}` === c)).join(' '));


if (failed) {
  console.error(`${failed} motion checks failed`);
  process.exit(1);
}
console.log(`${TRACKS.length} tracks, ${MOVEMENTS.length} movements, ${clips.length} muscle clips`);
