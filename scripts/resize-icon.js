/**
 * ONE ATLAS application icon pipeline.
 *
 * Source of truth: the owner-approved artwork preserved at
 *   src-tauri/icons/source/one-atlas-logo-master.png
 * and its prepared derivatives:
 *   one-atlas-logo.png            full lockup, transparent
 *   one-atlas-emblem.png          the globe/book mark, transparent
 *   one-atlas-icon-square.png     1024 square, transparent (icon input)
 *
 * The approved artwork is never regenerated, recoloured or substituted. This
 * script only produces the Windows icon sizes and the standard Tauri platform
 * assets from the prepared square, and refreshes the favicon/UI derivatives.
 *
 * Run from the repository root:  node scripts/resize-icon.js
 */
const sharp = require('sharp');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ICONS = path.join(ROOT, 'src-tauri', 'icons');
const SOURCE = path.join(ICONS, 'source');
const SQUARE = path.join(SOURCE, 'one-atlas-icon-square.png');
const EMBLEM = path.join(SOURCE, 'one-atlas-emblem.png');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

async function render(size) {
  let pipeline = sharp(SQUARE).resize(size, size, {
    fit: 'contain',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  });
  // Small shell sizes lose the globe grid; a light sharpening pass keeps the
  // book and brain nodes legible without altering the design or its colours.
  if (size <= 48) pipeline = pipeline.sharpen({ sigma: 0.6, m1: 1.0, m2: 0.6 });
  return pipeline.png().toBuffer();
}

/** Write a real multi-resolution ICO (PNG-compressed frames, Vista+). */
function writeIco(file, frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const entries = Buffer.alloc(16 * frames.length);
  let offset = 6 + entries.length;
  const payloads = [];
  frames.forEach(({ size, png }, i) => {
    const e = i * 16;
    entries.writeUInt8(size === 256 ? 0 : size, e);
    entries.writeUInt8(size === 256 ? 0 : size, e + 1);
    entries.writeUInt8(0, e + 2);
    entries.writeUInt8(0, e + 3);
    entries.writeUInt16LE(1, e + 4);
    entries.writeUInt16LE(32, e + 6);
    entries.writeUInt32LE(png.length, e + 8);
    entries.writeUInt32LE(offset, e + 12);
    offset += png.length;
    payloads.push(png);
  });
  fs.writeFileSync(file, Buffer.concat([header, entries, ...payloads]));
}

async function main() {
  for (const input of [SQUARE, EMBLEM]) {
    if (!fs.existsSync(input)) throw new Error(`missing prepared source: ${input}`);
  }

  const frames = [];
  for (const size of SIZES) frames.push({ size, png: await render(size) });

  const writes = new Map([
    [path.join(ICONS, '32x32.png'), frames.find((f) => f.size === 32).png],
    [path.join(ICONS, '64x64.png'), frames.find((f) => f.size === 64).png],
    [path.join(ICONS, '128x128.png'), frames.find((f) => f.size === 128).png],
    [path.join(ICONS, '128x128@2x.png'), frames.find((f) => f.size === 256).png],
  ]);
  for (const [file, png] of writes) fs.writeFileSync(file, png);

  // icon.png is the high-resolution Tauri/taskbar source, not a shell frame.
  fs.writeFileSync(
    path.join(ICONS, 'icon.png'),
    await sharp(SQUARE).resize(512, 512, { fit: 'contain' }).png().toBuffer()
  );

  writeIco(path.join(ICONS, 'icon.ico'), frames);
  fs.copyFileSync(path.join(ICONS, 'icon.ico'), path.join(ROOT, 'public', 'icon.ico'));

  // UI / loading splash derivatives, from the same approved mark. The emblem is
  // wider than it is tall, so `contain` must pad with TRANSPARENT pixels; the
  // default padding is opaque black and produced a black tile around the mark.
  const emblem256 = await sharp(EMBLEM)
    .resize(256, 256, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(ROOT, 'public', 'branding', 'one-atlas-emblem.png'), emblem256);
  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', 'assets', 'one-atlas-emblem.png'), emblem256);

  // Standard Tauri platform assets (macOS/Store). Generate into a temp folder
  // so the app's own Android/iOS icons are not touched by a Windows-only change.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-atlas-icons-'));
  try {
    execFileSync('npx', ['tauri', 'icon', SQUARE, '--output', tmp], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: true,
    });
    for (const name of ['icon.icns', 'StoreLogo.png',
      'Square30x30Logo.png', 'Square44x44Logo.png', 'Square71x71Logo.png',
      'Square89x89Logo.png', 'Square107x107Logo.png', 'Square142x142Logo.png',
      'Square150x150Logo.png', 'Square284x284Logo.png', 'Square310x310Logo.png']) {
      const from = path.join(tmp, name);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(ICONS, name));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`ONE ATLAS icons written: ${SIZES.join(', ')} px`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
