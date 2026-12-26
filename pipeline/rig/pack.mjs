// Packs the solved muscle shapes for the app:  node pack.mjs [track ...]
//
//   public/motion/skeleton.json   segment tree (skeleton.ts)
//   public/motion/rig.json/.bin   the node clusters: which structures belong to them, rest positions, links
//   public/motion/<track>.bin     one movement: the motion of every node at the stored positions
//
// A node's motion is stored relative to the bone segment it stays closest to, which keeps the numbers small
// and makes interpolation between two stored positions follow the bone. Twelve 16-bit numbers per node and
// position, compressed with the meshoptimizer vertex codec.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const work = path.join(process.env.RAGA_RIG ?? path.join(root, '.cache/rig'), '/');
const out = path.join(root, 'public/motion/');
fs.mkdirSync(out, { recursive: true });
const js = await build({ stdin: { contents: `export * from './skeleton'; export * from './tracks'; export { POS_Q, LIN_Q, MOV_Q } from './rigStore';`, resolveDir: path.join(root, 'src/engine'), loader: 'ts' }, bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { Skeleton, TRACKS, poseAt, invert, mul, POS_Q, LIN_Q, MOV_Q } = await import('data:text/javascript;base64,' + Buffer.from(js.outputFiles[0].text).toString('base64'));

const only = process.argv.slice(2);
const def = JSON.parse(fs.readFileSync(work + 'skeleton.draft.json', 'utf8'));
fs.writeFileSync(out + 'skeleton.json', JSON.stringify(def));
const skel = new Skeleton(def);
const segs = skel.ids.filter((i) => !i.endsWith('-l'));

// ------------------------------------------------------------------ clusters
const clusters = JSON.parse(fs.readFileSync(work + 'clusters.json', 'utf8'));
const REC = 84; // bytes per node in a .nod file (nodes.c)
const chunks = [];
let total = 0;
for (const c of clusters) {
  const b = fs.readFileSync(`${work}nodes/${c.name}.nod`);
  let o = 0;
  const I = () => { const v = b.readInt32LE(o); o += 4; return v; };
  const n = I(), ne = I();
  const at = o;
  o += n * REC + ne * 12;
  const K = I(), nl = I();
  const pos = new Int16Array(K * 3);
  for (let k = 0; k < K; k++) { const i = I(); for (let a = 0; a < 3; a++) pos[k * 3 + a] = Math.round(b.readFloatLE(at + i * REC + a * 4) * POS_Q); }
  const link = new Uint16Array(nl * 2);
  for (let k = 0; k < nl * 2; k++) link[k] = I();
  c.K = K; c.nl = nl; c.pos = pos;
  chunks.push(Buffer.from(pos.buffer), Buffer.from(link.buffer));
  total += K;
}
// segment on which each node lies (nearest bone), for tissue beside a muscle that is not in play
const home = new Uint8Array(total);
{
  const geo = JSON.parse(fs.readFileSync(work + 'geo/skeleton.json', 'utf8')), bin = fs.readFileSync(work + 'geo/skeleton.bin');
  const pts = [];
  for (const g of geo) {
    const s = skel.boneSeg.get(g.id);
    const si = segs.indexOf(s);
    if (si < 0) continue;
    for (const p of g.prims) for (let i = 0; i < p.nv; i += Math.max(1, Math.floor(p.nv / 300))) pts.push([bin.readFloatLE(p.p + i * 12), bin.readFloatLE(p.p + i * 12 + 4), bin.readFloatLE(p.p + i * 12 + 8), si]);
  }
  let b = 0;
  for (const c of clusters) {
    for (let i = 0; i < c.K; i++) {
      const x = c.pos[i * 3] / POS_Q, y = c.pos[i * 3 + 1] / POS_Q, z = c.pos[i * 3 + 2] / POS_Q;
      let m = Infinity;
      for (const p of pts) { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2; if (d < m) { m = d; home[b + i] = p[3]; } }
    }
    b += c.K;
  }
}
chunks.push(Buffer.from(home));
const nodes = Buffer.concat(chunks);
// every movement names the set of nodes it was made for, so that files of two different bakes are never mixed
const stamp = createHash('sha1').update(nodes).update(segs.join()).digest('hex').slice(0, 10);
fs.writeFileSync(out + 'rig.bin', nodes);
fs.writeFileSync(out + 'rig.json', JSON.stringify({ v: 1, stamp, segs, clusters: clusters.map((c) => ({ id: c.name, m: c.m, n: c.K, l: c.nl, ...(c.half ? { half: 1 } : {}) })) }));
console.log('clusters', clusters.length, 'nodes', total, (nodes.length / 1024).toFixed(0) + ' KB');

// ------------------------------------------------------------------ tracks
let sum = 0;
for (const t of TRACKS) {
  if (only.length && !only.includes(t.id)) continue;
  const mf = `${work}tracks/${t.id}.json`;
  if (!fs.existsSync(mf)) { console.log('no solution for', t.id); continue; }
  const meta = JSON.parse(fs.readFileSync(mf, 'utf8'));
  const parts = {};
  for (const p of meta.parts) {
    const b = fs.readFileSync(`${work}sol/${t.id}.${p.name}.${process.env.RAGA_RAW ? "sol" : "fix"}`);
    let o = 0;
    const nc = b.readInt32LE(o), nk = b.readInt32LE(o + 4);
    o += 8;
    const res = [];
    for (let c = 0; c < nc; c++) {
      const r = b.readInt32LE(o); o += 4;
      if (r !== -1) { res.push({ rigid: r }); continue; }
      const len = clusters[c].K * nk * 12;
      res.push({ m: new Float32Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + len * 4)) });
      o += len * 4;
    }
    parts[p.name] = res;
  }
  const keys = Array.from({ length: t.keys }, (_, k) => skel.solve(poseAt(t.way, k / (t.keys - 1), t.loop)));
  const inv = keys.map((M) => segs.map((s) => invert(M.get(s))));
  const moving = [], rigid = [], refs = [];
  const rows = [];
  let worst = 0;
  clusters.forEach((c, ci) => {
    const up = parts.up[ci], down = parts.down?.[ci];
    if (up.rigid !== undefined && (!down || down.rigid !== undefined)) {
      if (up.rigid >= 0) rigid.push([ci, up.rigid]);
      return;
    }
    const mat = (k, i) => {
      const src = k >= meta.zero ? up : down, q = k >= meta.zero ? k - meta.zero : meta.zero - 1 - k;
      if (src.rigid !== undefined) return keys[k].get(segs[src.rigid]);
      return src.m.subarray((q * c.K + i) * 12, (q * c.K + i + 1) * 12);
    };
    moving.push(ci);
    for (let i = 0; i < c.K; i++) {
      const x = [c.pos[i * 3] / POS_Q, c.pos[i * 3 + 1] / POS_Q, c.pos[i * 3 + 2] / POS_Q];
      // the segment in whose frame this node moves least
      let best = 0, bv = Infinity;
      for (let s = 0; s < segs.length; s++) {
        let e = 0;
        for (let k = 0; k < t.keys && e < bv; k++) {
          const m = mat(k, i), v = inv[k][s];
          const px = m[0] * x[0] + m[1] * x[1] + m[2] * x[2] + m[3], py = m[4] * x[0] + m[5] * x[1] + m[6] * x[2] + m[7], pz = m[8] * x[0] + m[9] * x[1] + m[10] * x[2] + m[11];
          const dx = v[0] * px + v[1] * py + v[2] * pz + v[3] - x[0], dy = v[4] * px + v[5] * py + v[6] * pz + v[7] - x[1], dz = v[8] * px + v[9] * py + v[10] * pz + v[11] - x[2];
          e = Math.max(e, dx * dx + dy * dy + dz * dz);
        }
        if (e < bv) { bv = e; best = s; }
      }
      refs.push(best);
      const loc = Array.from({ length: t.keys }, (_, k) => mul(inv[k][best], mat(k, i)));
      if (t.loop) { // both ends show the same moment but were reached on different ways: share out the difference
        const d = loc[t.keys - 1].map((v, q) => v - loc[0][q]);
        loc.forEach((l, k) => { for (let q = 0; q < 12; q++) l[q] -= d[q] * (k / (t.keys - 1) - 0.5); });
      }
      for (let k = 0; k < t.keys; k++) {
        const l = loc[k];
        const row = new Int16Array(12);
        for (let a = 0; a < 3; a++) {
          for (let b = 0; b < 3; b++) row[a * 3 + b] = Math.max(-32767, Math.min(32767, Math.round(l[a * 4 + b] * LIN_Q)));
          const d = l[a * 4] * x[0] + l[a * 4 + 1] * x[1] + l[a * 4 + 2] * x[2] + l[a * 4 + 3] - x[a];
          worst = Math.max(worst, Math.abs(d));
          row[9 + a] = Math.max(-32767, Math.min(32767, Math.round(d * MOV_Q)));
        }
        rows.push(row);
      }
    }
  });
  const flat = new Int16Array(rows.length * 12);
  rows.forEach((r, i) => flat.set(r, i * 12));
  const enc = rows.length ? MeshoptEncoder.encodeVertexBuffer(new Uint8Array(flat.buffer), rows.length, 24) : new Uint8Array(0);
  const head = Buffer.from(JSON.stringify({ v: 1, rig: stamp, id: t.id, keys: t.keys, ...(t.loop ? { loop: 1 } : {}), moving, rigid, n: rows.length / t.keys, enc: enc.length }));
  const pad = Buffer.alloc((4 - ((head.length + refs.length) % 4)) % 4);
  const len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  const file = Buffer.concat([len, head, Buffer.from(Uint8Array.from(refs)), pad, Buffer.from(enc)]);
  fs.writeFileSync(`${out}${t.id}.bin`, file);
  sum += file.length;
  console.log(t.id.padEnd(11), 'muscles', String(moving.length).padStart(3), 'nodes', String(refs.length).padStart(5), (file.length / 1024).toFixed(0).padStart(5) + ' KB', 'largest shift', (worst * 1000).toFixed(0) + ' mm');
}
console.log('all tracks', (sum / 1024 / 1024).toFixed(2) + ' MB');
