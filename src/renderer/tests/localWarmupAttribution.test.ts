/**
 * A local readiness warmup is NOT a chat request (2026-11-10).
 *
 * A cloud-only acceptance run showed one `llamacpp/qwen3.5:4b` row in the AI
 * performance ledger. It was the foreground-model warmup: a real local
 * generation, recorded with `request_type: 'chat'` because `isJob` was false.
 * A harness reading the ledger could therefore conclude that a cloud turn had
 * silently fallen back to local, when no local chat had run at all.
 *
 * The warmup now records `request_type: 'warmup'`, and the ingest worker's
 * throughput rows keep `provider: 'local'` with `model_name: 'ingest_worker'`
 * — deterministic document processing, never a local assistant answer.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { requestTypeOf } from '../lib/models';

const HERE = dirname(fileURLToPath(import.meta.url));

describe('local attribution', () => {
  it('records a warmup as request_type "warmup", not "chat"', () => {
    expect(requestTypeOf({ isJob: true, requestType: 'warmup' })).toBe('warmup');
  });

  it('keeps an ordinary local completion as request_type "chat"', () => {
    expect(requestTypeOf({ isJob: false })).toBe('chat');
  });

  it('keeps a background job as request_type "background"', () => {
    expect(requestTypeOf({ isJob: true })).toBe('background');
  });

  it('the warmup call site passes the warmup kind', () => {
    const source = readFileSync(join(HERE, '..', 'lib', 'ollamaService.ts'), 'utf8');
    expect(source).toMatch(/requestType:\s*'warmup'/);
    expect(source).toMatch(/warmup/i);
  });
});
