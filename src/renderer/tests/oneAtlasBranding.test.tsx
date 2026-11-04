/**
 * ONE ATLAS branding — the approved logo is the only application icon source.
 *
 * The artwork was approved by the owner and must not be regenerated. These
 * checks hold the integration to that rule:
 *
 *   1. every Tauri/NSIS icon path the bundle advertises exists, and the
 *      Windows ICO really carries every shell size Windows asks for;
 *   2. the frontend shows that same artwork (the header mark), and the loading
 *      splash references the preserved public asset;
 *   3. the old application logo is not still referenced as the app icon.
 *
 * A test that only looked at filenames would pass on an empty or old icon, so
 * the ICO is parsed and the rendered <img> is read from the DOM.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../components/ai/AiStatusDots', () => ({ AiStatusDots: () => null }));
vi.mock('../components/ai/AiActionsPanel', () => ({ AiActionsPanel: () => null }));
vi.mock('../components/ai/PresenceToggle', () => ({ PresenceToggle: () => null }));

import i18n from '../i18n';
import { Header } from '../components/layout/Header';
import { APP_BRAND_NAME } from '../lib/branding';

const ROOT = process.cwd();
const ICON_DIR = join(ROOT, 'src-tauri', 'icons');

function icoSizes(path: string): number[] {
  const buf = readFileSync(path);
  const count = buf.readUInt16LE(4);
  const sizes: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = 6 + i * 16;
    const w = buf.readUInt8(offset);
    // 0 encodes 256 in the ICO directory.
    sizes.push(w === 0 ? 256 : w);
  }
  return sizes.sort((a, b) => a - b);
}

function pngSize(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase();
}

describe('ONE ATLAS branding assets', () => {
  it('the approved master is preserved byte-for-byte', () => {
    const master = join(ICON_DIR, 'source', 'one-atlas-logo-master.png');
    expect(existsSync(master)).toBe(true);
    expect(pngSize(master)).toEqual({ width: 1254, height: 1254 });
    // The owner-approved artwork is the only source; a recompressed or
    // regenerated master is a different asset, not this one.
    expect(sha256(master)).toBe('7B67D3AD098D26F7A1E65F3BF2F5485A581B93AC6492F7BE9E4ED3ABFBFAC2AB');
  });

  it('the Windows ICO carries every shell size', () => {
    const expected = [16, 24, 32, 48, 64, 128, 256];
    const icons = join(ICON_DIR, 'icon.ico');
    expect(icoSizes(icons)).toEqual(expected);
    // The favicon/notification copy is the same real icon, not a placeholder.
    expect(readFileSync(join(ROOT, 'public', 'icon.ico'))).toEqual(readFileSync(icons));
  });

  it('every icon path the bundle advertises exists', () => {
    const conf = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
    for (const rel of conf.bundle.icon as string[]) {
      expect(existsSync(join(ROOT, 'src-tauri', rel)), rel).toBe(true);
    }
    // The future NSIS installer icon is explicit and must point at the same ICO.
    expect(conf.bundle.windows.nsis.installerIcon).toBe('icons/icon.ico');
    expect(existsSync(join(ROOT, 'src-tauri', conf.bundle.windows.nsis.installerIcon))).toBe(true);
  });

  it('no active file still points at the deleted legacy logo', () => {
    // The old filenames may appear in historical reports; they must not be
    // read by the build, the icon pipeline or the running UI.
    const active = [
      'index.html',
      'scripts/resize-icon.js',
      'src-tauri/build.rs',
      'src-tauri/tauri.conf.json',
      'src/renderer/components/layout/Header.tsx',
      'src/renderer/components/ReminderManager.tsx',
    ];
    for (const rel of active) {
      const text = readFileSync(join(ROOT, rel), 'utf8');
      expect(text).not.toMatch(/AI Notebook\.png|AI-Notebook-Square|icon\.jpg/);
    }
  });

  it('the icon pipeline reads only the prepared approved square', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'resize-icon.js'), 'utf8');
    expect(script).toContain('one-atlas-icon-square.png');
    expect(script).toContain('one-atlas-emblem.png');
  });

  it('the calendar notification points at the real favicon asset', () => {
    const reminder = readFileSync(join(ROOT, 'src', 'renderer', 'components', 'ReminderManager.tsx'), 'utf8');
    expect(reminder).toContain("icon: '/icon.ico'");
    expect(reminder).not.toContain("'/icons/icon.ico'");
    expect(existsSync(join(ROOT, 'public', 'icon.ico'))).toBe(true);
  });

  it('the derived Tauri PNGs are real images, not renamed old assets', () => {
    expect(pngSize(join(ICON_DIR, '32x32.png'))).toEqual({ width: 32, height: 32 });
    expect(pngSize(join(ICON_DIR, '128x128.png'))).toEqual({ width: 128, height: 128 });
    expect(pngSize(join(ICON_DIR, '128x128@2x.png'))).toEqual({ width: 256, height: 256 });
    expect(pngSize(join(ICON_DIR, 'icon.png'))).toEqual({ width: 512, height: 512 });
  });

  it('the loading splash renders the approved emblem from the public asset', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('/branding/one-atlas-emblem.png');
    expect(html).toContain('ATLAS AI');
  });
});

describe('ONE ATLAS header branding', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
  });

  it('renders the approved mark with the product identity', async () => {
    await i18n.changeLanguage('en');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <Header />
        </MemoryRouter>
      );
    });

    const mark = container.querySelector(`img[alt="${APP_BRAND_NAME}"]`) as HTMLImageElement | null;
    expect(mark).not.toBeNull();
    expect(mark!.getAttribute('src')).toContain('one-atlas-emblem');
    expect(container.querySelector('nav')).not.toBeNull();
  });
});
