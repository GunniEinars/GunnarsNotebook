/**
 * Assistant memory — the layer ABOVE the canonical world, never beside it.
 *
 * WHAT THIS PACKAGE IS
 *
 * Atlas 3.67.0 makes the assistant behave like a person who works on Gunnar's
 * projects: it knows who people are and which projects they belong to, it
 * remembers what shorthand means, it can search its own record and then the
 * mailbox, it keeps a small working focus for the conversation, and it remembers
 * unresolved obligations — always with the canonical evidence attached.
 *
 * WHAT IT DELIBERATELY IS NOT
 *
 * It is not a second source of truth. There is no generic "memory" table and no
 * vector store: projects, contacts, teams, registers, communications, proposals
 * and Activity remain truth, and this layer only:
 *
 *   • LINKS canonical things (contact → project, thread → entity) using
 *     `entity_links` and direct canonical joins;
 *   • REMEMBERS derived facts that had no home — project aliases and open loops
 *     (`assistant_alias` / `assistant_open_loops`, schema v39) — each with its
 *     provenance and its source evidence;
 *   • RETRIEVES episodes (what happened) by querying the canonical tables at
 *     read time rather than copying their contents into a new store;
 *   • keeps a small, conversation-scoped WORKING MEMORY in `app_state`;
 *   • and gives the deterministic RETRIEVAL layer its inputs so the model
 *     reasons over a shortlist instead of searching a database mentally.
 *
 * Memory types are responsibilities, not tables. The two tables that were
 * genuinely new are the two concepts nothing else expressed.
 *
 * THE WRITE POLICY (enforced in code, not in prompt text)
 *
 *   automatic   observed sender identities; thread/entity links after
 *               validation; open loops backed by validated evidence; briefing
 *               watermark; conversation focus.
 *   confirmation  project aliases inferred from ambiguous shorthand and person
 *               identity merges — a user correction is required.
 *   never       model guesses, invented deadlines, speculative project
 *               assignment, guessed email addresses, model-generated ids.
 *
 * Canonical always wins: deleting a project deletes its aliases and loops (FK),
 * and an alias may only be moved between projects by a person.
 */

export * from './identity';
export * from './projectAliases';
export * from './openLoops';
export * from './workingMemory';
export * from './progressiveSearch';
export * from './contextEngine';
