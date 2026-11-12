# ONE ATLAS — final source-truth and analysis-accuracy correction

**Date:** 2026-11-12
**Candidate:** `3.79.49-rc.1` (packaged, **not installed**, not pushed)
**Installed production:** `3.79.46-rc.1` — unchanged, not launched by this work
**Canonical first-turn answer:** [final-first-turn-answer-3.79.49-rc.1.md](final-first-turn-answer-3.79.49-rc.1.md)
**Machine report:** [corrected-3.79.49-rc.1-final.json](corrected-3.79.49-rc.1-final.json)

## Verdicts

- **REAL PROJECT ANALYSIS ACCURACY: ACCEPTED** — the actual first turn removed the four demonstrated
  overstatements while keeping the compact five-question Icelandic briefing and the read-only
  contract.
- **SOURCE FRESHNESS AND PROVENANCE: ACCEPTED** — the readable source inventory was inspected;
  the older wall/drawing naming is disclosed, no newer approved revision was found, and linked-only
  material is labelled as coverage rather than G9 evidence.
- **OWNER RELEASE READY FOR INSTALLATION REVIEW: READY** — the corrected candidate is packaged and
  the focused first-turn acceptance passed. Installation itself was not performed; installer
  execution and the B/F variation matrix remain unverified and are separate gates.

## Which claims were wrong, and why

The preserved `3.79.48-rc.1` answer was technically successful (valid ids, no writes) but still
contained material overstatements:

| # | Wrong claim in the preserved answer | Why it was wrong | Correction in 3.79.49 |
|---|---|---|---|
| A | “Niðurrif á veggjum og tækjabúnaði er hafið” (physical demolition has begun) | Two tasks were `in progress` with December due dates. A register status and a future due date do not establish that on-site work has started. No read source states a physical start. | A narrow physical-work scanner now recognises a positive past/perfect assertion only. A cited passage must itself state a physical start; otherwise the statement is withheld and the application states that execution is unverified. Task status and due date are explicitly excluded as start evidence. |
| B | “Þetta er verulegur skráningargalli” / “24 missing tasks” | The reconciliation is a matching hypothesis. An action may be represented without a stored link; no source demonstrates a missing task. | “Major register defect” claims are withheld. Absence wording in a “supported fact” is downgraded to an inference, and the app states “candidates for review, not proof”. |
| C | “24 mögulega óskráðar aðgerðir úr fundargerð 004” | The 79/24/48 totals are computed across **three register meetings** (29.09, 06.10, 13.10.2026), not meeting 004 alone. | The exact reconciliation scope travels in the packet, the rendered caveat and the validator. A total attributed to one meeting while more than one was considered is withheld. The answer now names all three meetings. |
| D | The 2022 floorplan naming was presented as if it were the current design basis | The readable wall/revision naming comes from the 2022-approved floorplans; the newer records do not carry a newer approved drawing. | An application-computed source-freshness assessment reads the project-specific drawing sources, extracts revision/wall/phase tokens, compares dates and renders a “missing or outdated sources” block. Older names are explicitly not current design truth. |
| E | An M-Hús document and generic guidance could be read as project evidence | A linked folder is not automatically this project’s evidence. | The coverage block labels linked-only material as coverage and says the document does not name the project; the model source key excludes the M-Hús id. Freshness is computed only from project-specific drawings. |

## Source-selection and revision-freshness findings

Read-only inspection of the real G9 linked Notebooks and stored document text (no production row
was modified):

- Linked folders: `Ölgerðin - Vettvangsmyndir`, `M-Hús Notebook`, `Reglur og upplýsingar`,
  `Ölgerðin — skjöl`, `Fundargerðir`.
- **No `V05`, no “six openings”/“sex op”, and no real `Y6` phase token exists in the readable
  sources.** `V05` and “six openings” are absent across the stored document text and chunks. `Y6`
  appeared only as a false positive inside base64 data.
- The only readable wall/revision naming is in `G9 floorplan - wall removal and openings.jpg`
  (approved **25.01.2022**): `VEGGUR V5`, `V01 - Niðurrif`, `V02 - Openings`, `V03 - Openings`,
  plus `Fasi 1/Fasi 2`. A second 2022 floorplan carries `V5` and “holes”.
