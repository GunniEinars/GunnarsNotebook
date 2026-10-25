/**
 * Local vision MUST NOT use a direct `fetch` in the packaged app.
 *
 * Measured on the built WebView2 binary: a direct POST to
 * `http://127.0.0.1:11434/api/chat` is refused by the browser as a CORS
 * preflight ("No 'Access-Control-Allow-Origin' header"), `analyzeImage` throws
 * `TypeError: Failed to fetch`, and every attached image reached the model as
 * "[Note: 1 image(s) were attached but could not be analyzed — vision model
 * unavailable.]". Photo/site vision was therefore unusable in every packaged
 * build while the browser dev path looked fine.
 *
 * The fix routes the Tauri path through `fetchFromOllama` (the mandatory IPC
 * bridge for Ollama) and keeps the streaming fetch only for the dev browser.
 * This guard pins the shape `tsc` cannot see: both calls are valid TypeScript.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/lib/ollamaService.ts'),
  'utf8'
);

function chatWithImagesBody(): string {
  const start = SOURCE.indexOf('private async chatWithImages(');
  expect(start).toBeGreaterThan(-1);
  const end = SOURCE.indexOf('  /**\n   * Parse JSON from model response', start);
  expect(end).toBeGreaterThan(start);
  return SOURCE.slice(start, end);
}

describe('local vision transport', () => {
  it('routes the packaged app through the Tauri IPC bridge', () => {
    const body = chatWithImagesBody();
    expect(body).toContain("this.fetchFromOllama('/api/chat'");
    expect(body).toContain('const inTauri = this.isInTauriContext();');
  });

  it('never reaches the direct fetch before the IPC branch', () => {
    const body = chatWithImagesBody();
    const ipc = body.indexOf('this.fetchFromOllama(');
    const direct = body.indexOf('await fetch(`${this.baseUrl}/api/chat`');
    expect(ipc).toBeGreaterThan(-1);
    expect(direct).toBeGreaterThan(ipc);
    // The direct call is only on the browser path, after the inTauri return.
    expect(body.slice(0, direct)).toContain('if (inTauri)');
    expect(body.slice(ipc, direct)).toContain('return {');
  });

  it('sends a non-streaming request over IPC and a streaming one in the browser', () => {
    const body = chatWithImagesBody();
    expect(body).toContain('stream: !inTauri');
  });
});
