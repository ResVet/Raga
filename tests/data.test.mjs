// The painted attachment areas, the names, and the landmarks against the bones and organs that carry them.
import fs from 'node:fs';
let failed = 0;
const check = (ok, msg, more = '') => {
  console.log(ok ? 'ok  ' : 'FAIL', msg, ok ? '' : more);
  if (!ok) failed++;
};
const json = (f) => JSON.parse(fs.readFileSync(`public/data/${f}.json`, 'utf8'));
const cat = json('catalog').structures, att = json('attachments');
const ids = new Map(cat.map((s) => [s.id, s]));
const nodes = (f) => { const b = fs.readFileSync(`public/models/${f}.glb`); return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')); };

check(att.every((a) => ids.get(a.id)?.pack === 'attachments' && ids.get(a.id).mats[0] === a.kind), 'every area is in the catalogue with the same role');
const lost = att.filter((a) => !ids.has(a.bone));
check(lost.length === 0, 'every area lies on a bone of the model', lost.map((a) => a.id).join(' '));
const cross = att.filter((a) => /-[lr]$/.test(a.bone) && a.bone.slice(-1) !== a.side);
check(cross.length === 0, 'every area lies on a bone of its own side', cross.map((a) => a.id).join(' '));
const count = (s) => att.filter((a) => a.side === s).length;
check(count('l') === count('r'), 'left and right have the same areas', `${count('l')} left, ${count('r')} right`);
for (const tier of ['', 'ultra/', 'lite/']) {
  const g = nodes(`${tier}attachments`), mat = g.materials.map((m) => m.name);
  const wrong = g.scenes[0].nodes.map((i) => g.nodes[i]).filter((n) => att.find((a) => a.id === n.name)?.kind !== mat[g.meshes[n.mesh].primitives[0].material]);
  check(g.scenes[0].nodes.length === att.length && wrong.length === 0, `${tier || 'high/'}attachments: the colours match the roles`, wrong.slice(0, 5).map((n) => n.name).join(' '));
  // one mesh for both sides, drawn mirrored, was once changed twice: the right area then lay in the gap beside its bone
  const used = g.nodes.filter((n) => n.mesh !== undefined).map((n) => n.mesh), at = new Map(g.nodes.map((n) => [n.name, n]));
  check(new Set(used).size === used.length, `${tier || 'high/'}attachments: every area has a mesh of its own`);
  const off = [...at].filter(([k]) => /r$/.test(k)).filter(([k, a]) => { const b = at.get(`${k.slice(0, -1)}l`); return !b || Math.hypot(a.translation[0] + b.translation[0], a.translation[1] - b.translation[1], a.translation[2] - b.translation[2]) > 0.002 || Math.abs(a.scale[0] / b.scale[0] - 1) > 0.1; });
  check(off.length === 0, `${tier || 'high/'}attachments: the left side mirrors the right one`, off.map((x) => x[0]).join(' '));
  const wrongSide = [...at].filter(([k, a]) => /r$/.test(k) && a.translation[0] > (at.get(`${k.slice(0, -1)}l`)?.translation[0] ?? 9) + 0.001);
  check(wrongSide.length === 0, `${tier || 'high/'}attachments: every area lies on its own side`, wrongSide.map((x) => x[0]).join(' '));
  const m = nodes(`${tier}muscles`), y = (k) => { const n = m.nodes.find((q) => q.name === k); return n.translation[1]; };
  check(y('descending-part-of-trapezius-muscle-r') > y('ascending-part-of-trapezius-muscle-r') + 0.08, `${tier || 'high/'}muscles: the descending part of the trapezius is the upper one`);
}
const kinds = (m, re) => new Set(att.filter((a) => a.m === m && re.test(a.bone)).map((a) => a.kind));
const is = (m, re, k) => { const s = kinds(m, re); return s.size === 1 && s.has(k); };
check(is('serratus-anterior-muscle', /rib/, 'origin') && is('serratus-anterior-muscle', /scapula/, 'insertion'), 'the serratus anterior runs from the ribs to the scapula');
check(is('descending-part-of-trapezius-muscle', /occipital/, 'origin') && is('descending-part-of-trapezius-muscle', /clavicle/, 'insertion'), 'the descending trapezius runs from the occiput to the clavicle');
check(is('scalenus-anterior-muscle', /rib/, 'insertion') && is('pectoralis-minor-muscle', /scapula/, 'insertion') && is('external-abdominal-oblique-muscle', /hip/, 'insertion'), 'scalenus anterior, pectoralis minor and external oblique end where the books say');

// ------------------------------------------------------------------ names
const written = new Map(json('content').map((c) => [c.key, c])), marks = json('landmarks');
check(cat.every((s) => s.id && s.k) && ids.size === cat.length, 'every structure has an id of its own');
const plain = cat.filter((s) => s.pack !== 'attachments');
const odd = [...plain, ...marks].filter((s) => /\?|\/\/|\.$/.test(s.en));
check(odd.length === 0, 'no leftovers in the names', odd.map((s) => s.en).join(' | '));
const mute = [...plain, ...marks].filter((s) => !s.la && !written.get(s.k)?.la);
check(mute.length === 0, 'every structure and landmark has a Latin name', mute.map((s) => s.k).join(' '));
const tree = json('catalog').groups, bare = [...new Set(plain.flatMap((s) => s.path))].filter((g) => !tree[g]?.la);
check(bare.length === 0, 'every group has a Latin name', bare.join(' | '));

// ------------------------------------------------------------------ landmarks
const boxes = new Map();
for (const pack of new Set(plain.map((s) => s.pack))) {
  const g = nodes(`ultra/${pack}`);
  for (const n of g.nodes) {
    if (n.mesh === undefined) continue;
    const t = n.translation ?? [0, 0, 0], k = n.scale ?? [1, 1, 1], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const q of g.meshes[n.mesh].primitives) {
      const a = g.accessors[q.attributes.POSITION], f = a.normalized ? 1 / 32767 : 1;
      for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], a.min[i] * f * k[i] + t[i]); hi[i] = Math.max(hi[i], a.max[i] * f * k[i] + t[i]); }
    }
    boxes.set(n.name, [lo, hi]);
  }
}
// x is negative on the right of the body: four pairs once carried each other's names
const crossed = plain.filter((s) => { if (s.side !== 'r') return false; const a = boxes.get(s.id), b = boxes.get(s.id.replace(/-r$/, '-l')); return a && b && a[0][0] > b[0][0] + 0.001 && a[1][0] > b[1][0] + 0.001; });
check(crossed.length === 0, 'every structure of a pair lies on its own side', crossed.map((s) => s.id).join(' '));
const without = plain.filter((s) => !boxes.has(s.id));
check(without.length === 0, 'every structure has a mesh', without.map((s) => s.id).join(' '));
check(marks.every((l) => ids.has(l.on)), 'every landmark lies on a structure of the model');
check(new Set(marks.map((l) => `${l.on} ${l.k}`)).size === marks.length, 'no landmark is listed twice');
const far = marks.filter((l) => { const b = boxes.get(l.on); return !b || l.p.some((v, i) => v < b[0][i] - 0.004 || v > b[1][i] + 0.004); });
check(far.length === 0, 'every landmark lies on its bone or organ', far.map((l) => `${l.on}|${l.k}`).join(' '));
check(marks.every((l) => Math.abs(Math.hypot(...l.n) - 1) < 0.02), 'every landmark knows from which side it is seen');
const same = marks.filter((l) => l.k === ids.get(l.on).k);
check(same.length === 0, 'no landmark repeats the name of its bone', same.map((l) => l.k).join(' '));
const at = (on, k) => marks.find((l) => l.on === on && l.k === k)?.p;
for (const s of ['r', 'l']) {
  const m = s === 'r' ? 1 : -1; // medial is towards x = 0
  check(at(`femur-${s}`, 'medial-supracondylar-line')[0] * m > at(`femur-${s}`, 'lateral-supracondylar-line')[0] * m, `femur ${s}: the medial line is the medial one`);
}

if (failed) {
  console.error(`${failed} data checks failed`);
  process.exit(1);
}
