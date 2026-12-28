import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function walkDistAssets(dir: string, root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkDistAssets(full, root));
    } else {
      const rel = relative(root, full).replace(/\\/g, '/');
      if (rel === 'sw.js') continue;
      if (/\.(html|js|css|svg|png|webp|woff2|webmanifest|ico)$/i.test(rel)) {
        out.push('./' + rel);
      }
    }
  }
  return out.sort();
}

function inkAliveSwPrecachePlugin(): Plugin {
  return {
    name: 'inkalive-sw-precache',
    apply: 'build',
    closeBundle() {
      const distDir = join(process.cwd(), 'dist');
      const swPath = join(distDir, 'sw.js');
      if (!existsSync(swPath)) return;
      const files = walkDistAssets(distDir, distDir);
      const hasher = createHash('sha256');
      for (const rel of files) {
        hasher.update(rel + '\n');
        hasher.update(readFileSync(join(distDir, rel.slice(2))));
      }
      const hash = hasher.digest('hex').slice(0, 8);
      const assets = Array.from(new Set(['./', ...files]));
      let sw = readFileSync(swPath, 'utf8');
      sw = sw
        .replace(/const CACHE_NAME = '[^']+';/, `const CACHE_NAME = 'inkalive-v9-${hash}';`)
        .replace(/const PRECACHE_REL = \[[\s\S]*?\];/, `const PRECACHE_REL = ${JSON.stringify(assets, null, 2)};`);
      writeFileSync(swPath, sw, 'utf8');
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [inkAliveSwPrecachePlugin()],
  server: {
    port: 5174,
    open: true
  },
  build: {
    target: 'es2022',
    sourcemap: false
  }
});
