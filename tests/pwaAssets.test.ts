import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(process.cwd());
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function assertValidPng(relPath: string): void {
  const full = path.join(ROOT, relPath);
  expect(fs.existsSync(full), `${relPath} phải tồn tại`).toBe(true);
  const buf = fs.readFileSync(full);
  expect(buf.length).toBeGreaterThan(100);
  expect(Array.from(buf.subarray(0, 8))).toEqual(PNG_SIG);
}

describe('PWA, Open Graph & Production Readiness', () => {
  it('manifest.webmanifest hợp lệ, subpath-safe và đủ icon PNG/SVG thật', () => {
    const manifestPath = path.join(ROOT, 'public/manifest.webmanifest');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
      name: string;
      start_url: string;
      scope: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };

    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

    for (const icon of manifest.icons) {
      const iconRel = path.join('public', icon.src.replace(/^\.\//, ''));
      expect(fs.existsSync(path.join(ROOT, iconRel)), `${iconRel} phải tồn tại`).toBe(true);
    }

    assertValidPng('public/icon-192.png');
    assertValidPng('public/icon-512.png');
    assertValidPng('public/og-card.png');
  });

  it('Service Worker sw.js hỗ trợ offline và không dùng đường dẫn gốc /assets/ gãy subpath', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');
    expect(sw).toContain("'install'");
    expect(sw).toContain("'activate'");
    expect(sw).toContain("'fetch'");
    expect(sw).toContain('self.registration.scope');
    expect(sw).not.toMatch(/['"]\/assets\//);
  });

  it('index.html gắn đủ PWA/OG meta, và src/ không còn window.prompt blocking', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('id="ghost-import-row"');

    const mainTs = fs.readFileSync(path.join(ROOT, 'src/main.ts'), 'utf-8');
    expect(mainTs).not.toContain('window.prompt(');
  });

  it('vite.config.ts tắt sourcemap production và giữ base ./ cho GitHub Pages', () => {
    const cfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf-8');
    expect(cfg).toContain("base: './'");
    expect(cfg).toContain('sourcemap: false');
  });
});
