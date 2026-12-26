// The painted attachment areas and the names that were corrected in pipeline/fix_attachments.mjs.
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
  const m = nodes(`${tier}muscles`), y = (k) => { const n = m.nodes.find((q) => q.name === k); return n.translation[1]; };
  check(y('descending-part-of-trapezius-muscle-r') > y('ascending-part-of-trapezius-muscle-r') + 0.08, `${tier || 'high/'}muscles: the descending part of the trapezius is the upper one`);
}
const kinds = (m, re) => new Set(att.filter((a) => a.m === m && re.test(a.bone)).map((a) => a.kind));
const is = (m, re, k) => { const s = kinds(m, re); return s.size === 1 && s.has(k); };
check(is('serratus-anterior-muscle', /rib/, 'origin') && is('serratus-anterior-muscle', /scapula/, 'insertion'), 'the serratus anterior runs from the ribs to the scapula');
check(is('descending-part-of-trapezius-muscle', /occipital/, 'origin') && is('descending-part-of-trapezius-muscle', /clavicle/, 'insertion'), 'the descending trapezius runs from the occiput to the clavicle');
check(is('scalenus-anterior-muscle', /rib/, 'insertion') && is('pectoralis-minor-muscle', /scapula/, 'insertion') && is('external-abdominal-oblique-muscle', /hip/, 'insertion'), 'scalenus anterior, pectoralis minor and external oblique end where the books say');
if (failed) {
  console.error(`${failed} data checks failed`);
  process.exit(1);
}
