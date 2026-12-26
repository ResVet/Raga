import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** A short fingerprint of the models, the movements and the data (src/stamp.ts). */
function stamp() {
  const h = createHash('sha1');
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const f = join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else h.update(e.name).update(readFileSync(f));
    }
  };
  for (const d of ['models', 'motion', 'data']) walk(join('public', d));
  return h.digest('hex').slice(0, 10);
}

// GitHub Pages serves the site from /Raga/. Override with BASE=/ for other hosts.
export default defineConfig(({ command }) => ({
  base: process.env.BASE ?? '/Raga/',
  plugins: [react()],
  define: { __STAMP__: JSON.stringify(command === 'build' ? stamp() : '') },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: { three: ['three', 'three-mesh-bvh'] },
      },
    },
  },
}));
