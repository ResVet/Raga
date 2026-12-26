// Bone matrices along every track for solve.c:  node tracks.mjs <out dir> [track ...]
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
const [dir, ...only] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const skel = new Skeleton(JSON.parse(fs.readFileSync(process.env.RAGA_SKEL ?? '/home/claude/work/rig/skeleton.draft.json', 'utf8')));
const ids = skel.ids.filter((i) => !i.endsWith('-l'));
const MAX = 5; // degrees per step

const span = (a, b) => Math.max(0, ...[...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) * (WEIGHT[k.split('.')[0]] ?? 1)));
const WEIGHT = { breath: 30, 'lar': 1, jaw: 1.5, f2: 0.7, f3: 0.7, f4: 0.7, f5: 0.7, fi: 0.7, swallow: 30 };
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
  const ks = at.map((x) => poseAt(t.way, x));
  // the stored position closest to rest is where the walk begins
  const norm = (p) => span(p, {});
  let z = 0; ks.forEach((p, k) => { if (norm(p) < norm(ks[z])) z = k; });
  const parts = [];
  const walk = (list, name) => {
    const poses = [{}], keys = [];
    let last = {};
    const go = (p, key) => { const n = Math.max(1, Math.ceil(span(last, p) / MAX)); for (let i = 1; i <= n; i++) poses.push(mix(last, p, i / n)); last = p; if (key) keys.push(poses.length - 1); };
    for (const p of t.from ?? []) go(p, false);
    for (const p of list) go(p, true);
    write(path.join(dir, `${t.id}.${name}.trk`), poses, keys);
    parts.push({ name, steps: poses.length, keys: keys.length });
  };
  walk(ks.slice(z), 'up');
  if (z > 0) walk(ks.slice(0, z).reverse(), 'down');
  fs.writeFileSync(path.join(dir, `${t.id}.json`), JSON.stringify({ id: t.id, keys: t.keys, zero: z, parts }));
  console.log(t.id, 'zero key', z, JSON.stringify(parts));
}
