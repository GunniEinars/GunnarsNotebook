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
import { readFileSync, readdirSync } from 'node:fs';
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
  'lib/toolExecutor.ts', // the date parser at the top of the file
  'pages/CatchUp.tsx',
  'lib/skills/rfiImpactReview.ts', // bounded-inference Skill — structured JSON only, never shown to the user verbatim (ATLAS_EVOLUTION_PLAN.md Delivery 3)
  // v3.79.34 — a JARVIS analysis worker returns structured findings with source
  // ids and verbatim quotes. The parent, not the worker, writes the user-visible
  // answer; adding the full construction-PM identity would only cost worker
  // tokens and cannot change what the supervisor accepts. The SYNTHESIS prompt
  // is deliberately NOT here: its answer is shown, so it must not declare a
  // separate persona.
  'lib/jarvis/worker.ts',
  // B3 P-10 — a narrowly bounded JSON extractor. It returns candidate task
  // evidence; the application validates it and P-11 shows it. Nothing here is
  // Atlas speaking to the user.
  'lib/meetingMinutesTaskExtraction.ts',
]);

/**
 * `withFileTypes` classifies each entry from the single directory read. The
 * previous version called `statSync` on EVERY entry — including transient files
 * it would then discard for having the wrong extension — so a file that vanished
 * between the readdir and the stat threw ENOENT and failed this test. On a
 * machine with an antivirus actively scanning the repo that is a live race, and
 * an intermittently red guard test is one people learn to ignore.
 */
function sourceFiles(dir: string, acc: string[] = []): string[] {
  // Tolerate a directory that vanishes or is briefly locked mid-scan: these guards
  // walk the tree while a build or an editor may be writing, and a transient EBUSY
  // must not read as "the codebase is broken".
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'directives' || entry.name === 'bindings') continue;
      sourceFiles(full, acc);
    } else if (/\.tsx?$/.test(entry.name)) {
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

      // A file can vanish between the directory read and this one — an editor
      // save, or the antivirus that quarantines files in this repo. Switching to
      // `withFileTypes` closed the same race on the stat call; this is the other
      // half. A guard test that goes red at random is one people stop believing.
      let src: string;
      try {
        src = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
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
});
