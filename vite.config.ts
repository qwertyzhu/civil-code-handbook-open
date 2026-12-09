import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function serviceWorkerPrecache(): Plugin {
  return {
    name: 'service-worker-precache',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      if (!dir) return;
      const html = readFileSync(join(dir, 'index.html'), 'utf8');
      const base = new URL('https://build.invalid/');
      const assets = new Set(Object.keys(bundle).map((name) => `./${name}`));
      for (const [, reference] of html.matchAll(/\s(?:src|href)=["']([^"']+)["']/gi)) {
        const url = new URL(reference, base);
        if (url.origin === base.origin && url.pathname !== '/') {
          assets.add(`.${url.pathname}${url.search}`);
        }
      }
      const worker = join(dir, 'sw.js');
      const build = JSON.stringify({ version: randomUUID(), assets: Array.from(assets).sort() });
      const source = readFileSync(worker, 'utf8');
      const marker = /^const BUILD = .*;$/m;
      if (!marker.test(source)) throw new Error('Service worker precache marker not found');
      writeFileSync(worker, source.replace(marker, () => `const BUILD = ${build};`));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorkerPrecache()],
  server: {
    port: 5188,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3721',
        changeOrigin: true,
      },
    },
  },
});
