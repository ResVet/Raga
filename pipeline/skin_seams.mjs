// Closes the hairlines in the skin:  node pipeline/skin_seams.mjs
//
// The skin is made of 250 regions, each a thin closed plate. Their edges do not meet exactly, least of all in the
// lite models, and dark dotted lines show between them. Every plate grows by a fraction of a millimetre on all sides,
// so that neighbours overlap. Where the rim of a plate still looks over the next one, it has the shade of the surface
// (and, in the lite models, its normal), so that it does not stand out. Runs once per file; the file remembers it.
import fs from 'node:fs';
import path from 'node:path';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { io, models, TIERS, read, write, pointNormals, sub, cross, len, MM } from './refine.mjs';

const GROW = { ultra: 0.2, high: 0.25, lite: 0.4 }; // mm
for (const tier of Object.keys(TIERS)) {
  const file = path.join(models, TIERS[tier].dir, 'skin.glb'), doc = await io.read(file), root = doc.getRoot();
  if (root.getExtras().seams) { console.log(tier, 'has been done before'); continue; }
  let n = 0;
  for (const mesh of root.listMeshes()) for (const node of mesh.listParents().filter((x) => x.propertyType === 'Node').slice(1)) {
    const own = doc.createMesh(node.getName());
    for (const pr of mesh.listPrimitives()) { const q = pr.clone().setIndices(pr.getIndices().clone()); for (const x of pr.listSemantics()) q.setAttribute(x, pr.getAttribute(x).clone()); own.addPrimitive(q); }
    node.setMesh(own);
  }
  for (const node of root.listNodes()) {
    if (!node.getMesh()?.listPrimitives().every((p) => p.getMaterial()?.getName() === 'skin')) continue;
    const m = read(node), N = pointNormals(m);
    // the corner that gets most light speaks for the point: it is on the outside. Among equals, the one with most surface
    const area = m.prims.map((p) => new Float64Array(p.w.length)), best = new Map();
    m.prims.forEach(({ w, I }, k) => { for (let t = 0; t < I.length; t += 3) { const [a, b, c] = [0, 1, 2].map((q) => m.P[w[I[t + q]]]), s = len(cross(sub(b, a), sub(c, a))); for (let q = 0; q < 3; q++) area[k][I[t + q]] += s; } });
    m.prims.forEach(({ w }, k) => w.forEach((id, i) => { const b = best.get(id); const score = ([p, q]) => m.prims[p].A[q] + 0.1 * Math.min(1, area[p][q] / 1e-4); if (!b || score([k, i]) > score(b)) best.set(id, [k, i]); }));
    const lit = m.prims.map((p) => [...p.A]), way = m.prims.map((p) => [...p.N]);
    m.prims.forEach((p) => p.w.forEach((id, i) => { const [k, j] = best.get(id); p.A[i] = lit[k][j]; if (tier === 'lite') p.N[i] = way[k][j]; }));
    m.P.forEach((p, i) => { for (let k = 0; k < 3; k++) p[k] += N[i][k] * GROW[tier] * MM; });
    write(doc, node, m);
    n++;
  }
  root.setExtras({ ...root.getExtras(), seams: 1 });
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: tier === 'ultra' ? EXTMeshoptCompression.EncoderMethod.QUANTIZE : EXTMeshoptCompression.EncoderMethod.FILTER });
  const was = fs.statSync(file).size;
  await io.write(file, doc);
  console.log(tier.padEnd(6), n, 'regions of skin grown by', GROW[tier], 'mm,', (was / 1e6).toFixed(2), '->', (fs.statSync(file).size / 1e6).toFixed(2), 'MB');
}
