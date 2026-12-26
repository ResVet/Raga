// Bone matrices along every track for solve.c:  node tracks.mjs [track ...]
//
// The solver walks from the anatomical position to the start of the track and then along it. A track that
// passes through the anatomical position is walked outwards from there in both directions instead, so that
// the muscles never have to find their way back from a deformed state.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '../../src/engine');
const out = await build({ stdin: { contents: `export * from './skeleton'; export * from './tracks';`, resolveDir: src, loader: 'ts' }, bundle: true, format: 'esm', write: false, logLevel: 'error' });
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { Skeleton, TRACKS, poseAt } = mod;
const work = path.join(process.env.RAGA_RIG ?? path.join(here, '../../.cache/rig'), '/'), dir = work + 'tracks', only = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const skel = new Skeleton(JSON.parse(fs.readFileSync(work + 'skeleton.draft.json', 'utf8')));
const ids = skel.ids.filter((i) => !i.endsWith('-l'));
const MAX = 5; // degrees per step

// size of a step: the largest joint angle; joints that follow each other in a chain (spine, fingers, toes) add up
const WEIGHT = { breath: 30, lar: 1, jaw: 1.5, swallow: 30 };
const CHAIN = { lum: ['spine', 1], tho: ['spine', 1], cer: ['spine', 1], nod: ['spine', 1], fi: ['finger', 0.6], f2: ['finger', 0.6], f3: ['finger', 0.6], f4: ['finger', 0.6], f5: ['finger', 0.6], th: ['thumb', 0.7], to: ['toe', 0.6], gt: ['big toe', 0.7] };
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k.split('.')[0], Math.abs((a[k] ?? 0) - (b[k] ?? 0))]);
const span = (a, b) => {
  const sum = {};
  for (const [k, v] of diff(a, b)) { const [g, w] = CHAIN[k] ?? [null, WEIGHT[k] ?? 1]; if (g) sum[g] = (sum[g] ?? 0) + v * w; else sum[k + v] = Math.max(sum[k + v] ?? 0, v * w); }
  return Math.max(0, ...Object.values(sum));
};
const total = (p) => diff(p, {}).reduce((s, [k, v]) => s + v * (WEIGHT[k] ?? 1), 0);
const mix = (a, b, f) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] ?? 0) * (1 - f) + (b[k] ?? 0) * f]));

function write(file, poses, keys) {
  const h = Buffer.alloc(12); h.writeInt32LE(poses.length, 0); h.writeInt32LE(ids.length, 4); h.writeInt32LE(keys.length, 8);
  const m = new Float32Array(poses.length * ids.length * 12);
  poses.forEach((p, s) => { const M = skel.solve(p); ids.forEach((id, i) => m.set(M.get(id), (s * ids.length + i) * 12)); });
  fs.writeFileSync(file, Buffer.concat([h, Buffer.from(Int32Array.from(keys).buffer), Buffer.from(m.buffer)]));
}

for (const t of TRACKS) {
  if (only.length && !only.includes(t.id)) continue;
  const at = Array.from({ length: t.keys }, (_, k) => k / (t.keys - 1));
  const ks = at.map((x) => poseAt(t.way, x, t.loop));
  // the stored position closest to rest is where the walk begins
  let z = 0; ks.forEach((p, k) => { if (total(p) < total(ks[z]) - 1e-6) z = k; });
  const parts = [];
  const walk = (list, name) => {
    const poses = [{}], keys = [];
    let last = {}; // a first position that is the anatomical one takes no step
    const go = (p, key) => { const n = Math.ceil(span(last, p) / MAX - 1e-9); for (let i = 1; i <= n; i++) poses.push(mix(last, p, i / n)); last = p; if (key) keys.push(poses.length - 1); };
    for (const p of t.from ?? []) go(p, false);
    for (const p of list) go(p, true);
    write(path.join(dir, `${t.id}.${name}.trk`), poses, keys);
    parts.push({ name, steps: poses.length, keys: keys.length });
  };
  walk(ks.slice(z), 'up');
  if (z > 0) walk(ks.slice(0, z).reverse(), 'down');
  fs.writeFileSync(path.join(dir, `${t.id}.json`), JSON.stringify({ id: t.id, keys: t.keys, zero: z, loop: !!t.loop, parts }));
  console.log(t.id, 'zero key', z, JSON.stringify(parts));
}