- Newer 2026 records exist (meeting 007 on 03.11.2026; `G9-Teikningaskrá-BUR` on 09.11.2026;
  `G9-Rif á veggjum-Myndir-20261103`), but none carries a newer approved drawing revision or newer
  wall/phase naming. The answer therefore says the current design baseline cannot be fully verified.
- The retrieval was not missing a newer authoritative drawing: the corpus contains none. The
  correction is a **truthful disclosure**, not a fabricated “latest revision”.
- Source selection was corrected for feasibility: drawing/naming sources must be project-specific.
  Generic guidance (`Reglur og upplýsingar`) and M-Hús are not used for G9 freshness.
- The latest meeting document is selected by a **date in its name**, not by the row’s ingest time.
  Before the fix, an undated Securitas minutes row ingested on 09.11.2026 was reported as the
  “newest meeting” over meeting 007 (03.11.2026). The corrected answer names 007.

## Evidence-to-claim validation

- Every statement now carries an app-derived `basis`: `verified_source_fact`, `inference`,
  `open_question`, or `missing_or_outdated_source`. The basis is derived from the section the
  statement is rendered in; a model cannot label a statement in “ATRIÐI SEM ÞARF AÐ SKOÐA” as a
  verified source fact.
- A citation id is not treated as semantic proof. The validator checks the cited rendered passage
  for the narrow high-risk classes: a physical-work start, a “major register defect”, and a
  reconciliation total attributed to one meeting.
- A model summary that overstates is withheld and replaced by an application-authored summary from
  the same facts. This run’s model summary passed and was kept; in the prior run the application
  fallback was used, which is why the summary is labelled “(forritsins)” only when substituted.
- The app-authored `LÍKAMLEG FRAMKVÆMD` and `VANTANDI EÐA ÚRELAR HEIMILDIR` blocks render even when
  the model is unavailable or fails, so the truth does not depend on the model.

## Actual corrected first-turn Icelandic answer

The full verbatim answer is in
[final-first-turn-answer-3.79.49-rc.1.md](final-first-turn-answer-3.79.49-rc.1.md). It was produced
on the first turn, with no retry and no variation. Key lines:

> Samantekt: Verkefnið G9 - Ölgerðin er á hönnunar- og undirbúningsstigi: skráðar eru 79 aðgerðir úr
> 3 fundum í verkefnaskránni (29.09, 06.10 og 13.10.2026), en engin þeirra er tengd verkefnisfærslu
> og 24 eru mögulega ótáknadar. […] Líkamleg framkvæmd er ekki staðfest í lesnum heimildum.

> Af 79 skráðum aðgerðum úr fundunum þremur (29.09, 06.10 og 13.10.2026) er engin tengd
> verkefnisfærslu, 24 eru mögulega ótáknadar og 48 eru óvissar; þessar tölur ná yfir alla þrjá
> fundina, ekki einn þeirra.

> Núverandi hönnunargrunnur er ekki staðfestur: nýjasta lesna heimild er 09.11.2026
> (G9-Teikningaskrá-BUR) en nýjasta heimild með veggja-/opnanafngiftum er 25.01.2022 […] og nýrri
> samþykkt teikning fannst ekki; gömlu nöfnin […] mega því ekki vera tekin sem núgildandi
> hönnunarsannleika.

> LÍKAMLEG FRAMKVÆMD — mat forritsins
> - Verkþættir um niðurrif/framkvæmd eru skráðir sem í vinnslu, en engin lesin heimild staðfestir
>   að líkamleg framkvæmd á staðnum sé hafin. Staðan er því undirbúningur/áætlun, ekki staðfest
>   framkvæmd.

The answer retains: first-turn analysis, compact Icelandic presentation, the five-question
structure (status, priorities, missing information, contradictions/uncertainty, next steps), real
source navigation, strict read-only behaviour, no raw tool dump, and the existing file-tool/Work
Product capabilities (untouched).

## Source-support assessment

- The model's 12 statements carry 13 valid source references. Five raw citation ids the model
  produced were not in the selected evidence and were rejected; the answer reports that withheld
  count honestly (“5 heimild(um) sem voru ekki í völdum gögnum”).
- Key conclusions are supported:
  - meeting register gap → meeting 007 document + the register dates;
  - totals scope → the three register meeting ids;
  - V01/V02/V03/V5 naming → the two 2022 floorplans;
  - undated/older design baseline → the app-computed freshness block (dates, token list, source
    labels and ids);
  - physical execution → the app-authored unverified statement, not a task status.
