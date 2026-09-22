/**
 * Jev qualification — the bounded context every case is evaluated against.
 *
 * This mirrors EXACTLY what Ambient Atlas has at the moment it decides
 * something about a communication: the candidate projects (id, number, name),
 * who already corresponds on each, and the real register rows of the project
 * under consideration. It deliberately does NOT mirror the database — the
 * production pipeline never hands the model the whole workspace, and a benchmark
 * that did would qualify a model for a job it will never be given.
 *
 * Everything here is synthetic. Names, subjects and numbers are invented for the
 * benchmark; no real correspondence is committed.
 */

import type { ProjectRef } from '../../src/renderer/lib/projectTextMatch';
import type { EntityCandidate } from '../../src/renderer/lib/communications/entityCandidates';

export interface BenchProject extends ProjectRef {
  /** Senders already on this project's correspondence — the weak signal. */
  knownContacts: string[];
}

export const PROJECTS: BenchProject[] = [
  {
    id: 'p-menning',
    name: 'Menningarhús í Skagafirði',
    projectNr: '25150001',
    knownContacts: ['sigurdur@arkis.is', 'orn@burdarþol.is'],
  },
  {
    id: 'p-austurvoll',
    name: 'Menningarhús við Austurvöll',
    projectNr: '25159999',
    knownContacts: ['ingibjorg@arkis.is'],
  },
  {
    id: 'p-olgerd',
    name: 'Ölgerðin — þensluverk',
    projectNr: '24090012',
    knownContacts: ['kari@olgerdin.is'],
  },
  {
    id: 'p-g9',
    name: 'G9 — Krones 3D líkan',
    projectNr: '25110044',
    knownContacts: ['thorir@verkis.is'],
  },
  {
    id: 'p-hofn',
    name: 'Hafnarhús — endurnýjun',
    projectNr: '25080113',
    knownContacts: ['hafdis@hofnarhus.is'],
  },
];

/** Real register rows per project — the bounded entity candidates. */
export const ENTITY_CANDIDATES: Record<string, EntityCandidate[]> = {
  'p-menning': [
    { id: 'rfi-031-menning', entityType: 'rfi', label: 'RFI-031 — Loftræsing í varðveisluhúsi', status: 'under_review', detail: 'sent 04.09.2026, answer due 18.09.2026' },
    { id: 'rfi-004-menning', entityType: 'rfi', label: 'RFI-004 — Grunnefni og steypukröfur', status: 'answered', detail: 'answered 12.08.2026' },
    { id: 'task-102-menning', entityType: 'task', label: 'Steypuvinna kjallara', status: 'in-progress', date: Date.UTC(2026, 8, 25), detail: 'assignee: Örn Jóhannesson' },
    { id: 'task-118-menning', entityType: 'task', label: 'Uppsetning loftræsikerfis', status: 'todo', date: Date.UTC(2026, 9, 2), detail: 'assignee: Heimir Hauksson' },
    { id: 'del-102-menning', entityType: 'deliverable', label: 'AF-102 — Burðarþolsútreikningur', status: 'in_progress', date: Date.UTC(2026, 8, 30), detail: 'Áfangaskil 2' },
    { id: 'risk-07-menning', entityType: 'risk', label: 'Vextir vegna frammáttu á samningi', status: 'mitigating', detail: 'score 25' },
  ],
  'p-austurvoll': [
    { id: 'rfi-031-austurvoll', entityType: 'rfi', label: 'RFI-031 — Burðarþol svala', status: 'submitted', detail: 'sent 08.09.2026, answer due 22.09.2026' },
    { id: 'task-201-austurvoll', entityType: 'task', label: 'Málun útveggja', status: 'todo', date: Date.UTC(2026, 9, 10), detail: 'assignee: Anna Aradóttir' },
  ],
  'p-olgerd': [
    { id: 'rfi-008-olgerd', entityType: 'rfi', label: 'RFI-008 — Þensluskýring fyrir gólf', status: 'submitted', detail: 'sent 16.09.2026, answer due 30.09.2026' },
    { id: 'task-311-olgerd', entityType: 'task', label: 'Þensluútreikningur', status: 'in-progress', date: Date.UTC(2026, 8, 24), detail: 'assignee: Kári Karlsson' },
  ],
  'p-g9': [
    { id: 'task-401-g9', entityType: 'task', label: '3D líkan frá Krones — samþykkt', status: 'in-progress', date: Date.UTC(2026, 8, 23), detail: 'assignee: Þórir Rafn' },
    { id: 'rfi-012-g9', entityType: 'rfi', label: 'RFI-012 — Móttaka búnaðar', status: 'under_review', detail: 'sent 02.09.2026' },
  ],
  'p-hofn': [
    { id: 'del-201-hofn', entityType: 'deliverable', label: 'AF-201 — Verkáætlun endurnýjunar', status: 'in_progress', date: Date.UTC(2026, 9, 6), detail: 'Áfangaskil 1' },
    { id: 'risk-12-hofn', entityType: 'risk', label: 'Seinkun á heimildum frá Hafnarsamlagi', status: 'open', detail: 'score 16' },
  ],
};

export function entityCandidatesFor(projectId: string): EntityCandidate[] {
  return ENTITY_CANDIDATES[projectId] ?? [];
}

export function knownContactsMap(): Map<string, string[]> {
  return new Map(PROJECTS.map((p) => [p.id, p.knownContacts]));
}

/** The `ProjectRef[]` shape the production association engine takes. */
export function projectRefs(): ProjectRef[] {
  return PROJECTS.map(({ id, name, projectNr }) => ({ id, name, projectNr }));
}
