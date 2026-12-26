// Surface points of every muscle and bone, tied to the skin nodes exactly as the app ties its vertices:
//
//   node samples.mjs          ->  skin.bin, read by clear.c
//
// Points lie 1 to 3 mm apart, closer on small muscles, each with its normal. Muscles follow four nodes, bones one segment.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(process.env.RAGA_RIG ?? path.join(here, '../../.cache/rig'), '/');
const js = await build({ stdin: { contents: `export * from './soft';`, resolveDir: path.join(here, '../../src/engine'), loader: 'ts' }, bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { bindVertices } = await import('data:text/javascript;base64,' + Buffer.from(js.outputFiles[0].text).toString('base64'));

function pack(name) {
  const meta = new Map(JSON.parse(fs.readFileSync(`${work}geo/${name}.json`, 'utf8')).map((g) => [g.id, g]));
  const bin = fs.readFileSync(`${work}geo/${name}.bin`);
  const f32 = (o, n) => new Float32Array(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + n * 4));
  const u32 = (o, n) => new Uint32Array(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + n * 4));
  return { has: (id) => meta.has(id), prims: (id) => meta.get(id).prims.map((p) => ({ p: f32(p.p, p.nv * 3), n: f32(p.n, p.nv * 3), i: u32(p.i, p.nt * 3) })) };
}

/** Even points on the triangles of a structure; one per small cell and rough direction. */
function sample(prims, half, step, out) {
  const cell = step * 0.9;
  const seen = new Set();
  for (const { p, n, i } of prims) for (let t = 0; t < i.length; t += 3) {
    const a = i[t] * 3, b = i[t + 1] * 3, c = i[t + 2] * 3;
    const e = (u, v) => Math.hypot(p[u] - p[v], p[u + 1] - p[v + 1], p[u + 2] - p[v + 2]);
    const m = Math.max(1, Math.ceil(Math.max(e(a, b), e(b, c), e(a, c)) / step));
    // the side a triangle faces, from its vertex normals
    for (let r = 0; r <= m; r++) for (let s = 0; s <= m - r; s++) {
      const u = r / m, v = s / m, w = 1 - u - v;
      const x = [0, 1, 2].map((k) => p[a + k] * w + p[b + k] * u + p[c + k] * v);
      if (half && x[0] > 0.002) continue;
      const q = [0, 1, 2].map((k) => n[a + k] * w + n[b + k] * u + n[c + k] * v), l = Math.hypot(...q) || 1;
      q[0] /= l; q[1] /= l; q[2] /= l;
      const ax = Math.abs(q[0]) > Math.abs(q[1]) ? (Math.abs(q[0]) > Math.abs(q[2]) ? 0 : 2) : Math.abs(q[1]) > Math.abs(q[2]) ? 1 : 2;
      const key = `${Math.floor(x[0] / cell)},${Math.floor(x[1] / cell)},${Math.floor(x[2] / cell)},${ax}${q[ax] > 0 ? 1 : 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.x.push(...x);
      out.n.push(...q);
    }
  }
}

const chunks = [];
const I = (...v) => chunks.push(Buffer.from(Int32Array.from(v).buffer));
const F = (v) => chunks.push(Buffer.from(Float32Array.from(v).buffer));

const clusters = JSON.parse(fs.readFileSync(work + 'clusters.json', 'utf8'));
const mu = pack('muscles'), jo = pack('joints'), REC = 84;
I(clusters.length);
let total = 0;
for (const c of clusters) {
  const b = fs.readFileSync(`${work}nodes/${c.name}.nod`);
  const n = b.readInt32LE(0), ne = b.readInt32LE(4);
  let o = 8 + n * REC + ne * 12;
  const K = b.readInt32LE(o), nl = b.readInt32LE(o + 4);
  o += 8;
  const pos = new Float32Array(K * 3), fixed = new Int32Array(K), link = new Uint16Array(nl * 2);
  for (let k = 0; k < K; k++, o += 4) {
    const at = 8 + b.readInt32LE(o) * REC;
    for (let a = 0; a < 3; a++) pos[k * 3 + a] = b.readFloatLE(at + a * 4);
    fixed[k] = b.readInt32LE(at + 64) >= 0 ? 1 : 0; // rides on a bone
  }
  for (let k = 0; k < nl * 2; k++, o += 4) link[k] = b.readInt32LE(o);
  let mean = 0;
  for (let k = 0; k < nl; k++) mean += Math.hypot(...[0, 1, 2].map((a) => pos[link[k * 2] * 3 + a] - pos[link[k * 2 + 1] * 3 + a])) / nl;
  const step = Math.min(0.003, Math.max(0.001, mean * 0.2));
  const src = c.joint ? jo : mu;
  const s = { x: [], n: [] }, idx = [], w = [];
  for (const m of c.m) {
    const id = src.has(m + '-r') ? m + '-r' : m;
    const from = s.x.length;
    sample(src.prims(id), c.half, step, s);
    const r = bindVertices(s.x.slice(from), { pos, link });
    for (const v of r.idx) idx.push(v);
    for (const v of r.w) w.push(v / 255);
  }
  total += s.x.length / 3;
  I(K, nl, s.x.length / 3); F([step]);
  F(pos); I(...fixed); I(...link); F(s.x); F(s.n);
  for (let q = 0; q < idx.length; q += 4096) I(...idx.slice(q, q + 4096));
  F(w);
}
const skel = JSON.parse(fs.readFileSync(work + 'skeleton.draft.json', 'utf8'));
const segs = skel.segs.filter((s) => !s.id.endsWith('-l')), sk = pack('skeleton');
I(segs.length);
let bones = 0;
for (const g of segs) {
  const s = { x: [], n: [] };
  for (const b of g.b) if (sk.has(b)) sample(sk.prims(b), false, 0.0026, s);
  bones += s.x.length / 3;
  I(s.x.length / 3); F(s.x); F(s.n);
}
fs.writeFileSync(work + 'skin.bin', Buffer.concat(chunks));
console.log('muscle points', total, 'bone points', bones);
