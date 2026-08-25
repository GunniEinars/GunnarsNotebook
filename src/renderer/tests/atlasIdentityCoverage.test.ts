/**
 * Source-level guard against persona fragmentation.
 *
 * The app had ~30 independent `You are ...` system prompts and only five of them
 * said Atlas, so the morning brief, the dashboard insights, the playbooks and the
 * risk narrative each spoke as a different anonymous analyst with a different
 * quality bar. Anything that produces user-visible output must now go through
 * `buildAtlasAgentPrompt`; only pure extraction stages may declare their own.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');

/**
 * Extraction-only stages: they turn text into JSON or a summary and their output
 * is never shown to the user as Atlas speaking. A narrow, literal persona is
 * correct here — adding 1 KB of construction-PM identity would only cost tokens.
 */
const EXTRACTION_ONLY = new Set([
  'components/changeorder/ChangeNotificationDialog.tsx',
  'components/email/EmailImportDialog.tsx',
  'components/meetings/MeetingMinutesDialog.tsx',
  'components/project/FinanceTracker.tsx',
  'lib/catchup/CloudCatchUpHandler.ts',
  'lib/catchup/LocalCatchUpHandler.ts',
  'lib/contextCompressor.ts',
  'lib/localDocAnalyzer.ts',
  'lib/toolExecutor.ts', // the date parser at the top of the file
  'pages/CatchUp.tsx',
]);

function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'tests' || entry === 'directives' || entry === 'bindings') continue;
      sourceFiles(full, acc);
    } else if (/\.tsx?$/.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

describe('Atlas identity coverage', () => {
  it('declares no anonymous persona outside the extraction stages', () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(RENDERER)) {
      const rel = relative(RENDERER, file).replace(/[\\/]+/g, '/');
      if (EXTRACTION_ONLY.has(rel)) continue;

      const src = readFileSync(file, 'utf8');
      // "You are a/an <role>" is how a persona gets declared. Mode statements
      // ("You are running unattended", "You are writing the brief") are fine.
      // Icelandic declares a persona as "Þú ert <role>". The first sweep of this
      // codebase matched English only and left eight Icelandic personas standing.
      const personaPattern = /(You are an? |Þú ert )[^\n`'"]{0,80}/g;
      for (const match of src.matchAll(personaPattern)) {
        const sentence = match[0];
        if (sentence.includes('Atlas')) continue;
        const before = src.slice(Math.max(0, match.index! - 60), match.index!);
        if (before.includes('buildAtlasAgentPrompt(')) continue;
        offenders.push(`${rel}: ${sentence.trim()}`);
      }
    }

    expect(
      offenders,
      `these declare their own persona instead of using buildAtlasAgentPrompt:\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  it('routes the autonomous loop through the shared identity, not its own wording', () => {
    const src = readFileSync(join(RENDERER, 'lib/autonomousAgent/planningLayer.ts'), 'utf8');
    expect(src).toContain('buildAtlasLoopPrompt()');
    // The loop used to open by re-describing Atlas in its own words, twice.
    expect(src).not.toContain('You are Atlas,');
  });

  it('keeps the assistant named Atlas in the chat surfaces', () => {
    for (const rel of ['components/ai/ChatInterface.tsx', 'components/layout/Layout.tsx']) {
      const src = readFileSync(join(RENDERER, rel), 'utf8');
      expect(src, `${rel} still labels the assistant generically`).not.toMatch(
        /agentName: 'AI Assistant'/
      );
    }
  });
});

describe('cross-language identity', () => {
  it('compiles the same identity file into the Rust API the Telegram bot calls', () => {
    const src = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'api_server.rs'),
      'utf8'
    );
    // The notebook endpoint answers Gunnar on Telegram. It used to declare its
    // own identity; it must now include the one directive file.
    expect(src).toContain('include_str!("../../src/renderer/directives/atlas_identity.md")');
    expect(src).not.toContain("You are Gunnar's notebook assistant");
  });

  it('leaves AOG alone — it is deliberately a different assistant', () => {
    const src = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'api_server.rs'),
      'utf8'
    );
    expect(src).toContain('You are **AOG**');
  });
});
