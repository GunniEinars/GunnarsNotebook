
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// @ts-expect-error — vitest augments defineConfig for test mode
export default defineConfig(({ command }) => ({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@renderer': path.resolve(__dirname, './src/renderer'),
      '@main': path.resolve(__dirname, './src/main'),
      '@shared': path.resolve(__dirname, './src/shared'),
    },
  },
  base: command === 'serve' ? '/' : './',
  build: {
    target: 'esnext',
    outDir: 'dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          // Shell-level UI primitives — used eagerly by Layout/Header everywhere.
          'vendor-ui': ['framer-motion', 'lucide-react'],
          // Charts ride only with chart-bearing pages (all lazy now) — keep recharts
          // out of vendor-ui so it isn't pulled into startup by the shell's framer/lucide.
          'vendor-charts': ['recharts'],
          // Markdown rendering (notebook/AI output) — isolate the remark/rehype graph.
          'vendor-markdown': ['react-markdown'],
          'vendor-pdf': ['pdfjs-dist'],
          // Heavy document-processing libs (import/export flows only) — peeled out
          // of the main app chunk so they no longer bloat first paint.
          'vendor-docs': ['jspdf', 'mammoth', 'xlsx'],
          'vendor-utils': ['date-fns', 'zustand', 'zod'],
        },
      },
    },
  },
  esbuild: {
    target: 'esnext'
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'esnext'
    }
  },
  // Tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: 'localhost',
    // Tauri HMR configuration
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  // Prevent vite from obscuring Rust errors
  clearScreen: false,
  // Vitest configuration
  test: {
    globals: true,
    environment: 'jsdom',
    pool: 'vmThreads', // Required on Windows — default 'forks' hangs
    // Vitest defaults to 5s. Several guards walk the whole renderer tree
    // (noSelfRecursiveHelpers, localeDiscipline, atlasIdentityCoverage) and the
    // jsdom environment alone can take minutes to set up across 43 files on a
    // loaded machine — a run competing with a cargo build measured 375s of
    // environment time against 54s idle, and those guards then "failed" purely
    // on the clock. A suite that goes red when the machine is busy is a suite
    // people learn to ignore, which is worse than a slow one.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: ['./src/renderer/tests/setup.ts'],
    include: ['src/renderer/tests/**/*.test.ts', 'src/renderer/tests/**/*.test.tsx'],
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@renderer': path.resolve(__dirname, './src/renderer'),
      '@shared': path.resolve(__dirname, './src/shared'),
    },
  },
}));
