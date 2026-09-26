/**
 * PHASE 3B HOLDOUT — authored in the same sitting as the development corpora,
 * before the implementation, and deliberately NOT used to choose a rule.
 *
 * Its only job is to detect rule overfitting: the cases are NEW members of the
 * declared families (different sentences, different inflections, different
 * compounds) and new adversarial probes, chosen from the same linguistic
 * principles as `icelandicSemanticsCorpus.ts` — never from what the
 * implementation returned. If a rule was fitted to the development set, this
 * file fails.
 *
 * Thresholds (acceptance contract §4.1, §5.3): epistemic tentative recall
 * ≥ 90 % with zero false-tentative; matcher positives ≥ 90 % with zero
 * violated negatives.
 */

import type { EpistemicCase, MatcherCase } from './icelandicSemanticsCorpus';

export const EPISTEMIC_HOLDOUT: EpistemicCase[] = [
  // Tentative — new sentences inside the declared bounded forms.
  { id: 'h-t1', category: 'tentative', text: 'Vonast er til að verkið klárist í tíma.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t2', category: 'tentative', text: 'Verkið gæti tafist um viku.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t3', category: 'tentative', text: 'Framkvæmdin kemur til greina seinna.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t4', category: 'tentative', text: 'Þeir reyna að koma í dag.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t5', category: 'tentative', text: 'Framkvæmdin gæti hafist á mánudag.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t6', category: 'tentative', text: 'Þetta er líklega rangt.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t7', category: 'conditional', text: 'Framkvæmdir hefjast ef samþykki liggur fyrir.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t8', category: 'conditional', text: 'Óljóst er hvenær búnaðurinn kemur.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t9', category: 'conditional', text: 'Ekki hefur verið staðfest hvenær vélin kemur.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t10', category: 'conditional', text: 'Ekki liggur fyrir hvað verkið kostar.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t11', category: 'conditional', text: 'Verkið fer eftir veðri.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },
  { id: 'h-t12', category: 'tentative', text: 'Tíminn kemur til greina ef samþykki fæst.', expectedHedge: true, expectedEpistemic: 'tentative', binding: 'core' },

  // Firm — must never be tagged tentative.
  { id: 'h-f1', category: 'confirmed', text: 'Fundurinn var haldinn þann 12. ágúst.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
  { id: 'h-f2', category: 'observed', text: 'Búið er að steypa plötuna.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
  { id: 'h-f3', category: 'negation', text: 'Kjallarinn kemur ekki til greina sem geymsla.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
  { id: 'h-f4', category: 'negation', text: 'Við reynum ekki að færa þetta í þessari viku.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
  { id: 'h-f5', category: 'observed', text: 'Dyrnar að kjallaranum eru læstar.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
  { id: 'h-f6', category: 'observed', text: 'Niðurrifið hófst í morgun.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
  { id: 'h-f7', category: 'negation', text: 'Ekki þarf að færa lagnirnar.', expectedHedge: false, expectedEpistemic: 'observed', binding: 'core' },
];

export const MATCHER_HOLDOUT: MatcherCase[] = [
  // Positives — new members of the ADOPTED families (GÓLF / VEGG / LÖGN).
  { id: 'h-fl1', family: 'floor', a: 'gólfþol', b: 'gólfplötu', expected: 'match', binding: 'core' },
  { id: 'h-fl2', family: 'floor', a: 'gólfi', b: 'gólfefni', expected: 'match', binding: 'core' },
  { id: 'h-fl3', family: 'floor', a: 'framleiðslugólfið', b: 'gólfefni', expected: 'match', binding: 'core' },
  { id: 'h-fl4', family: 'floor', a: 'gólfmottur', b: 'gólf', expected: 'match', binding: 'core' },
  { id: 'h-fl5', family: 'floor', a: 'húsgólf', b: 'gólf', expected: 'match', binding: 'core' },
  { id: 'h-wa1', family: 'wall', a: 'veggfóður', b: 'vegginn', expected: 'match', binding: 'core' },
  { id: 'h-pi1', family: 'pipe', a: 'lögnin', b: 'vatnslögn', expected: 'match', binding: 'core' },
  { id: 'h-pi2', family: 'pipe', a: 'rafmagnslögn', b: 'lögn', expected: 'match', binding: 'core' },

  // Negatives — adversarial probes of the adopted rule's boundaries.
  {
    id: 'h-neg1',
    family: 'wall',
    a: 'stálveggur',
    b: 'milliveggur',
    expected: 'no-match',
    binding: 'core',
    note: 'two compounds sharing the root only at a join',
  },
  {
    id: 'h-neg2',
    family: 'stress',
    a: 'sveggja',
    b: 'veggur',
    expected: 'no-match',
    binding: 'core',
    note: 'a one-character lead-in cannot carry a compound root',
  },
  {
    id: 'h-neg3',
    family: 'foundation',
    a: 'undirstöður',
    b: 'stöðugleiki',
    expected: 'corroboration-only',
    binding: 'core',
    note: 'the generic window may corroborate a common head, never admit',
  },
  { id: 'h-neg4', family: 'stress', a: 'gleraugu', b: 'gler', expected: 'no-match', binding: 'core', note: 'GLER is not adopted' },
  { id: 'h-neg5', family: 'stress', a: 'lögn', b: 'lögun', expected: 'no-match', binding: 'core', note: 'shape is not conduit' },
  { id: 'h-neg6', family: 'stress', a: 'þakrenna', b: 'þak', expected: 'no-match', binding: 'core', note: 'a 3-character root stays outside' },
  {
    id: 'h-neg7',
    family: 'codes',
    a: 'RFI-004',
    b: 'RFI-040 er opin.',
    expected: 'no-match',
    binding: 'extended',
    note: 'known pre-existing limitation of the entity ranker\u2019s squashed-substring rule; recorded, not changed here',
  },
];