- The broader claim “engin þeirra er tengd verkefnisfærslu” is a register fact from the deterministic
  reconciliation; the app immediately states that the numbers are a matching hypothesis, not proof
  that a task is missing.
- Semantic entailment is not claimed. The validator checks the high-risk classes above; the answer
  labels every statement by basis so a reader can tell a verified reading from an inference or an
  open question.

## Read-only verification

The final first-turn acceptance ran against a disposable VACUUM copy of the real database
(`outbound messaging neutralised; 9 volatile tables cleared`) and the built executable:

- **28/28 checks passed**, including every 2026-11-12 accuracy check (A, B, C, D, E, G).
- **0 writes**: project row unchanged; no business table row-count change; communications delta 0.
- **Live production database byte-identical** before and after:
  `69be8e8ddf232e2d3e752e8f139550b69d0388e0779769e95647edc966d0f8b6`.
- **Managed Notebook files unchanged**: `378` files / manifest
  `407393f24c9fb9e2c4f7000d4aed5144fbc31466dff7b18f3755008e5c169f34`.
- The configured provider was **DeepSeek Direct `deepseek-flash`** (`cloud: 2`, `warmup: 1`,
  `other: 0`); no other provider was contacted. The encrypted credential and salt were copied as
  ciphertext and never read, printed or hashed.

## Gates

- `npx tsc --noEmit` — **0 errors**.
- Full renderer unit suite — **9,825 passed / 25 skipped / 0 failed** (619 files; 17 skipped).
- Focused project-analysis suites — **31/31**, including 15 new accuracy cases.
- Changed-file ESLint — **0 errors** (the repository’s standing `no-explicit-any` warnings remain).
- Native focused acceptance — **28/28** on the final `3.79.49-rc.1` executable.
- Build: Windows GNU release, version consistency `3.79.49-rc.1` verified by
  `scripts/version-consistency.cjs`.
  - final executable: 29,123,799 bytes, SHA-256
    `5D6B70A7A7BA2B3EC9F33E2D4137B165AB345D7A4F9CD12BD83F428B9AA4D08F`
  - final NSIS installer: 44,457,756 bytes, SHA-256
    `A5359E029C3D7922874F125CADA2096F0288BED3A86432B3606FA0C32E3004E9`
    (unsigned; never executed)
  - the executable was re-hashed after the final basis-consistency build; the earlier
    `3.79.49` builds in this session are superseded.

## Git / release status

- Reviewed source changes: `6962766` — `fix(atlas): correct G9 analysis source truth and freshness`
  (tree `8a08a8b`).
- Candidate provenance record: `dfbaf95` — `docs(release): record 3.79.49-rc.1 candidate provenance`.
- The candidate was built from the same reviewed working tree before those two commits; only the
  provenance text changed after the build.
- No push, tag, installer execution, installation or production launch was performed.
- Installed production remains **3.79.46-rc.1**, schema unchanged, launch state unchanged.
- The packaged candidate is `3.79.49-rc.1`; installation is a separate owner decision.

## Production and backup preservation

- Production database: byte-identical (hash above); no row, settings or credential operation.
- Production WebView2 profile: not used by the acceptance (isolated profile).
- Managed Notebook files: unchanged (count and manifest hash above).
- Backup: not created or modified; the installed app was not launched.
- The isolated test root and its copy were disposable; no production path was used.

## Known limits

- The final focused acceptance ran the owner’s original first turn only. The full variation matrix
  (Test B) and the second-project generalisation (Test F) were not re-run on the final build; the
  earlier full run was interrupted by the physical-start scanner’s non-advancing regex, which is
  now fixed and guarded by a regression test. Those variations are **NOT VERIFIED** on this exact
  binary.
- The answer is from DeepSeek Direct `deepseek-flash`, the configured route. OpenRouter
  `deepseek/deepseek-v4.1-flash-1017` and Gemini Direct were not contacted in this closeout.
- The 2022 floorplan OCR text is the only readable wall naming found. The newer image PDF
  `G9-Rif á veggjum-Myndir-20261103` is cited as potentially relevant but its text was not readable;
  the answer says so rather than inventing its content.
- Semantic entailment is not claimed. High-risk classes are checked deterministically; other
  statements are labelled by basis and remain subject to human review.
- The 5 rejected citations are counted and disclosed; the app does not show the rejected ids.
