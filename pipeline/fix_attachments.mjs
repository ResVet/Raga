// Corrects names, sides and roles that are wrong in the source model:  node pipeline/fix_attachments.mjs
//
// Works on the finished files (public/models, public/data) and can be run again without harm. What it does:
//
//   1  The upper and the lower part of the trapezius carry each other's name.
//   2  Some painted areas of the right side are labelled left and the other way round.
//   3  Some areas exist on the right side only, labelled left. They get the right name and a mirrored copy.
//   4  Origin and insertion are exchanged for a number of muscles. The convention followed here is that of
//      Gray's Anatomy and Moore: the origin is the end that stays put in the usual action.
//   5  Three areas belong to another muscle than the one they are named after, and one lies on the wrong bone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8'));
const catalog = read('catalog.json'), att = read('attachments.json');

// ------------------------------------------------------------------ rules
const otherPart = (s) => s.replace(/(^|\b)(as|des)cending-part-of-trapezius/, (_, a, b) => `${a}${b === 'as' ? 'des' : 'as'}cending-part-of-trapezius`);
const otherPartEn = (s) => s.replace(/^(As|Des)cending part of trapezius/, (_, b) => `${b === 'As' ? 'Des' : 'As'}cending part of trapezius`);
const flip = (s) => s.replace(/([lr])$/, (c) => (c === 'l' ? 'r' : 'l'));
const mirrorBone = (b) => b.replace(/-([lr])$/, (_, c) => (c === 'l' ? '-r' : '-l'));

// 2: both sides are there, with the labels exchanged
const SWAPPED = ['procerus-muscle-o', 'rectus-posterior-minor-capitis-muscle-o', 'rectus-posterior-major-capitis-muscle-o', 'rectus-lateralis-capitis-muscle-o', 'rectus-anterior-capitis-muscle-o', 'rectus-anterior-capitis-muscle-e',
  'scalenus-anterior-muscle-e', 'scalenus-anterior-muscle-e1', 'scalenus-anterior-muscle-e2', 'scalenus-medius-muscle-e', 'scalenus-medius-muscle-e1', 'scalenus-posterior-muscle-e', 'piriformis-muscle-o', 'serratus-anterior-muscle-e2'];
// 3: only the right one is there, and it is called left
const LONE = ['procerus-muscle-e', 'serratus-posterior-inferior-muscle-e', 'serratus-posterior-inferior-muscle-e1', 'serratus-posterior-inferior-muscle-e2', 'serratus-posterior-inferior-muscle-e3',
  'serratus-posterior-superior-muscle-e', 'serratus-posterior-superior-muscle-e1', 'serratus-posterior-superior-muscle-e2', 'serratus-posterior-superior-muscle-e3',
  'serratus-anterior-muscle-e1', 'serratus-anterior-muscle-e8', 'short-head-of-biceps-brachii-o', 'pectineus-muscle-e', 'short-head-of-biceps-femoris-e', 'piriformis-muscle-e', 'pronator-quadratus-o', 'pronator-quadratus-e',
  'plantar-interossei-muscles-o', 'plantar-interossei-muscles-o1', 'plantar-interossei-muscles-o2', 'plantar-interossei-muscles-e', 'plantar-interossei-muscles-e1', 'plantar-interossei-muscles-e2'];
