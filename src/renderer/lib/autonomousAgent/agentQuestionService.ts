/**
 * agentQuestionService — manages Atlas user questions.
 * Questions are stored in SQLite, answered via Telegram YES/NO or in-app UI.
 * The agent checks for answered questions at the start of each cycle and executes if "yes".
 */

import { tauriAdapter } from '../tauriAdapter';

export interface AgentQuestion {
  id: string;
  projectId: string;
  projectName: string;
  question: string;
  context: string;
  proposedTool: string;
  proposedArgs: string; // JSON string
  askedAt: number;
  answer?: string;
}

export async function saveQuestion(q: Omit<AgentQuestion, 'askedAt'>): Promise<void> {
  await tauriAdapter.invoke('agent:questionSave', {
    id: q.id,
    projectId: q.projectId,
    projectName: q.projectName,
    question: q.question,
    context: q.context,
    proposedTool: q.proposedTool,
    proposedArgs: q.proposedArgs,
  });
}

export async function getPendingQuestions(): Promise<AgentQuestion[]> {
  return await tauriAdapter.invoke<AgentQuestion[]>('agent:questionListPending', {}) || [];
}

export async function answerQuestion(id: string, answer: 'yes' | 'no'): Promise<void> {
  await tauriAdapter.invoke('agent:questionAnswer', { id, answer });
}

export async function getAnsweredQuestions(): Promise<AgentQuestion[]> {
  return await tauriAdapter.invoke<AgentQuestion[]>('agent:questionListAnswered', {}) || [];
}

export async function markQuestionExecuted(id: string): Promise<void> {
  await tauriAdapter.invoke('agent:questionMarkExecuted', { id });
}
