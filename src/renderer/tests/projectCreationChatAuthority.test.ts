/**
 * "Atlas, create a new project called X …" is the first step of every new-project
 * workflow, and the owner's priority is a working NEW-project path.
 *
 * The write-authority resolver issues grants from the user's OWN words. It had
 * no `project` CREATE grant at all (`REGISTER_GRANTS.project` was UPDATE-only),
 * and `create_project` was not in `CHAT_SINGLE_RECORD_TOOLS`, so a model-called
 * `create_project` could never be authorised even when the user asked for
 * exactly that. The deterministic fast path only matches a bare sentence
 * ("create a project called X"), so any realistic multi-part request fell
 * through to the model and was refused with NO_MATCHING_GRANT.
 *
 * The fix must preserve the existing negative rule: a DOCUMENT request that
 * merely mentions the project ("Búðu til vikuskýrslu fyrir verkefnið") must
 * still not authorise `create_project`.
 */
import { describe, it, expect } from 'vitest';
import {
  resolveChatMutationAuthority,
  resolveDocumentTurnAuthority,
} from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import {
  authorizeMutation,
  createChatMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';

function authorityFor(message: string) {
  return createChatMutationAuthority({
    grants: resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
    }),
  });
}

function allowed(message: string, tool: string, args: Record<string, unknown>) {
  return authorizeMutation(
    { name: tool, args },
    { mutationAuthority: authorityFor(message) }
  ).allowed;
}

describe('project creation chat authority', () => {
  it('authorises create_project for an explicit project creation request', () => {
    const message =
      'Atlas, create a new engineering project called North Harbor Development. ' +
      'Set up the project structure and review the supplied documents.';
    expect(
      allowed(message, 'create_project', { name: 'North Harbor Development' })
    ).toBe(true);
  });

  it('authorises an Icelandic explicit project creation request', () => {
    const message =
      'Búðu til nýtt verkefni sem heitir Norðurhöfn og settu upp verkefnastrúktúrinn.';
    expect(allowed(message, 'create_project', { name: 'Norðurhöfn' })).toBe(true);
  });

  it('does NOT authorise create_project for a document request that mentions the project', () => {
    const message = 'Búðu til vikuskýrslu fyrir verkefnið.';
    expect(allowed(message, 'create_project', { name: 'X' })).toBe(false);
  });

  it('does NOT authorise create_project when the project is only a destination', () => {
    const message = 'Create a status report for the project.';
    expect(allowed(message, 'create_project', { name: 'X' })).toBe(false);
  });

  it('authorises ONE create_document on a document-creating turn', () => {
    const message = 'Búðu til vikuskýrslu fyrir verkefnið.';
    const authority = createChatMutationAuthority({
      grants: resolveDocumentTurnAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        documentOps: ['create'],
        canonicalAsks: ['project'],
      }),
    });
    const first = authorizeMutation(
      {
        name: 'create_document',
        args: { title: 'Vikuskýrsla', content: 'Staða verkefnis', format: 'md' },
      },
      { mutationAuthority: authority }
    );
    expect(first.allowed).toBe(true);
    // The artifact create grant is shared: a second document-producing write in
    // the same turn is refused rather than silently creating two files.
    const second = authorizeMutation(
      {
        name: 'create_artifact',
        args: { title: 'Önnur skýrsla', blocks: [{ type: 'paragraph', text: 'x' }] },
      },
      { mutationAuthority: authority }
    );
    expect(second.allowed).toBe(false);
    expect(second.rule).toBe('REPLAY');
  });

  it('authorises create_risk when a mitigation sentence contains an update word', () => {
    // The clause's own FIRST verb is `Register`; `complete` only appears inside
    // the mitigation text. The whole-message classifier says `unknown`, which is
    // right for tool narrowing and wrong for this clause's authority.
    const message =
      'Register the risk "Ground conditions at the north quay delay piling" for ' +
      'North Harbor Development, likelihood 4, impact 4, owner Jon Jonsson, ' +
      'mitigation: complete the ground investigation before tender and carry a piling allowance.';
    expect(
      allowed(message, 'create_risk', {
        projectId: 'p',
        title: 'Ground conditions at the north quay delay piling',
      })
    ).toBe(true);
  });

  it('authorises create_note for a recorded decision', () => {
    const message =
      'Record the decision that North Harbor Development adopts a steel frame for the office block.';
    expect(
      allowed(message, 'create_note', {
        projectId: 'p',
        title: 'Decision - Steel frame adopted',
      })
    ).toBe(true);
  });

  it('binds a watch on a zero-padded reference the user typed', () => {
    const message = 'Tell me when RFI-001 changes.';
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: 'p' },
      entityResolution: [
        {
          reference: 'RFI-1',
          register: 'rfi',
          id: 'rfi-id',
          label: 'North quay ground investigation scope',
          projectId: 'p',
        },
      ],
    });
    const watch = grants.find((g) => g.family === 'watch_for_event');
    expect(watch?.exactTargetId).toBe('rfi-id');
    expect(watch?.allowedValues?.get('eventType')?.length).toBeGreaterThan(0);
  });

  it('does NOT authorise a second create_project from one request', () => {
    const auth = authorityFor(
      'Create a new project called North Harbor Development.'
    );
    const first = authorizeMutation(
      { name: 'create_project', args: { name: 'North Harbor Development' } },
      { mutationAuthority: auth }
    );
    expect(first.allowed).toBe(true);
    const second = authorizeMutation(
      { name: 'create_project', args: { name: 'North Harbor Development' } },
      { mutationAuthority: auth }
    );
    expect(second.allowed).toBe(false);
    expect(second.rule).toBe('REPLAY');
  });
});
