/**
 * Run a TypeScript entry point from the repo under Node, with Vite's
 * `import.meta.env` shimmed.
 *
 * The Atlas modules import `import.meta.env.DEV` (eventBus), which is Vite-only
 * syntax and throws under plain tsx. Bundling with esbuild (already present as a
 * Vite dependency) and defining those fields is the smallest way to run the REAL
 * production modules from a benchmark harness without changing them or adding a
 * runtime dependency.
 *
 * Usage: node scripts/needle/run-ts.mjs <entry.ts> [args...]
 */
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const entry = process.argv[2];
if (!entry) {
  console.error('usage: node scripts/needle/run-ts.mjs <entry.ts> [args...]');
  process.exit(2);
}

const aliases = {
  '@renderer': resolve('src/renderer'),
  '@shared': resolve('src/shared'),
  '@main': resolve('src/main'),
  '@': resolve('src'),
};

const outdir = mkdtempSync(join(tmpdir(), 'gn-needle-'));
const outfile = join(outdir, 'entry.mjs');

await build({
  entryPoints: [resolve(entry)],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  logLevel: 'warning',
  alias: {
    '@renderer': resolve('src/renderer'),
    '@shared': resolve('src/shared'),
    '@main': resolve('src/main'),
    '@': resolve('src'),
  },
  loader: { '.md': 'text' },
  plugins: [
    {
      // Vite's `?raw` suffix: strip it and load the file as text. Aliases are
      // resolved here too, because this handler runs before esbuild's own.
      name: 'raw-md',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /\?raw$/ }, (args) => {
          let target = args.path.replace(/\?raw$/, '');
          for (const [prefix, root] of Object.entries(aliases)) {
            if (target === prefix) {
              target = root;
              break;
            }
            if (target.startsWith(`${prefix}/`)) {
              target = join(root, target.slice(prefix.length + 1));
              break;
            }
          }
          return { path: resolve(args.resolveDir, target), namespace: 'raw-text' };
        });
        pluginBuild.onLoad({ filter: /.*/, namespace: 'raw-text' }, (args) => ({
          contents: readFileSync(args.path, 'utf8'),
          loader: 'text',
        }));
      },
    },
  ],
  define: {
    'import.meta.env.DEV': 'false',
    'import.meta.env.PROD': 'true',
    'import.meta.env.MODE': '"production"',
    'import.meta.env.SSR': 'false',
    'import.meta.env.VITE_DEV_SERVER_URL': 'undefined',
  },
  external: ['@tauri-apps/api', '@tauri-apps/plugin-*'],
  banner: {
    js: [
      'import { createRequire as __cr } from "node:module";',
      'const require = __cr(import.meta.url);',
      // Minimal DOM shim: the production modules are browser code, and the
      // benchmark reuses their REAL parser and catalogue renderer. Nothing here
      // fakes behaviour under test — it only lets module-level code load.
      'const __noop = () => {};',
      'globalThis.window = globalThis;',
      'globalThis.localStorage = globalThis.localStorage ?? { getItem: () => null, setItem: __noop, removeItem: __noop, clear: __noop, key: () => null, length: 0 };',
      'globalThis.document = globalThis.document ?? { addEventListener: __noop, removeEventListener: __noop, createElement: () => ({ style: {}, appendChild: __noop, setAttribute: __noop, classList: { add: __noop, remove: __noop } }), body: { appendChild: __noop, removeChild: __noop }, head: { appendChild: __noop } };',
      'if (!globalThis.navigator) { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node" }, configurable: true }); }',
      'globalThis.matchMedia = globalThis.matchMedia ?? (() => ({ matches: false, addEventListener: __noop, removeEventListener: __noop }));',
      'globalThis.requestAnimationFrame = globalThis.requestAnimationFrame ?? ((fn) => setTimeout(fn, 0));',
    ].join('\n'),
  },
});

process.argv = [process.argv[0], outfile, ...process.argv.slice(3)];
await import(pathToFileURL(outfile).href);
