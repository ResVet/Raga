// Writes every structure of a model pack as plain world-space arrays for the tools in this folder:
//
//   node geometry.mjs [pack ...]      ->  geo/<pack>.json (index) and geo/<pack>.bin
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(process.env.RAGA_RIG ?? path.join(root, '.cache/rig'), 'geo'), only = process.argv.slice(2);
const packs = only.length ? only : ['skeleton', 'joints', 'muscles', 'attachments', 'vessels', 'nerves', 'lymphoid', 'skin', 'viscera'];
const models = path.join(root, 'public/models');
fs.mkdirSync(out, { recursive: true });

for (const pack of packs) {
  const doc = await io.read(path.join(models, `${pack}.glb`));
  const index = [], chunks = [];
  let off = 0;
  const push = (a) => { chunks.push(Buffer.from(a.buffer, a.byteOffset, a.byteLength)); const at = off; off += a.byteLength; return at; };
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix(), prims = [], a = [0, 0, 0];
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    for (const pr of mesh.listPrimitives()) {
      const pos = pr.getAttribute('POSITION'), nor = pr.getAttribute('NORMAL'), n = pos.getCount();
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3), I = new Uint32Array(pr.getIndices().getArray());
      for (let i = 0; i < n; i++) {
        pos.getElement(i, a);
        for (let k = 0; k < 3; k++) P[i * 3 + k] = m[k] * a[0] + m[4 + k] * a[1] + m[8 + k] * a[2] + m[12 + k];
        if (!nor) continue;
        nor.getElement(i, a);
        const v = [0, 1, 2].map((k) => m[k] * a[0] + m[4 + k] * a[1] + m[8 + k] * a[2]), l = Math.hypot(...v) || 1;
        for (let k = 0; k < 3; k++) N[i * 3 + k] = v[k] / l;
      }
      if (det < 0) for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
      prims.push({ mat: pr.getMaterial()?.getName() ?? '', nv: n, nt: I.length / 3, p: push(P), n: push(N), i: push(I) });
    }
    index.push({ id: node.getName(), prims });
  }
  fs.writeFileSync(path.join(out, `${pack}.json`), JSON.stringify(index));
  fs.writeFileSync(path.join(out, `${pack}.bin`), Buffer.concat(chunks));
  console.log(pack, index.length, 'structures', (off / 1e6).toFixed(1), 'MB');
}
