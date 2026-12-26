// Marks the structures that have an open edge:  node pipeline/open_ends.mjs [-n]
//
// Sheets of fascia, vessels with a cut end, the stomach with its window: their inside can be seen, so both sides
// have to be drawn. They get `open: true` in catalog.json. Bones and organs without an opening are drawn from
// outside only, which is quicker. Run it after refine.mjs and fix_names.py. -n only prints.
import fs from 'node:fs';
import path from 'node:path';
import { io, models, read, mend, len, sub, MM } from './refine.mjs';

const file = path.join(models, '../data/catalog.json'), catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
const LEAST = 6; // mm around the opening
const wide = new Map();
for (const pack of new Set(catalog.structures.map((s) => s.pack))) {
  if (pack === 'attachments' || pack === 'senses') continue; // eyes.mjs says it for its own parts
  for (const node of (await io.read(path.join(models, `ultra/${pack}.glb`))).getRoot().listNodes()) {
    if (!node.getMesh()) continue;
    const m = read(node), once = new Map(), near = new Map(), seen = new Set();
    mend(m);
    for (const { w, I } of m.prims) for (let t = 0; t < I.length; t += 3) for (let c = 0; c < 3; c++) {
      const a = w[I[t + c]], b = w[I[t + (c + 1) % 3]], k = a < b ? a * 4294967296 + b : b * 4294967296 + a;
      if (a !== b) once.set(k, (once.get(k) ?? 0) + (a < b ? 1 : -1));
    }
    for (const [k, n] of once) if (n) { const a = Math.floor(k / 4294967296), b = k % 4294967296; (near.get(a) ?? near.set(a, []).get(a)).push(b); (near.get(b) ?? near.set(b, []).get(b)).push(a); }
    for (const s of near.keys()) {
      if (seen.has(s)) continue;
      const todo = [s];
      let around = 0;
      for (seen.add(s); todo.length;) { const a = todo.pop(); for (const b of near.get(a)) { around += len(sub(m.P[a], m.P[b])) / 2 / MM; if (!seen.has(b)) { seen.add(b); todo.push(b); } } }
      if (around >= LEAST) wide.set(node.getName(), Math.max(wide.get(node.getName()) ?? 0, around));
    }
  }
}
for (const s of catalog.structures) { if (wide.has(s.id)) s.open = true; else delete s.open; }
const by = {}; for (const s of catalog.structures) if (s.open) by[s.pack] = (by[s.pack] ?? 0) + 1;
console.log('structures with an opening:', wide.size, JSON.stringify(by));
if (!process.argv.includes('-n')) fs.writeFileSync(file, JSON.stringify(catalog));