// 5: areas named after the wrong muscle, bones that were matched wrongly, and one area on the wrong bone
const BELONGS = { 'extensor-hallucis-longus-e': 'extensor-hallucis-brevis-e', 'lateral-pterygoid-muscle-o': 'medial-pterygoid-muscle-o8', 'lateral-pterygoid-muscle-o1': 'medial-pterygoid-muscle-o9' };
const BONE = { 'rectus-abdominis-muscle-ol': 'costal-cartilage-of-fifth-rib-l', 'popliteus-muscle-ol': 'femur-l' };
const DROP = /^extensor-carpi-ulnaris-e[lr]$/; // painted on the triquetrum; the tendon ends on the fifth metacarpal
// 4: [muscle, bones, role]
const ANY = /./;
const ROLE = [
  ['descending-part-of-trapezius-muscle', /occipital/, 'origin'], ['descending-part-of-trapezius-muscle', /clavicle/, 'insertion'],
  ['ascending-part-of-trapezius-muscle', /scapula/, 'insertion'], ['transverse-part-of-trapezius-muscle', /scapula/, 'insertion'],
  ['serratus-anterior-muscle', /rib/, 'origin'], ['serratus-anterior-muscle', /scapula/, 'insertion'],
  ['pectoralis-minor-muscle', /rib/, 'origin'], ['pectoralis-minor-muscle', /scapula/, 'insertion'],
  ['sternocostal-head-of-pectoralis-major-muscle', ANY, 'origin'], ['subclavius-muscle', /clavicle/, 'insertion'],
  ['latissimus-dorsi-muscle', /scapula/, 'origin'],
  ['rectus-abdominis-muscle', /cartilage|xiphoid/, 'insertion'], ['external-abdominal-oblique-muscle', /hip-bone/, 'insertion'], ['internal-abdominal-oblique-muscle', /rib/, 'insertion'],
  ['scalenus-anterior-muscle', /rib/, 'insertion'], ['scalenus-anterior-muscle', /vertebra/, 'origin'], ['scalenus-medius-muscle', /rib/, 'insertion'], ['scalenus-medius-muscle', /vertebra/, 'origin'], ['scalenus-posterior-muscle', /vertebra/, 'origin'],
  ['obliquus-superior-capitis-muscle', /occipital/, 'insertion'], ['obliquus-inferior-capitis-muscle', /atlas/, 'insertion'], ['obliquus-inferior-capitis-muscle', /axis/, 'origin'],
  ['rectus-posterior-major-capitis-muscle', /occipital/, 'insertion'], ['rectus-posterior-major-capitis-muscle', /axis/, 'origin'], ['rectus-posterior-minor-capitis-muscle', /occipital/, 'insertion'], ['rectus-posterior-minor-capitis-muscle', /atlas/, 'origin'],
  ['rectus-lateralis-capitis-muscle', /occipital/, 'insertion'], ['rectus-anterior-capitis-muscle', /occipital/, 'insertion'], ['rectus-anterior-capitis-muscle', /atlas/, 'origin'], ['longus-capitis-muscle', /occipital/, 'insertion'],
  ['thyrohyoid-muscle', /thyroid/, 'origin'], ['thyrohyoid-muscle', /hyoid-bone/, 'insertion'], ['anterior-belly-of-digastric-muscle', /mandible/, 'origin'],
  ['procerus-muscle', /nasal/, 'origin'], ['procerus-muscle', /frontal/, 'insertion'], ['nasalis-muscle', /nasal/, 'insertion'],
  ['adductor-pollicis', /capitate/, 'origin'], ['short-head-of-biceps-femoris', /femur/, 'origin'],
  ['transverse-head-of-adductor-hallucis', /metatarsal/, 'origin'], ['transverse-head-of-adductor-hallucis', /sesamoid/, 'insertion'], ['opponens-digiti-minimi-muscle-of-foot', /metatarsal/, 'insertion'],
];

// ------------------------------------------------------------------ what every area is called from now on
const done = att.some((a) => a.id === 'pectineus-muscle-er');
if (done) { console.log('already corrected'); process.exit(0); }
const base = (id) => id.slice(0, -1);
const plan = new Map(); // old id -> { id, twin }
for (const a of att) {
  if (DROP.test(a.id)) { plan.set(a.id, null); continue; }
  let id = otherPart(a.id), twin = null;
  if (SWAPPED.includes(base(id))) id = flip(id);
  if (LONE.includes(base(id))) { twin = id; id = flip(id); }
  if (BELONGS[base(id)]) id = BELONGS[base(id)] + id.slice(-1);
  plan.set(a.id, { id, twin });
}
const role = new Map();
const records = [];
for (const a of att) {
  const p = plan.get(a.id);
  if (!p) continue;
  const side = p.id.slice(-1), m = p.id.replace(/-[oe]\d*[lr]$/, '');
  const rec = { ...a, id: p.id, m: /-[oe]\d*[lr]$/.test(a.id) && a.m === a.id.replace(/-[oe]\d*[lr]$/, '') ? m : otherPart(a.m), side, bone: BONE[a.id] ?? a.bone };
  const r = ROLE.find(([k, b]) => k === rec.m && b.test(rec.bone));
  if (r) rec.kind = r[2];
  role.set(p.id, rec.kind);
  records.push(rec);
  if (p.twin) records.push({ ...rec, id: p.twin, side: 'l', bone: mirrorBone(rec.bone) });
}

