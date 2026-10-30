import { describe, expect, it } from 'vitest';
import {
  GLOBAL_ATLAS_SURFACE,
  notebookConversationId,
  notebookSurface,
  surfaceContextKey,
  surfaceIdentity,
} from '../lib/atlasSurfaceContext';
import { MAIN_CHAT_CONVERSATION_ID } from '../lib/conversationIdentity';

describe('Phase A — Atlas surface-context adapter', () => {
  it('keeps the global conversation on the one canonical id', () => {
    expect(GLOBAL_ATLAS_SURFACE.kind).toBe('global');
    expect(GLOBAL_ATLAS_SURFACE.conversationId).toBe(MAIN_CHAT_CONVERSATION_ID);
    expect(surfaceIdentity(GLOBAL_ATLAS_SURFACE)).toBe(MAIN_CHAT_CONVERSATION_ID);
  });

  it('gives a Notebook surface its existing nb_<knowledgeBaseId> identity', () => {
    const surface = notebookSurface({ knowledgeBaseId: 'kb-1' });
    expect(surface.kind).toBe('notebook');
    expect(surface.conversationId).toBe('nb_kb-1');
    expect(surfaceConversationIdFor('kb-1')).toBe('nb_kb-1');
  });

  it('scopes a Notebook conversation by project with the shared storage rule', () => {
    const surface = notebookSurface({ knowledgeBaseId: 'kb-1', projectId: 'project-a' });
    expect(surfaceIdentity(surface)).toBe('nb_kb-1::project-a');
  });

  it('never lets a global and a Notebook surface share a context key', () => {
    const globalKey = surfaceContextKey(notebookSurface({ knowledgeBaseId: 'kb-1' }));
    const notebookKey = surfaceContextKey(GLOBAL_ATLAS_SURFACE);
    expect(globalKey).not.toBe(notebookKey);

    // Two Notebook projects are two different identities.
    const alpha = surfaceContextKey(
      notebookSurface({ knowledgeBaseId: 'kb-1', projectId: 'project-a' })
    );
    const bravo = surfaceContextKey(
      notebookSurface({ knowledgeBaseId: 'kb-1', projectId: 'project-b' })
    );
    expect(alpha).not.toBe(bravo);
  });

  it('keeps two knowledge bases on two different conversations', () => {
    expect(notebookConversationId('kb-1')).not.toBe(notebookConversationId('kb-2'));
  });
});

function surfaceConversationIdFor(kbId: string): string {
  return notebookConversationId(kbId);
}
