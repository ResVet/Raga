// Data for everything that is carried along by bones and muscles (follow.c):  node follow.mjs
//
//   public/motion/follow.json   groups of structures and what each of them holds on to
//   public/motion/follow.bin    nodes, links, and up to six drivers with weights per node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const work = path.join(process.env.RAGA_RIG ?? path.join(root, '.cache/rig'), '/');
const out = path.join(root, 'public/motion/');
const POS_Q = 16000, KD = 6;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'public/data/catalog.json'), 'utf8')).structures;
const skel = JSON.parse(fs.readFileSync(work + 'skeleton.draft.json', 'utf8'));
const segs = skel.segs.map((s) => s.id).filter((i) => !i.endsWith('-l'));
const bones = new Set(skel.segs.flatMap((s) => s.b));
const clusters = JSON.parse(fs.readFileSync(work + 'clusters.json', 'utf8'));
const taken = new Set(clusters.flatMap((c) => c.m));
const sideless = (id) => id.replace(/-[lr]$/, '');

// structures that share their nodes stay together where they meet: the parts of a vessel tree, of the skin,
// of the fasciae of the limbs
const FASCIA = /fascia|aponeurosis|septum|retinaculum|thoracolumbar|tarsus$|-ligament$/;
const kinds = {
  joints: { lig: 1, h: [0.007, 0.012], even: 1 },
  cartilage: { lig: 1, h: [0.013, 0.013], even: 3 },
  muscle: { lig: 1, h: [0.008, 0.016], even: 3 },
  mouth: { lig: 2, h: [0.005, 0.008], even: 1 },
  sheath: { lig: 0, h: [0.008, 0.014], even: 2 },
  fascia: { lig: 0, h: [0.011, 0.024], even: 4, one: 1 },
  vessels: { lig: 0, h: [0.009, 0.019], even: 4, one: 1 },
  nerves: { lig: 0, h: [0.009, 0.019], even: 4, one: 1 },
  lymphoid: { lig: 0, h: [0.010, 0.018], even: 3, one: 1 },
  skin: { lig: 0, h: [0.012, 0.028], even: 5, one: 1 },
  viscera: { lig: 0, h: [0.022, 0.022], even: 8, one: 1 },
};
const kindOf = (s) => {
  if (s.pack === 'skeleton') return 'cartilage';
  if (s.pack !== 'muscles') return s.pack;
  if (FASCIA.test(sideless(s.id))) return 'fascia';
  if (/oris|zygomaticus|labii|risorius|mentalis|septi-nasi/.test(s.id)) return 'mouth';
  return /bursa|sheath/.test(s.id) ? 'sheath' : 'muscle';
};
const groups = new Map();
for (const s of catalog) {
  if (s.pack === 'attachments' || s.on || bones.has(s.id) || bones.has(s.id.replace(/-l$/, '-r')) || taken.has(sideless(s.id))) continue;
  const k = kindOf(s), key = kinds[k].one ? k : s.id;
  if (!groups.has(key)) groups.set(key, { kind: kinds[k], pack: s.pack, m: [] });
  groups.get(key).m.push(s.id);
}
const packs = new Map();
const geo = (name) => {
  if (!packs.has(name)) packs.set(name, { idx: new Map(JSON.parse(fs.readFileSync(`${work}geo/${name}.json`, 'utf8')).map((g) => [g.id, g])), bin: fs.readFileSync(`${work}geo/${name}.bin`) });
  return packs.get(name);
};
const list = [...groups.values()], parts = [];
const I = (...v) => parts.push(Buffer.from(Int32Array.from(v).buffer));
I(list.length, segs.indexOf('skull'), segs.indexOf('mandible'));
for (const g of list) {
  const { idx, bin } = geo(g.pack);
  g.m = g.m.filter((id) => idx.has(id));
  I(g.kind.lig); parts.push(Buffer.from(Float32Array.from(g.kind.h).buffer)); I(g.m.length, g.kind.even);
  for (const id of g.m) {
    const pr = idx.get(id).prims;
    I(pr.reduce((n, p) => n + p.nv, 0), pr.reduce((n, p) => n + p.nt, 0));
    for (const p of pr) parts.push(bin.subarray(p.p, p.p + p.nv * 12));
    let o = 0;
    for (const p of pr) {
      const t = new Uint32Array(bin.buffer.slice(bin.byteOffset + p.i, bin.byteOffset + p.i + p.nt * 12));
      parts.push(Buffer.from(t.map((v) => v + o).buffer));
      o += p.nv;
    }
  }
}
fs.writeFileSync(work + 'follow.in', Buffer.concat(parts));
console.log(execFileSync(work + 'build/follow', [work + 'follow.in', work + 'skin.bin', work + 'follow.out'], { encoding: 'utf8' }).trim());
fs.rmSync(work + 'follow.in');

// ------------------------------------------------------------------ packing
const b = fs.readFileSync(work + 'follow.out');
let o = 0;
const R = () => { const v = b.readInt32LE(o); o += 4; return v; };
const clusterOf = [];
clusters.forEach((c, i) => { const f = fs.readFileSync(`${work}nodes/${c.name}.nod`); const K = f.readInt32LE(8 + f.readInt32LE(0) * 84 + f.readInt32LE(4) * 12); for (let k = 0; k < K; k++) clusterOf.push(i); });
const head = [], chunks = [];
let nodes = 0;
if (R() !== list.length) throw new Error('groups do not match');
for (const g of list) {
  const K = R(), nl = R();
  const pos = new Int16Array(K * 3), link = new Uint16Array(nl * 2);
  for (let i = 0; i < K * 3; i++, o += 4) pos[i] = Math.round(b.readFloatLE(o) * POS_Q);
  for (let i = 0; i < nl * 2; i++) link[i] = R();
  const drv = new Uint16Array(K * KD), w = new Uint8Array(K * KD);
  for (let i = 0; i < K; i++) { for (let k = 0; k < KD; k++, o += 2) drv[i * KD + k] = b.readUInt16LE(o); for (let k = 0; k < KD; k++) w[i * KD + k] = b[o++]; }
  const m = g.m.map((id) => {
    const near = new Set();
    for (let n = R(); n > 0; n--) { const i = R(); for (let k = 0; k < KD; k++) if (w[i * KD + k] > 6) { const d = drv[i * KD + k], q = d & 32767; near.add((q < segs.length ? q : segs.length + clusterOf[q - segs.length]) | (d & 32768)); } }
    return [id, ...[...near].sort((x, y) => x - y)];
  });
  chunks.push(Buffer.from(pos.buffer), Buffer.from(link.buffer), Buffer.from(drv.buffer), Buffer.from(w.buffer));
  head.push({ n: K, l: nl, m });
  nodes += K;
}
const rig = JSON.parse(fs.readFileSync(out + 'rig.json', 'utf8')).stamp; // follow.mjs runs after pack.mjs
fs.writeFileSync(out + 'follow.json', JSON.stringify({ v: 1, rig, k: KD, groups: head }));
fs.writeFileSync(out + 'follow.bin', Buffer.concat(chunks));
console.log('nodes', nodes, 'structures', list.reduce((n, g) => n + g.m.length, 0), (fs.statSync(out + 'follow.bin').size / 1024).toFixed(0) + ' KB', (fs.statSync(out + 'follow.json').size / 1024).toFixed(0) + ' KB');
for (const [k, g] of groups) if (g.kind.one) console.log('  ', k, head[list.indexOf(g)].n);
