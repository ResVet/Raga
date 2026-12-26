// Puts the landmarks of openings into the middle of the opening:  node pipeline/snap_foramina.mjs [-n]
//
// In the source the label of a foramen touches its rim or the bone beside it. Here the opening itself is looked for:
// seen along some axis near the label it is a patch of free view that bone surrounds on all sides. The landmark
// moves to the middle of that patch, its normal follows the axis, and `r` (m) says how wide the marked area has to be.
// Canals that bend or that have no free view through them are placed by hand in landmark_fixes.json, which has to be
// applied first. Safe to run again. -n only prints.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { io, models, read } from './refine.mjs';

const dry = process.argv.includes('-n'), only = process.argv.slice(2).filter((a) => a !== '-n');
const file = path.join(models, '../data/landmarks.json'), list = JSON.parse(fs.readFileSync(file, 'utf8'));
// how far around the label to look, how much free way there has to be on both sides (mm), the width it can have, and
// the side from which it is looked at (outwards, up, forwards)
const LOOK = {
  'foramen-ovale': [12, 12, 3, 9, 0.1, 1, 0.1], 'foramen-rotundum': [11, 7, 1.6, 4, 0.25, 0, 1], 'foramen-spinosum': [9, 6, 0.9, 2.7, 0.1, 1, 0.1],
  'foramen-transversarium': [11, 7, 3, 8, 0, 1, 0], 'canal-for-vertebral-artery': [12, 7, 4, 9, 0, 1, 0],
  'foramen-magnum': [34, 14, 26, 42, 0, -1, 0.2], 'obturator-foramen': [46, 14, 28, 52, 0.6, -0.4, 0.7], 'vertebral-foramen': [22, 12, 14, 27, 0, 1, 0],
  'anterior-sacral-foramina': [14, 12, 5, 14, 0.2, 0.3, 0.9], 'posterior-sacral-foramina': [14, 12, 5, 14, -0.2, 0.3, -0.9],
};
const sk = await io.read(path.join(models, 'ultra/skeleton.glb')), trees = new Map();
function tree(id) {
  if (trees.has(id)) return trees.get(id);
  const node = sk.getRoot().listNodes().find((n) => n.getName() === id);
  if (!node) return trees.set(id, null), null;
  const m = read(node), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.P.flat()), 3));
  g.setIndex(m.prims.flatMap(({ w, I }) => I.map((i) => w[i])));
  trees.set(id, new MeshBVH(g));
  return trees.get(id);
}
const axes = []; // even spread over half a sphere
for (let i = 0; i < 420; i++) { const z = 1 - (i + 0.5) / 420, a = i * 2.399963, r = Math.sqrt(1 - z * z); axes.push(new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), z)); }

const ray = new THREE.Ray();
/** the opening nearest to p seen along d: [distance, area, middle] */
function opening(t, p, d, R, depth, least, most) {
  const u = new THREE.Vector3(0.3, 0.9, 0.2).cross(d).normalize(), v = d.clone().cross(u), step = Math.max(0.35, R / 30), n = Math.floor(R / step), W = 2 * n + 1, free = new Uint8Array(W * W);
  ray.direction.copy(d);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
    ray.origin.copy(p).addScaledVector(u, i * step * 0.001).addScaledVector(v, j * step * 0.001).addScaledVector(d, -depth * 0.001);
    const h = t.raycastFirst(ray, THREE.DoubleSide);
    free[(i + n) * W + j + n] = !h || h.distance > 2 * depth * 0.001 ? 1 : 0;
  }
  let best = null;
  const seen = new Uint8Array(W * W);
  for (let s = 0; s < W * W; s++) {
    if (!free[s] || seen[s]) continue;
    const todo = [s]; seen[s] = 1; let c = 0, x = 0, y = 0, open = false, near = 1e9;
    while (todo.length) {
      const q = todo.pop(), i = Math.floor(q / W), j = q % W; c++; x += i - n; y += j - n; near = Math.min(near, Math.hypot(i - n, j - n) * step);
      if (i === 0 || j === 0 || i === W - 1 || j === W - 1) open = true;
      else for (const k of [q - 1, q + 1, q - W, q + W]) if (free[k] && !seen[k]) { seen[k] = 1; todo.push(k); }
    }
    const area = c * step * step;
    const width = 2 * Math.sqrt(area / Math.PI);
    if (open || c < 4 || width < least * 0.7 || width > most) continue;
    if (!best || near - Math.sqrt(area) * 0.5 < best[0] - Math.sqrt(best[1]) * 0.5) best = [near, area, p.clone().addScaledVector(u, (x / c) * step * 0.001).addScaledVector(v, (y / c) * step * 0.001)];
  }
  return best;
}
export { opening, tree, axes };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
for (const l of list) {
  const look = LOOK[l.k];
  if (!look || (only.length && !only.includes(l.k))) continue;
  const t = tree(l.on);
  if (!t) continue;
  const n = new THREE.Vector3(...l.n);
  let p = new THREE.Vector3(...l.p), hit = null;
  for (let round = 0; round < 2; round++) { // the second time from the middle that was found
    let best = null;
    const way = new THREE.Vector3(look[4] * (l.p[0] < 0 ? -1 : 1), look[5], look[6]).normalize();
    for (const d of axes) {
      if (Math.abs(d.dot(way)) < 0.82) continue;
      const o = opening(t, p, d, round ? Math.max(3, Math.sqrt(hit[1] / Math.PI) * 2.2) : look[0], look[1], look[2], look[3]);
      // the axis along which the opening is widest, close to the label
      const score = o ? Math.sqrt(o[1]) / look[3] - 1.2 * (o[0] / look[0]) : -1e9;
      if (o && (!best || score > best[0])) best = [score, o, d];
    }
    if (!best) break;
    hit = [best[1][0], best[1][1], best[2]]; p = best[1][2];
  }
  if (!hit) { console.log('no opening found for', l.k, l.on, l.side ?? ''); continue; }
  const away = p.distanceTo(new THREE.Vector3(...l.p)) * 1000, d = hit[2].clone();
  if (d.dot(new THREE.Vector3(look[4] * (l.p[0] < 0 ? -1 : 1), look[5], look[6])) < 0) d.negate();
  if (l.r && away < 2 && d.dot(n) > 0.8) continue; // is there already
  const r = Math.sqrt(hit[1] / Math.PI);
  console.log(l.k.padEnd(28), l.on.padEnd(18), 'moved', away.toFixed(1).padStart(5), 'mm  width', (2 * r).toFixed(1).padStart(5), 'mm  axis', d.toArray().map((x) => x.toFixed(2)).join(' '));
  l.p = p.toArray().map((x) => +x.toFixed(5)); l.n = d.toArray().map((x) => +x.toFixed(4)); l.r = +((r + 2.2) / 1000).toFixed(4);
}
if (!dry) fs.writeFileSync(file, JSON.stringify(list));
}