const byOld = new Map(catalog.structures.filter((s) => s.pack === 'attachments').map((s) => [s.id, s]));
const structures = [];
for (const s of catalog.structures) {
  if (s.pack === 'muscles' && /^(as|des)cending-part-of-trapezius/.test(s.id)) {
    structures.push({ ...s, fn: catalog.structures.find((q) => q.id === otherPart(s.id)).fn });
    continue;
  }
  if (s.pack !== 'attachments') { structures.push(s); continue; }
  const p = plan.get(s.id);
  if (!p) continue;
  const name = (id) => { const w = id.replace(/-([oe]\d*[lr])$/, '').replace(/-/g, ' '); return `${w[0].toUpperCase()}${w.slice(1)}.${id.match(/-([oe]\d*[lr])$/)?.[1] ?? ''}`; };
  const rec = { ...s, id: p.id, k: p.id, en: p.id === s.id ? s.en : p.id === otherPart(s.id) ? otherPartEn(s.en) : name(p.id), mats: [role.get(p.id)] };
  structures.push(rec);
  if (p.twin) structures.push({ ...rec, id: p.twin, k: p.twin, en: name(p.twin) });
}
if (new Set(structures.map((s) => s.id)).size !== structures.length) throw new Error('two structures share an id');

// ------------------------------------------------------------------ models
function edit(file, change) {
  const b = fs.readFileSync(file), n = b.readUInt32LE(12), rest = b.subarray(20 + n);
  const j = JSON.parse(b.subarray(20, 20 + n).toString('utf8'));
  change(j);
  let t = Buffer.from(JSON.stringify(j));
  t = Buffer.concat([t, Buffer.alloc((4 - (t.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20);
  h.write('glTF', 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + t.length + rest.length, 8); h.writeUInt32LE(t.length, 12); h.write('JSON', 16);
  fs.writeFileSync(file, Buffer.concat([h, t, rest]));
}
for (const tier of ['', 'ultra', 'lite']) {
  edit(path.join(root, 'models', tier, 'muscles.glb'), (j) => { for (const q of j.nodes) if (q.name) q.name = otherPart(q.name); for (const q of j.meshes) if (q.name) q.name = otherPart(q.name); });
  edit(path.join(root, 'models', tier, 'attachments.glb'), (j) => {
    const mat = Object.fromEntries(j.materials.map((m, i) => [m.name, i])), scene = j.scenes[j.scene ?? 0];
    const gone = new Set();
    for (let i = 0, n = j.nodes.length; i < n; i++) {
      const q = j.nodes[i], p = plan.get(q.name);
      if (p === undefined) throw new Error(`unknown area ${q.name}`);
      if (!p) { gone.add(i); continue; }
      q.name = p.id;
      j.meshes[q.mesh].name = p.id;
      for (const pr of j.meshes[q.mesh].primitives) pr.material = mat[role.get(p.id)];
      if (p.twin) {
        const [x, y, z] = q.translation ?? [0, 0, 0], [a, b, c] = q.scale ?? [1, 1, 1];
        if (q.rotation || q.matrix) throw new Error(`${q.name}: rotation not expected`);
        scene.nodes.push(j.nodes.push({ name: p.twin, translation: [-x, y, z], scale: [-a, b, c], mesh: q.mesh }) - 1);
      }
    }
    scene.nodes = scene.nodes.filter((i) => !gone.has(i));
  });
}
const save = (f, d) => fs.writeFileSync(path.join(root, 'data', f), JSON.stringify(d));
save('catalog.json', { ...catalog, structures });
save('attachments.json', records);
const defs = read('definitions.json');
if (defs['posterior-region-of-neck']) { defs['posterior-region-of-neck'].t = 'Covers the descending part of trapezius muscle.'; save('definitions.json', defs); }
console.log('areas', att.length, '->', records.length, 'renamed', [...plan].filter(([a, p]) => p && p.id !== a).length, 'mirrored', [...plan.values()].filter((p) => p?.twin).length, 'roles changed', records.filter((r) => { const o = [...plan].find(([, p]) => p && (p.id === r.id || p.twin === r.id))[0]; return att.find((a) => a.id === o).kind !== r.kind; }).length);
