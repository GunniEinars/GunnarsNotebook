/**
 * Project participants — the clients, consultants and suppliers a project's OWN
 * records name.
 *
 * Real correspondence does not always type the project's code. "G&D salur —
 * öryggismál" is about G9 because Krones is the equipment vendor on G9, and
 * "Prework - Niðurrif" is G9 demolition work because JTV is the contractor whose
 * other G9 mail is already in the ledger. Strict `G9` token matching excluded
 * both, and the messages sat unresolved while the owner asked for the project to
 * be updated.
 *
 * This module supplies `ProjectRef.participantTokens` from canonical evidence
 * only:
 *
 *   • the project's own contact rows (company names and email domains), and
 *   • senders already observed in the project's OWN communications.
 *
 * It is deliberately not a global vendor list. The matcher identifies a project
 * by a participant token only when that token is distinctive and only when ONE
 * project in the candidate set claims it; two projects with a Krones contact
 * produce two candidates and a question. That is the same isolation rule the
 * rest of the association engine follows.
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { appWarn } from '../../store/useLogStore';
import { collectParticipantTokens, type ProjectRef } from '../projectTextMatch';

function parseProjectIds(raw: unknown): string[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Build `projectId → participant tokens` from canonical contacts plus the
 * project's observed correspondence. Reads are bounded and failure-tolerant: a
 * missing read yields fewer tokens, never a wrong association.
 */
export async function loadProjectParticipantTokens(
  projects: ProjectRef[]
): Promise<Map<string, string[]>> {
  const companies = new Map<string, string[]>();
  const emails = new Map<string, string[]>();
  const addCompany = (projectId: string, value: string) => {
    if (!projectId || !value.trim()) return;
    const list = companies.get(projectId) ?? [];
    list.push(value);
    companies.set(projectId, list);
  };
  const addEmail = (projectId: string, value: string) => {
    if (!projectId || !value.trim()) return;
    const list = emails.get(projectId) ?? [];
    list.push(value);
    emails.set(projectId, list);
  };

  try {
    const contacts = (await tauriAdapter.invoke<any[]>('contact:list', {}).catch(() => [])) || [];
    for (const contact of contacts) {
      for (const projectId of parseProjectIds(contact?.projects)) {
        // COMPANY and address only. A person's NAME is not a participant
        // identifier: "Gunnar" from a Menningarhús contact made every G9 email
        // that mentioned him ambiguous in the live 3.79.51 run.
        addCompany(projectId, String(contact?.company ?? ''));
        addEmail(projectId, String(contact?.email ?? ''));
      }
    }
  } catch {
    /* contacts are a bonus signal, not a requirement */
  }

  for (const project of projects) {
    try {
      const intel =
        (await tauriAdapter
          .invoke<any[]>('emailIntel:list', { projectId: project.id })
          .catch(() => [])) || [];
      for (const row of intel) {
        addCompany(project.id, String(row?.senderCompany ?? ''));
        addEmail(project.id, String(row?.senderEmail ?? ''));
      }
    } catch {
      /* correspondence history is a bonus signal, not a requirement */
    }
    try {
      const rows = (await ipc.communication.list(project.id, undefined, undefined, undefined, 200)) ?? [];
      for (const row of rows) {
        addEmail(project.id, String(row.senderEmail ?? ''));
        addCompany(project.id, String((row as any).senderCompany ?? ''));
      }
    } catch (e) {
      appWarn('[Communications]', 'Could not read a project’s correspondence for participant tokens', {
        projectId: project.id,
        error: String(e),
      });
    }
  }

  const out = new Map<string, string[]>();
  for (const project of projects) {
    out.set(
      project.id,
      collectParticipantTokens({
        companies: companies.get(project.id) ?? [],
        emails: emails.get(project.id) ?? [],
      })
    );
  }
  return out;
}

/** Enrich project refs in place (returns new objects) with participant tokens. */
export function withParticipantTokens(
  projects: ProjectRef[],
  tokens: Map<string, string[]>
): ProjectRef[] {
  return projects.map((project) => ({
    ...project,
    participantTokens: tokens.get(project.id) ?? [],
  }));
}
