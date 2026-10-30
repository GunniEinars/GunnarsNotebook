/**
 * P-3 / P-2 — the direct meeting→task routes are retired.
 *
 * The accepted B3 prerequisite contract (docs/architecture-decisions/b3-v1,
 * prerequisite matrix §P-3) requires that NO meeting surface creates a task
 * directly, because B3's review will be the one meeting→task path. Three
 * handlers used to bypass every guard the app has built for writes:
 *
 *   MeetingIntelligence.tsx   createTaskFromActionItem  ('task:create')
 *   MeetingMinutesDialog.tsx  createTaskFromAtlas       ('task:create', sent `assignedTo`)
 *   MeetingMinutesDialog.tsx  createItemTask            ('task:create')
 *
 * P-2 is subsumed: Rust `task_create` reads `assignee`, and the dialog sent
 * `assignedTo`, so an owner never reached the row. With the path retired, P-2
 * becomes the source guard below: no `task:create` payload carries `assignedTo`.
 *
 * These tests prove the OUTCOME, not the edit:
 *   1. neither meeting component calls the task-create channel;
 *   2. the three retired handlers exist nowhere in the renderer;
 *   3. no task-create IPC payload anywhere sends `assignedTo` (AST-parsed, so
 *      unrelated `assignedTo` fields on RFIs/observations do not trip it);
 *   4. no replacement direct meeting→task route was added;
 *   5. actions, owners and due dates still display;
 *   6. meeting editing and save/update still work;
 *   7. canonical task creation elsewhere is untouched (separate file).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// ── seams ─────────────────────────────────────────────────────────────────────
const invokeMock = vi.fn(async (_channel: string, _args?: unknown): Promise<unknown> => null);
const meetingsList = vi.fn(async () => [] as any[]);
const meetingsCreate = vi.fn(async () => ({ id: 'mm-new' }));
const meetingsUpdate = vi.fn(async () => ({ id: 'mm-1' }));
const meetingsDelete = vi.fn(async () => 1);

vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudService: () => ({ isConfigured: () => false }),
  getCloudServiceWithFallback: () => ({ isConfigured: () => false }),
  isAnyCloudConfigured: () => false,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
}));
vi.mock('../lib/aiRouting', () => ({
  cloudEnabled: () => false,
  cloudAvailable: () => false,
  providerUsesCloud: () => false,
}));
vi.mock('../lib/models', () => ({
  MODELS: { foreground: 'fake', vision: 'fake', ocr: 'fake', embedding: 'fake' },
}));
vi.mock('../lib/ollamaService', () => ({
  ollamaService: { executeChatRequest: async () => ({ content: '' }) },
}));
vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (...a: any[]) => (invokeMock as any)(...a),
    listen: async () => () => {},
  },
}));
vi.mock('../lib/toolExecutor', () => ({ emitDataChanged: vi.fn() }));
vi.mock('../lib/ipc', () => ({
  ipc: {
    meetingMinutes: {
      list: (...a: any[]) => (meetingsList as any)(...a),
      create: (...a: any[]) => (meetingsCreate as any)(...a),
      update: (...a: any[]) => (meetingsUpdate as any)(...a),
      delete: (...a: any[]) => (meetingsDelete as any)(...a),
    },
  },
}));
vi.mock('../lib/exportUtils', () => ({
  printHtmlReport: () => true,
  esc: (s: string) => s,
}));
// P-11 mounts the review surface behind the saved-meeting action. This guard
// renders MeetingIntelligence but never opens that dialog; the service seams are
// stubbed so evaluation stays inert and the P-3 assertions remain the subject.
vi.mock('../lib/meetingMinutesTaskExtraction', () => ({
  extractMeetingTasks: vi.fn(),
  meetingExtractionConversationId: (id: string) => `meeting-extraction:${id}`,
}));
vi.mock('../lib/actionProposals', () => ({
  approveAndApplyProposal: vi.fn(),
  denyProposal: vi.fn(),
  recoverMeetingProposals: vi.fn(),
}));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { MeetingIntelligence } from '../components/project/MeetingIntelligence';
import { MeetingMinutesDialog } from '../components/meetings/MeetingMinutesDialog';
import {
  newEmptyMeeting,
  type MeetingMinutesData,
} from '../components/meetings/meetingMinutesTypes';

// ── source locations ──────────────────────────────────────────────────────────
const RENDERER = join(__dirname, '..');
const MEETING_INTELLIGENCE = join(RENDERER, 'components/project/MeetingIntelligence.tsx');
const MEETING_MINUTES_DIALOG = join(RENDERER, 'components/meetings/MeetingMinutesDialog.tsx');
const MEETINGS_DIR = join(RENDERER, 'components/meetings');

/** Every production `.ts`/`.tsx` under the renderer (tests excluded). */
function productionSources(): string[] {
  const files: string[] = [];
  (function walk(dir: string) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (!/node_modules|[\\/]tests$/.test(p)) walk(p);
      } else if (/\.tsx?$/.test(p)) {
        files.push(p);
      }
    }
  })(RENDERER);
  return files;
}

const TASK_CREATE_CHANNELS = new Set(['task:create', 'task_create']);
const FORBIDDEN_TASK_FIELD = 'assignedTo';
const MAX_INSPECTION_DEPTH = 12;

type UnresolvedKind =
  | 'destructured-runtime-object'
  | 'ambiguous-binding'
  | 'binding-after-use'
  | 'unbound-identifier'
  | 'computed-key'
  | 'opaque-write'
  | 'no-payload'
  | 'cyclic-reference'
  | 'inspection-bound'
  | 'expression-shape'
  | 'unsupported-member';

/**
 * One fragment the guard could not resolve. The KIND matters, not only the text:
 * a pass-through proof may exempt exactly the attested `destructured-runtime-object`
 * fragment and nothing else.
 */
interface UnresolvedFragment {
  kind: UnresolvedKind;
  detail: string;
  /** Present only on the attested destructured runtime object. */
  identifier?: string;
  /** Node start of the destructuring declaration that supplied it. */
  declarationPos?: number;
  /** Lexical owner of that declaration (nearest named function-like ancestor). */
  owner?: string;
}

interface Inspection {
  /** Property names the guard could statically place on the payload. */
  props: string[];
  /** Fragments the guard could not resolve. Any entry means the payload is not fully resolved. */
  unresolved: string[];
  /** The same fragments with their kind, used to bind (or refuse) a proof. */
  fragments: UnresolvedFragment[];
}

interface LocalDeclaration {
  kind: 'destructured' | 'initializer' | 'parameter';
  /** Identifier node that introduces the name. */
  name: ts.Identifier;
  /** Nearest enclosing lexical scope. */
  scope: ts.Node;
  /** The declaration node itself (BindingElement / VariableDeclaration / Parameter). */
  node: ts.Node;
  /** Source-authored initializer, when one exists. */
  initializer?: ts.Expression;
  /** The VariableStatement a destructuring came from. */
  statement?: ts.VariableStatement;
  /** Nearest named function-like owner, for binding a proof to its lexical scope. */
  owner: string;
  /** Start of the name identifier (declaration order / TDZ check). */
  pos: number;
}

interface NameResolution {
  declaration?: LocalDeclaration;
  ambiguous: boolean;
  afterUse: boolean;
}

/**
 * A payload the app hands straight through from runtime data, with no
 * source-authored shape of its own.
 *
 * This is NOT a file allowlist, and it is NOT keyed on the identifier's text
 * alone. A proof is accepted only while the guard can re-verify ALL of it
 * against the exact call site, every run:
 *
 *   • the call's payload is this identifier, in this file, in this lexical owner;
 *   • the identifier resolves, by lexical scope, to the ONE destructuring statement
 *     quoted in `evidence` — a same-named binding elsewhere cannot inherit it;
 *   • the payload has exactly ONE unresolved fragment, and that fragment is this
 *     destructuring (an extra spread, Object.assign or computed key refuses it);
 *   • the file still contains no occurrence of the forbidden field.
 */
interface PassThroughProof {
  /** Renderer-relative file the proof is about. */
  file: string;
  /** The payload identifier at the call site. */
  identifier: string;
  kind: 'destructured-runtime-object';
  /** Nearest named function-like owner that must contain the resolved declaration. */
  scope: string;
  /** The exact destructuring statement that must resolve at the call site. */
  evidence: string;
  /** Why this is safe, quoted in the failure output. */
  reason: string;
}

const PASS_THROUGH_PROOFS: readonly PassThroughProof[] = [
  {
    file: 'lib/toolExecutor.ts',
    identifier: 'taskData',
    kind: 'destructured-runtime-object',
    scope: '_execute',
    evidence: 'const { _projectName, task_name, deadline, ...taskData } = toolCall.args;',
    reason:
      'create_task rest-destructures the model tool-call args; this file authors no assignedTo, so no source-authored path can add the field',
  },
  {
    file: 'lib/registerChainService.ts',
    identifier: 'prefill',
    kind: 'destructured-runtime-object',
    scope: 'executeChainAction',
    evidence: 'const { action, prefill } = suggestion;',
    reason:
      'executeChainAction destructures prefill from a ChainSuggestion; this file authors no assignedTo',
  },
];

interface TaskCreateCall {
  line: number;
  /** Every statically placed property name, including nested spreads. */
  props: string[];
  /** True only when every part of the payload was statically resolved. */
  resolved: boolean;
  /** Why each unresolved fragment could not be resolved. */
  unresolved: string[];
  /** The unresolved fragments with their kind, for proof binding. */
  fragments: UnresolvedFragment[];
  /** The payload expression as written, for the proof report. */
  payload: string;
  /** A verified pass-through proof, when one applies. */
  proof: string | null;
  /** Identity of the proof currently covering this call (file + identifier). */
  proofKey: string | null;
}

/**
 * The ONE fail-closed verdict.
 *
 * A call fails when the forbidden field was found anywhere in the payload, or
 * when any fragment could not be resolved and no verified proof covers it.
 */
function taskCreateCallFails(call: TaskCreateCall): boolean {
  return call.props.includes(FORBIDDEN_TASK_FIELD) || (!call.resolved && call.proof === null);
}

/** Renderer-relative name for a real source file, or the literal name for a fixture. */
const relSource = (file: string) => (file.startsWith(RENDERER) ? rel(file) : file.replace(/\\/g, '/'));

function mergeInspections(parts: Inspection[]): Inspection {
  return {
    props: [...new Set(parts.flatMap((p) => p.props))],
    unresolved: [...new Set(parts.flatMap((p) => p.unresolved))],
    // NOT de-duplicated: two fragments are two fragments, even when their text is
    // identical. Collapsing them would let an extra unresolved part hide behind
    // the attested one.
    fragments: parts.flatMap((p) => p.fragments),
  };
}

/** The same lexical-scope test the TypeScript binder uses, narrowed to what this guard needs. */
function isLexicalScope(node: ts.Node): boolean {
  return (
    ts.isBlock(node) ||
    ts.isModuleBlock(node) ||
    ts.isCaseBlock(node) ||
    ts.isSourceFile(node) ||
    isFunctionLike(node)
  );
}

function isFunctionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

/**
 * Nearest NAMED function-like ancestor. Anonymous arrows are walked through so a
 * proof names the function a reader recognises (`_execute`), not `<anonymous>`.
 */
function ownerOf(node: ts.Node): string {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (isFunctionLike(cur)) {
      const named = (cur as { name?: ts.Node }).name;
      if (named && ts.isIdentifier(named)) return named.text;
      const parent = cur.parent;
      if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
      if (parent && ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    }
    cur = cur.parent;
  }
  return '<module>';
}

function normalise(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let e = node;
  for (;;) {
    if (
      ts.isParenthesizedExpression(e) ||
      ts.isAsExpression(e) ||
      ts.isTypeAssertionExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isSatisfiesExpression(e)
    ) {
      e = e.expression;
      continue;
    }
    return e;
  }
}

/**
 * Recursively inspect a task-create payload.
 *
 * Rules that make this fail closed:
 *   • object literals contribute each statically named property, and every spread
 *     is followed into its source;
 *   • BOTH branches of a conditional (`cond ? A : B`) are inspected, because the
 *     payload is one of them at run time;
 *   • `||` / `??` inspect both sides; `&&` inspects its right side (its left side
 *     is the guard, and spreading `false` adds nothing);
 *   • identifiers are followed to their local bindings — initializers, rest /
 *     property destructuring, `payload.x = …`, `Object.assign(payload, …)` and
 *     computed `payload[expr] = …` writes;
 *   • a computed property name is resolved when it is a literal or a local
 *     constant string, and is UNRESOLVED otherwise (it could be `assignedTo`);
 *   • every expression shape the guard cannot place exactly (a call, a member
 *     access, an unresolved identifier, an opaque write) marks the whole payload
 *     unresolved rather than contributing "some known properties".
 */
function inspectTaskCreateCalls(
  fileName: string,
  source: string,
  proofs: readonly PassThroughProof[] = [],
): TaskCreateCall[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  type WriteRecord<T> = Map<string, T[]>;
  const declarations: WriteRecord<LocalDeclaration> = new Map();
  const assignments: WriteRecord<{ expr: ts.Expression; name: ts.Identifier }> = new Map();
  const memberWrites: WriteRecord<{ key: string | null; base: ts.Identifier }> = new Map();
  const opaqueWrites: WriteRecord<{ base: ts.Identifier }> = new Map();

  const push = <T,>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  };

  /** The scope a `const`/`let`/`var` declaration belongs to. */
  const variableScopeOf = (node: ts.Node): ts.Node => {
    let cur: ts.Node | undefined = node.parent;
    while (cur) {
      if (ts.isBlock(cur) || ts.isModuleBlock(cur) || ts.isCaseBlock(cur) || ts.isSourceFile(cur)) {
        return cur;
      }
      cur = cur.parent;
    }
    return sf;
  };

  const parameterScopeOf = (node: ts.Node): ts.Node => {
    let cur: ts.Node | undefined = node.parent;
    while (cur) {
      if (isFunctionLike(cur)) return cur;
      cur = cur.parent;
    }
    return sf;
  };

  const statementOf = (node: ts.Node): ts.VariableStatement | undefined => {
    let cur: ts.Node | undefined = node.parent;
    while (cur) {
      if (ts.isVariableStatement(cur)) return cur;
      cur = cur.parent;
    }
    return undefined;
  };

  // ── pass 1: declarations (so every name is known before it is resolved) ─────
  const indexDeclarations = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)) {
      const scope = variableScopeOf(node);
      const owner = ownerOf(node);
      if (ts.isIdentifier(node.name)) {
        push(declarations, node.name.text, {
          kind: 'initializer',
          name: node.name,
          scope,
          node,
          initializer: node.initializer,
          owner,
          pos: node.name.getStart(sf),
        });
      } else if (ts.isObjectBindingPattern(node.name)) {
        const statement = statementOf(node);
        for (const element of node.name.elements) {
          if (ts.isIdentifier(element.name)) {
            push(declarations, element.name.text, {
              kind: 'destructured',
              name: element.name,
              scope,
              node: element,
              initializer: node.initializer,
              statement,
              owner,
              pos: element.name.getStart(sf),
            });
          }
        }
      } else if (ts.isArrayBindingPattern(node.name)) {
        const statement = statementOf(node);
        for (const element of node.name.elements) {
          if (ts.isBindingElement(element) && ts.isIdentifier(element.name)) {
            push(declarations, element.name.text, {
              kind: 'destructured',
              name: element.name,
              scope,
              node: element,
              initializer: node.initializer,
              statement,
              owner,
              pos: element.name.getStart(sf),
            });
          }
        }
      }
    }

    if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      push(declarations, node.name.text, {
        kind: 'parameter',
        name: node.name,
        scope: parameterScopeOf(node),
        node,
        initializer: node.initializer,
        owner: ownerOf(node),
        pos: node.name.getStart(sf),
      });
    }

    ts.forEachChild(node, indexDeclarations);
  };
  indexDeclarations(sf);

  /**
   * Resolve a name the way the lexical scope does: the nearest enclosing scope that
   * declares it wins. More than one declaration in that scope, or a declaration
   * that comes after the use, is NOT resolved — both are fail-closed.
   */
  const resolveDeclaration = (name: string, at: ts.Node): NameResolution => {
    const candidates = declarations.get(name) ?? [];
    if (candidates.length === 0) return { ambiguous: false, afterUse: false };
    const atPos = at.getStart(sf);

    let cur: ts.Node | undefined = at;
    while (cur) {
      if (isLexicalScope(cur)) {
        const here = candidates.filter((d) => d.scope === cur);
        if (here.length > 1) return { ambiguous: true, afterUse: false };
        if (here.length === 1) {
          if (here[0].pos > atPos) return { ambiguous: false, afterUse: true };
          return { declaration: here[0], ambiguous: false, afterUse: false };
        }
      }
      cur = cur.parent;
    }
    return { ambiguous: false, afterUse: false };
  };

  // ── pass 2: writes (keyed names are resolved against pass 1) ────────────────
  const staticStringValue = (
    node: ts.Expression,
    depth: number,
    seen: Set<ts.Node>,
  ): string | null => {
    if (depth > MAX_INSPECTION_DEPTH) return null;
    const e = unwrapExpression(node);
    if (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isIdentifier(e)) {
      const resolution = resolveDeclaration(e.text, e);
      if (resolution.ambiguous || resolution.afterUse || !resolution.declaration) return null;
      const declaration = resolution.declaration;
      if (declaration.kind === 'destructured' || !declaration.initializer) return null;
      if (seen.has(declaration.node)) return null;
      seen.add(declaration.node);
      return staticStringValue(declaration.initializer, depth + 1, seen);
    }
    return null;
  };

  const staticPropertyName = (name: ts.PropertyName): string | null => {
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
      return name.text;
    }
    if (ts.isComputedPropertyName(name)) {
      return staticStringValue(name.expression, 0, new Set());
    }
    return null;
  };

  const indexWrites = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left;
      if (ts.isIdentifier(left)) {
        push(assignments, left.text, { expr: node.right, name: left });
      } else if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression)) {
        push(memberWrites, left.expression.text, { key: left.name.text, base: left.expression });
      } else if (ts.isElementAccessExpression(left) && ts.isIdentifier(left.expression)) {
        const key = staticStringValue(left.argumentExpression, 0, new Set());
        push(memberWrites, left.expression.text, { key, base: left.expression });
      }
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'Object' &&
      node.expression.name.text === 'assign' &&
      node.arguments.length > 0 &&
      ts.isIdentifier(node.arguments[0])
    ) {
      // `Object.assign(payload, other)` can add any key; treat it as opaque.
      push(opaqueWrites, node.arguments[0].text, { base: node.arguments[0] });
    }

    ts.forEachChild(node, indexWrites);
  };
  indexWrites(sf);

  const shortText = (node: ts.Node) => {
    const text = node.getText(sf).replace(/\s+/g, ' ').trim();
    return text.length > 80 ? `${text.slice(0, 77)}…` : text;
  };

  const inspectPayload = (node: ts.Expression, depth: number, path: Set<ts.Node>): Inspection => {
    const unresolvable = (kind: UnresolvedKind, text: string, reason: string): Inspection => {
      const detail = `${reason}: ${text}`;
      return { props: [], unresolved: [detail], fragments: [{ kind, detail }] };
    };

    if (depth > MAX_INSPECTION_DEPTH) {
      return unresolvable('inspection-bound', shortText(node), 'nesting exceeded the inspection bound');
    }
    if (path.has(node)) return unresolvable('cyclic-reference', shortText(node), 'cyclic reference');

    const e = unwrapExpression(node);
    if (path.has(e)) return unresolvable('cyclic-reference', shortText(e), 'cyclic reference');

    path.add(e);
    try {
      if (ts.isObjectLiteralExpression(e)) {
        const parts: Inspection[] = [];
        for (const p of e.properties) {
          if (ts.isPropertyAssignment(p)) {
            const name = staticPropertyName(p.name);
            if (name === null) {
              parts.push(
                unresolvable('computed-key', shortText(p), 'computed property name could not be resolved'),
              );
            } else {
              parts.push({ props: [name], unresolved: [], fragments: [] });
            }
          } else if (ts.isShorthandPropertyAssignment(p)) {
            parts.push({ props: [p.name.text], unresolved: [], fragments: [] });
          } else if (
            ts.isMethodDeclaration(p) ||
            ts.isGetAccessorDeclaration(p) ||
            ts.isSetAccessorDeclaration(p)
          ) {
            const name = staticPropertyName(p.name);
            if (name === null) {
              parts.push(
                unresolvable('computed-key', shortText(p), 'computed member name could not be resolved'),
              );
            } else {
              parts.push({ props: [name], unresolved: [], fragments: [] });
            }
          } else if (ts.isSpreadAssignment(p)) {
            parts.push(inspectPayload(p.expression, depth + 1, path));
          } else {
            parts.push(unresolvable('unsupported-member', shortText(p), 'unsupported object member'));
          }
        }
        return mergeInspections(parts);
      }

      if (ts.isConditionalExpression(e)) {
        return mergeInspections([
          inspectPayload(e.whenTrue, depth + 1, path),
          inspectPayload(e.whenFalse, depth + 1, path),
        ]);
      }

      if (ts.isBinaryExpression(e)) {
        const kind = e.operatorToken.kind;
        if (kind === ts.SyntaxKind.AmpersandAmpersandToken) {
          // `cond && {…}` — only the right side can be the object.
          return inspectPayload(e.right, depth + 1, path);
        }
        if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
          return mergeInspections([
            inspectPayload(e.left, depth + 1, path),
            inspectPayload(e.right, depth + 1, path),
          ]);
        }
        return unresolvable('expression-shape', shortText(e), 'binary expression is not statically resolvable');
      }

      if (ts.isIdentifier(e)) {
        const resolution = resolveDeclaration(e.text, e);
        if (resolution.ambiguous) {
          return unresolvable(
            'ambiguous-binding',
            e.text,
            'identifier resolves to more than one local declaration in its scope',
          );
        }
        if (resolution.afterUse) {
          return unresolvable(
            'binding-after-use',
            e.text,
            'identifier is used before its declaration in the same scope',
          );
        }
        if (!resolution.declaration) {
          return unresolvable(
            'unbound-identifier',
            e.text,
            'identifier has no local binding in this scope',
          );
        }

        const parts: Inspection[] = [];
        const declaration = resolution.declaration;
        if (declaration.kind === 'destructured') {
          const detail = `destructured from a runtime object: ${e.text}`;
          parts.push({
            props: [],
            unresolved: [detail],
            fragments: [
              {
                kind: 'destructured-runtime-object',
                detail,
                identifier: e.text,
                declarationPos: declaration.pos,
                owner: declaration.owner,
              },
            ],
          });
        } else if (declaration.initializer) {
          parts.push(inspectPayload(declaration.initializer, depth + 1, path));
        } else {
          parts.push(
            unresolvable(
              'unbound-identifier',
              e.text,
              declaration.kind === 'parameter'
                ? 'parameter has no source-authored initializer'
                : 'declaration has no initializer',
            ),
          );
        }

        const sameDeclaration = (at: ts.Node): boolean => {
          const r = resolveDeclaration(e.text, at);
          return !r.ambiguous && !r.afterUse && r.declaration === declaration;
        };

        for (const assignment of assignments.get(e.text) ?? []) {
          if (sameDeclaration(assignment.name)) {
            parts.push(inspectPayload(assignment.expr, depth + 1, path));
          }
        }

        for (const write of memberWrites.get(e.text) ?? []) {
          if (!sameDeclaration(write.base)) continue;
          if (write.key === null) {
            parts.push(
              unresolvable(
                'computed-key',
                e.text,
                'a computed member write could add any property',
              ),
            );
          } else {
            parts.push({ props: [write.key], unresolved: [], fragments: [] });
          }
        }

        for (const write of opaqueWrites.get(e.text) ?? []) {
          if (!sameDeclaration(write.base)) continue;
          parts.push(
            unresolvable(
              'opaque-write',
              e.text,
              'a computed / Object.assign write could add any property',
            ),
          );
        }

        return mergeInspections(parts);
      }

      return unresolvable('expression-shape', shortText(e), 'expression shape is not statically resolvable');
    } finally {
      path.delete(e);
    }
  };

  /**
   * A proof covers EXACTLY the attested destructuring at THIS call site.
   *
   * Every condition is re-checked against the live source, so a second same-named
   * binding, a moved call, a changed destructuring, or one extra unresolved
   * fragment invalidates it and the fail-closed verdict applies.
   */
  const verifyProof = (
    payload: ts.Expression | undefined,
    inspection: Inspection,
  ): { reason: string; key: string } | null => {
    if (!payload || !ts.isIdentifier(payload)) return null;
    const relative = relSource(fileName);
    const proof = proofs.find((p) => p.file === relative && p.identifier === payload.text);
    if (!proof || proof.kind !== 'destructured-runtime-object') return null;

    // Re-verified against THIS source, every run.
    if (!source.includes(proof.evidence)) return null;
    if (source.includes(FORBIDDEN_TASK_FIELD)) return null;

    // (1) Exactly one unresolved fragment, and it must be this destructuring.
    if (inspection.fragments.length !== 1) return null;
    const fragment = inspection.fragments[0];
    if (fragment.kind !== 'destructured-runtime-object') return null;
    if (fragment.identifier !== payload.text) return null;

    // (2) Resolve the payload at the call site through its lexical scope.
    const resolution = resolveDeclaration(payload.text, payload);
    if (resolution.ambiguous || resolution.afterUse || !resolution.declaration) return null;
    const declaration = resolution.declaration;
    if (declaration.kind !== 'destructured' || !declaration.initializer || !declaration.statement) {
      return null;
    }
    if (ts.isObjectLiteralExpression(unwrapExpression(declaration.initializer))) return null;

    // (3) The proof names the lexical owner that actually declares this binding.
    if (declaration.owner !== proof.scope) return null;

    // (4) The resolved declaration IS the exact attested destructuring statement.
    if (normalise(declaration.statement.getText(sf)) !== normalise(proof.evidence)) return null;

    // (5) The unresolved fragment came from that declaration, not a same-named one.
    if (fragment.declarationPos !== declaration.pos) return null;
    if (fragment.owner !== declaration.owner) return null;

    return { reason: proof.reason, key: `${relative}#${payload.text}` };
  };

  const calls: TaskCreateCall[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      if (first && ts.isStringLiteralLike(first) && TASK_CREATE_CHANNELS.has(first.text)) {
        const payload = node.arguments[1];
        const inspection: Inspection = payload
          ? inspectPayload(payload, 0, new Set())
          : {
              props: [],
              unresolved: ['the call supplies no payload argument'],
              fragments: [{ kind: 'no-payload', detail: 'the call supplies no payload argument' }],
            };
        const verified = verifyProof(payload, inspection);
        calls.push({
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          props: inspection.props,
          resolved: inspection.fragments.length === 0,
          unresolved: inspection.unresolved,
          fragments: inspection.fragments,
          payload: payload ? shortText(payload) : '(no payload)',
          proof: verified?.reason ?? null,
          proofKey: verified?.key ?? null,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  // A proof must cover the EXACT call site. Two task-create calls sharing an
  // attested identifier would let a relocated/duplicated call inherit the
  // original's proof, so in that case NO call keeps it.
  const proofGroups = new Map<string, TaskCreateCall[]>();
  for (const call of calls) {
    if (!call.proofKey) continue;
    proofGroups.set(call.proofKey, [...(proofGroups.get(call.proofKey) ?? []), call]);
  }
  for (const group of proofGroups.values()) {
    if (group.length === 1) continue;
    for (const call of group) {
      call.proof = null;
      call.proofKey = null;
    }
  }

  return calls;
}

/**
 * Parse a real source file and return every `invoke('task:create', …)` /
 * `invoke('task_create', …)` call with the properties of its payload.
 *
 * Deliberately AST-based, not a text regex: `assignedTo` is a legitimate field on
 * an RFI and in the autonomous observation types, and a substring scan would
 * either miss the payload or fail on those unrelated uses. Working on the CALL
 * means the guard is about what is actually sent over the task-create channel.
 */
function taskCreateCallsIn(file: string): TaskCreateCall[] {
  return inspectTaskCreateCalls(file, readFileSync(file, 'utf8'), PASS_THROUGH_PROOFS);
}

const rel = (file: string) => file.slice(RENDERER.length + 1).replace(/\\/g, '/');

// ── 1 & 4. source guards ──────────────────────────────────────────────────────
describe('P-3: the meeting surfaces create no tasks', () => {
  const surfaces = [
    MEETING_INTELLIGENCE,
    ...readdirSync(MEETINGS_DIR).map((n) => join(MEETINGS_DIR, n)),
  ];

  it('finds the surfaces it is guarding (not vacuous)', () => {
    expect(surfaces).toContain(MEETING_INTELLIGENCE);
    expect(surfaces).toContain(MEETING_MINUTES_DIALOG);
    expect(surfaces.length).toBeGreaterThanOrEqual(4);
  });

  it('neither meeting component calls the task-create channel', () => {
    for (const file of [MEETING_INTELLIGENCE, MEETING_MINUTES_DIALOG]) {
      const calls = taskCreateCallsIn(file);
      expect(calls, `${rel(file)} still calls task:create`).toEqual([]);
      const src = readFileSync(file, 'utf8');
      expect(src, `${rel(file)} mentions the task-create channel`).not.toMatch(/task\s*:\s*create|task_create/);
    }
  });

  it('no replacement direct meeting→task route exists in the meeting surfaces', () => {
    const FORBIDDEN = [
      /task\s*:\s*create/,
      /task_create/,
      /['"]create_task['"]/,
      /ipc\s*\.\s*task\s*\.\s*create/,
      /toolExecutor\s*\.\s*execute/,
      /executeToolCall/,
    ];
    const offenders: string[] = [];
    for (const file of surfaces) {
      const src = readFileSync(file, 'utf8');
      for (const re of FORBIDDEN) {
        if (re.test(src)) offenders.push(`${rel(file)} matches ${re}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('P-3: the three retired handlers cannot be invoked', () => {
  const RETIRED = ['createTaskFromActionItem', 'createTaskFromAtlas', 'createItemTask'];

  it('the identifiers are gone from the whole renderer (a relocation is still retired)', () => {
    const offenders: string[] = [];
    for (const file of productionSources()) {
      const src = readFileSync(file, 'utf8');
      for (const name of RETIRED) {
        if (src.includes(name)) offenders.push(`${rel(file)} still declares ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the meeting components expose no create-task control or created-state copy', () => {
    const REMOVED_UI = [
      /Create Task/i,
      /Búa til verk/i,
      /→ Task/i,
      /→ Verkefni/i,
      /createdTaskIds/,
      /createdItemTasks/,
      /miCreatedCountLabel/,
      /miCreateTaskButton/,
      /miCreatedButton/,
    ];
    const offenders: string[] = [];
    for (const file of [MEETING_INTELLIGENCE, MEETING_MINUTES_DIALOG]) {
      const src = readFileSync(file, 'utf8');
      for (const re of REMOVED_UI) {
        if (re.test(src)) offenders.push(`${rel(file)} still contains ${re}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// ── 3. P-2 source guard ───────────────────────────────────────────────────────
describe('P-2: no task-create payload sends assignedTo (Rust reads assignee)', () => {
  const files = productionSources();
  const calls = files.flatMap((f) => taskCreateCallsIn(f).map((c) => ({ file: f, ...c })));

  it('parses the real task-create call sites (not vacuous)', () => {
    // If the parser silently stopped finding calls, the guard below would pass
    // for ever. These are the canonical writers that must remain.
    expect(calls.length).toBeGreaterThanOrEqual(5);
    const filesWithCalls = new Set(calls.map((c) => rel(c.file)));
    expect(filesWithCalls).toContain('lib/toolExecutor.ts');
    expect(filesWithCalls).toContain('lib/registerChainService.ts');
    expect(filesWithCalls).toContain('components/task/CreateTaskDialog.tsx');
    expect(filesWithCalls).toContain('components/email/EmailCard.tsx');
    expect(filesWithCalls).toContain('pages/Tasks.tsx');
  });

  it('no payload contains assignedTo, however it is nested', () => {
    const offenders = calls
      .filter((c) => c.props.includes(FORBIDDEN_TASK_FIELD))
      .map((c) => `${rel(c.file)}:${c.line}`);
    expect(offenders).toEqual([]);
  });

  it('every payload is fully resolved or covered by a verified pass-through proof', () => {
    // This is the fail-closed rule. A payload that mixes known properties with a
    // fragment the guard cannot see is NOT "mostly resolved": it is unresolved,
    // and it fails unless a proof below has been re-verified against the source.
    const offenders = calls
      .filter((c) => !c.resolved && c.proof === null)
      .map((c) => `${rel(c.file)}:${c.line} — ${c.unresolved.join('; ')}`);
    expect(offenders).toEqual([]);
  });

  it('only the two source-proven dynamic writers rely on a proof', () => {
    // A new pass-through payload cannot quietly join this set: the list is fixed
    // here, and each entry is re-verified by `verifyProof` against the file.
    const proven = calls
      .filter((c) => c.proof !== null)
      .map((c) => `${rel(c.file)}:${c.payload}`)
      .sort();
    expect(proven).toEqual(
      ['lib/registerChainService.ts:prefill', 'lib/toolExecutor.ts:taskData'].sort(),
    );
  });

  it('every canonical task-create call site passes the guard (nothing legitimate was starved)', () => {
    const failing = calls
      .filter(taskCreateCallFails)
      .map((c) => `${rel(c.file)}:${c.line}`);
    expect(failing).toEqual([]);
    // The fully source-authored payloads are resolved outright; only the two
    // runtime pass-throughs above rely on a re-verified proof.
    const resolvedFiles = calls.filter((c) => c.resolved).map((c) => rel(c.file));
    expect(resolvedFiles).toEqual(
      expect.arrayContaining([
        'components/task/CreateTaskDialog.tsx',
        'components/email/EmailCard.tsx',
        'lib/toolExecutor.ts',
        'pages/Tasks.tsx',
      ]),
    );
  });
});

// ── 3b. P-2 guard — adversarial fixtures ──────────────────────────────────────
/**
 * Each fixture is a tiny source string fed to the SAME inspector the production
 * guard uses. They are the shapes the baseline guard missed (the direct defect
 * was a conditional spread) plus the fail-closed cases the correction requires.
 */
describe('P-2 guard: fails closed on every payload shape that can hide assignedTo', () => {
  const inspectFixture = (source: string, proofs: readonly PassThroughProof[] = []) =>
    inspectTaskCreateCalls('fixture.ts', source, proofs);

  const only = (source: string, proofs: readonly PassThroughProof[] = []): TaskCreateCall => {
    const calls = inspectFixture(source, proofs);
    expect(calls).toHaveLength(1);
    return calls[0];
  };

  const rejectedCall = (label: string, source: string): TaskCreateCall => {
    const call = only(source);
    expect(taskCreateCallFails(call), `${label} must be rejected`).toBe(true);
    return call;
  };

  const acceptedCall = (label: string, source: string): TaskCreateCall => {
    const call = only(source);
    expect(taskCreateCallFails(call), `${label} must be accepted`).toBe(false);
    return call;
  };

  it('rejects a direct assignedTo property', () => {
    const call = rejectedCall(
      'direct assignedTo',
      `async function f(item: any, projectId: string) {
         return tauriAdapter.invoke('task:create', {
           projectId,
           title: 'Steypa',
           assignedTo: item.assignee,
         });
       }`,
    );
    expect(call.props).toContain('assignedTo');
    expect(call.resolved).toBe(true);
  });

  it('rejects the baseline conditional-spread expression (the reported defect)', () => {
    // Verbatim shape from the retired MeetingMinutesDialog `createTaskFromAtlas`
    // handler at baseline HEAD 39d2675 — both conditional spreads included.
    const call = rejectedCall(
      'baseline conditional spread',
      `const createTaskFromAtlas = async (
         item: { title: string; assignee?: string; dueDate?: string; priority?: string },
       ) => {
         await tauriAdapter.invoke('task:create', {
           projectId,
           title: item.title,
           status: 'todo',
           priority: item.priority || 'medium',
           ...(item.assignee ? { assignedTo: item.assignee } : {}),
           ...(item.dueDate ? { dueDate: new Date(item.dueDate).getTime() } : {}),
         });
       };`,
    );
    expect(call.props).toContain('assignedTo');
    expect(call.props).toContain('dueDate');
  });

  it('rejects a nested conditional spread', () => {
    const call = rejectedCall(
      'nested conditional spread',
      `async function f(item: any) {
         return tauriAdapter.invoke('task:create', {
           title: 'Steypa',
           ...(item.assignee
             ? { ...(item.owner ? { assignedTo: item.assignee } : {}) }
             : {}),
         });
       }`,
    );
    expect(call.props).toContain('assignedTo');
  });

  it('rejects a spread from a local object that contains assignedTo', () => {
    const call = rejectedCall(
      'local object spread',
      `async function f(item: any) {
         const owner = { assignedTo: item.assignee };
         return tauriAdapter.invoke('task:create', { title: 'Steypa', ...owner });
       }`,
    );
    expect(call.props).toContain('assignedTo');
  });

  it('rejects { title, ...unknownPayload }', () => {
    const call = rejectedCall(
      'unknown spread',
      `async function f(unknownPayload: any) {
         return tauriAdapter.invoke('task:create', { title: 'Steypa', ...unknownPayload });
       }`,
    );
    expect(call.resolved).toBe(false);
    expect(call.unresolved.length).toBeGreaterThan(0);
  });

  it('rejects an unknown spread even when known-safe properties are present', () => {
    const call = rejectedCall(
      'partial resolution',
      `async function f(unknownPayload: any) {
         return tauriAdapter.invoke('task:create', {
           projectId: 'p',
           title: 'Steypa',
           status: 'todo',
           priority: 'medium',
           ...unknownPayload,
         });
       }`,
    );
    // The known properties are real, and deliberately NOT treated as proof.
    expect(call.props).toEqual(expect.arrayContaining(['projectId', 'title', 'status', 'priority']));
    expect(call.resolved).toBe(false);
  });

  it('rejects a computed [assignedTo] property', () => {
    const call = rejectedCall(
      'computed literal',
      `async function f(item: any) {
         return tauriAdapter.invoke('task:create', { title: 'Steypa', ['assignedTo']: item.assignee });
       }`,
    );
    expect(call.props).toContain('assignedTo');
  });

  it('rejects a computed property whose key resolves from a local constant', () => {
    const call = rejectedCall(
      'computed constant',
      `async function f(item: any) {
         const OWNER_KEY = 'assignedTo';
         return tauriAdapter.invoke('task:create', { title: 'Steypa', [OWNER_KEY]: item.assignee });
       }`,
    );
    expect(call.props).toContain('assignedTo');
  });

  it('rejects a computed property whose key cannot be resolved', () => {
    const call = rejectedCall(
      'computed unknown',
      `async function f(item: any, key: string) {
         return tauriAdapter.invoke('task:create', { title: 'Steypa', [key]: item.assignee });
       }`,
    );
    expect(call.resolved).toBe(false);
  });

  it('rejects a payload whose assignedTo is added by a later member write', () => {
    const call = rejectedCall(
      'member write',
      `async function f(item: any) {
         const payload = { title: 'Steypa' };
         payload.assignedTo = item.assignee;
         return tauriAdapter.invoke('task:create', payload);
       }`,
    );
    expect(call.props).toContain('assignedTo');
  });

  it('rejects an Object.assign payload it cannot see into', () => {
    const call = rejectedCall(
      'Object.assign',
      `async function f(item: any) {
         const payload = { title: 'Steypa' };
         Object.assign(payload, { assignedTo: item.assignee });
         return tauriAdapter.invoke('task:create', payload);
       }`,
    );
    expect(call.resolved).toBe(false);
  });

  it('rejects a bare unknown identifier payload', () => {
    const call = rejectedCall(
      'bare unknown payload',
      `async function f(unknownPayload: any) {
         return tauriAdapter.invoke('task:create', unknownPayload);
       }`,
    );
    expect(call.resolved).toBe(false);
  });

  it('rejects a conditional payload that names assignedTo in one branch', () => {
    const call = rejectedCall(
      'conditional payload',
      `async function f(item: any, useOwner: boolean) {
         return tauriAdapter.invoke(
           'task:create',
           useOwner ? { title: 'Steypa', assignedTo: item.assignee } : { title: 'Steypa' },
         );
       }`,
    );
    expect(call.props).toContain('assignedTo');
  });

  it('accepts a fully resolved payload using assignee', () => {
    const call = acceptedCall(
      'assignee payload',
      `async function f(projectId: string) {
         return tauriAdapter.invoke('task:create', {
           projectId,
           title: 'Steypa',
           status: 'todo',
           priority: 'medium',
           assignee: 'Jón Jónsson',
         });
       }`,
    );
    expect(call.resolved).toBe(true);
    expect(call.props).toContain('assignee');
    expect(call.props).not.toContain('assignedTo');
  });

  it('accepts a conditional spread that carries assignee on both branches', () => {
    const call = acceptedCall(
      'safe conditional spread',
      `async function f(item: any) {
         return tauriAdapter.invoke('task:create', {
           title: 'Steypa',
           ...(item.assignee ? { assignee: item.assignee } : { assignee: 'Unassigned' }),
         });
       }`,
    );
    expect(call.resolved).toBe(true);
    expect(call.props).toContain('assignee');
  });

  it('accepts a pass-through payload ONLY while its declared proof still holds', () => {
    const source = `async function f(toolCall: any) {
      const { _projectName, ...taskData } = toolCall.args;
      taskData.title = 'Steypa';
      return tauriAdapter.invoke('task:create', taskData);
    }`;
    const proof: PassThroughProof = {
      file: 'fixture.ts',
      identifier: 'taskData',
      kind: 'destructured-runtime-object',
      scope: 'f',
      evidence: 'const { _projectName, ...taskData } = toolCall.args;',
      reason: 'fixture: rest of the model tool-call args',
    };

    const withProof = only(source, [proof]);
    expect(withProof.resolved).toBe(false);
    expect(withProof.proof).not.toBeNull();
    expect(taskCreateCallFails(withProof)).toBe(false);
    // The member write is still inspected even under a proof.
    expect(withProof.props).toContain('title');

    // The same source without the proof fails closed.
    const withoutProof = only(source, []);
    expect(withoutProof.proof).toBeNull();
    expect(taskCreateCallFails(withoutProof)).toBe(true);

    // Any mention of the forbidden field invalidates the proof.
    const dirty = `${source}\nconst retained = { assignedTo: 'Jón' };\n`;
    const dirtyCall = only(dirty, [proof]);
    expect(dirtyCall.proof).toBeNull();
    expect(taskCreateCallFails(dirtyCall)).toBe(true);

    // So does the destructuring evidence changing shape.
    const changed = source.replace('...taskData } = toolCall.args', '...taskData } = other.args');
    expect(only(changed, [proof]).proof).toBeNull();

    // And a source-authored assignedTo write on the payload is caught by inspection.
    const memberWrite = only(source.replace("taskData.title = 'Steypa';", "taskData.assignedTo = 'Jón';"), [proof]);
    expect(memberWrite.props).toContain('assignedTo');
    expect(taskCreateCallFails(memberWrite)).toBe(true);
  });
});

// ── 3c. P-2 guard — the proof is bound to ONE declaration at ONE call site ────
/**
 * Correction, B1 final. The earlier proof exempted every unresolved fragment of a
 * payload, and it was keyed on file name plus identifier text. These fixtures hold
 * the guard to the corrected contract:
 *
 *   • a proof exempts EXACTLY ONE fragment — the attested destructured runtime
 *     object — so any additional unresolved part fails the call;
 *   • the call's payload must RESOLVE, through its lexical scope, to the specific
 *     destructuring statement the proof quotes, under the stated owner; a second
 *     same-named binding, a moved call, another destructuring or a changed/
 *     missing declaration cannot inherit it.
 *
 * The two production-shaped PASS cases at the end use the real evidence strings
 * and owner names, so a proof that only works on a toy shape cannot pass here.
 */
describe('P-2 guard: a pass-through proof covers exactly one declaration at one call', () => {
  const PROOF: PassThroughProof = {
    file: 'fixture.ts',
    identifier: 'taskData',
    kind: 'destructured-runtime-object',
    scope: 'f',
    evidence: 'const { _projectName, task_name, deadline, ...taskData } = toolCall.args;',
    reason: 'fixture: rest of the model tool-call args',
  };

  const inspectFixture = (source: string, proofs: readonly PassThroughProof[] = [PROOF]) =>
    inspectTaskCreateCalls('fixture.ts', source, proofs);

  const onlyCall = (source: string, proofs: readonly PassThroughProof[] = [PROOF]): TaskCreateCall => {
    const calls = inspectFixture(source, proofs);
    expect(calls).toHaveLength(1);
    return calls[0];
  };

  const expectRejected = (
    label: string,
    source: string,
    proofs: readonly PassThroughProof[] = [PROOF],
  ): TaskCreateCall => {
    const call = onlyCall(source, proofs);
    expect(call.proof, `${label}: no proof may survive`).toBeNull();
    expect(taskCreateCallFails(call), `${label} must be rejected`).toBe(true);
    return call;
  };

  const expectAccepted = (
    label: string,
    source: string,
    proofs: readonly PassThroughProof[] = [PROOF],
  ): TaskCreateCall => {
    const call = onlyCall(source, proofs);
    expect(taskCreateCallFails(call), `${label} must be accepted`).toBe(false);
    return call;
  };

  const DESTRUCTURE = 'const { _projectName, task_name, deadline, ...taskData } = toolCall.args;';

  it('rejects Object.assign(taskData, helperResult) with unresolved helper output', () => {
    const call = expectRejected(
      'Object.assign helper output',
      `async function f(toolCall: any, helperResult: any) {
         ${DESTRUCTURE}
         Object.assign(taskData, helperResult);
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
    // The attested destructuring is still the reason the payload is dynamic, but
    // the opaque write is a SECOND unresolved fragment and no longer hides under it.
    expect(call.fragments.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['destructured-runtime-object', 'opaque-write']),
    );
  });

  it('rejects an unresolved computed property key on the attested payload', () => {
    const call = expectRejected(
      'computed key concatenation',
      `async function f(toolCall: any, suffix: string) {
         ${DESTRUCTURE}
         taskData['assigned' + suffix] = 'Jón';
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
    expect(call.fragments.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['destructured-runtime-object', 'computed-key']),
    );
  });

  it('rejects a second same-named taskData binding in the call scope', () => {
    const call = expectRejected(
      'second same-named binding',
      `async function f(toolCall: any, other: any) {
         ${DESTRUCTURE}
         const taskData = other;
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
    expect(call.fragments.some((f) => f.kind === 'ambiguous-binding')).toBe(true);
  });

  it('rejects a moved call that references another same-named binding', () => {
    expectRejected(
      'moved call to another binding',
      `async function f(toolCall: any) {
         ${DESTRUCTURE}
         return null;
       }
       async function g(other: any) {
         const taskData = other;
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
  });

  it('rejects a moved call even when the other scope quotes the same destructuring', () => {
    const call = expectRejected(
      'moved call to an identically-shaped binding',
      `async function f(toolCall: any) {
         ${DESTRUCTURE}
         return null;
       }
       async function g(other: any) {
         const { _projectName, task_name, deadline, ...taskData } = other.args;
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
    // The declaration text is identical; the lexical owner is not the proven one.
    expect(call.unresolved.join(' ')).toContain('destructured from a runtime object');
  });

  it('rejects an additional unresolved spread alongside the attested payload', () => {
    expectRejected(
      'additional spread in the payload literal',
      `async function f(toolCall: any, helperResult: any) {
         ${DESTRUCTURE}
         return tauriAdapter.invoke('task:create', { ...taskData, ...helperResult });
       }`,
    );

    expectRejected(
      'additional spread merged into a local payload',
      `async function f(toolCall: any, helperResult: any) {
         ${DESTRUCTURE}
         const payload = { ...taskData, ...helperResult };
         return tauriAdapter.invoke('task:create', payload);
       }`,
    );
  });

  it('rejects a changed destructuring declaration', () => {
    expectRejected(
      'destructuring evidence changed',
      `async function f(toolCall: any) {
         const { _projectName, task_name, ...taskData } = toolCall.args;
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
  });

  it('rejects a missing destructuring declaration', () => {
    expectRejected(
      'destructuring declaration missing',
      `async function f(toolCall: any) {
         const taskData = toolCall.args;
         return tauriAdapter.invoke('task:create', taskData);
       }`,
    );
  });

  it('accepts the production toolExecutor.create_task shape', () => {
    const call = expectAccepted(
      'toolExecutor.create_task',
      `class ToolExecutor {
         private async _execute(toolCall: any) {
           ${DESTRUCTURE}
           if (task_name) taskData.title = task_name;
           if (deadline) taskData.dueDate = deadline;
           return tauriAdapter.invoke('task:create', taskData);
         }
       }`,
      [
        {
          file: 'fixture.ts',
          identifier: 'taskData',
          kind: 'destructured-runtime-object',
          scope: '_execute',
          evidence: DESTRUCTURE,
          reason: 'fixture: toolExecutor shape',
        },
      ],
    );
    expect(call.resolved).toBe(false);
    expect(call.proof).not.toBeNull();
    expect(call.props).toEqual(expect.arrayContaining(['title', 'dueDate']));
  });

  it('accepts the production registerChainService.executeChainAction shape', () => {
    const call = expectAccepted(
      'registerChainService.executeChainAction',
      `export async function executeChainAction(suggestion: any) {
         const { action, prefill } = suggestion;
         switch (action) {
           case 'create_task': {
             return tauriAdapter.invoke('task:create', prefill);
           }
         }
       }`,
      [
        {
          file: 'fixture.ts',
          identifier: 'prefill',
          kind: 'destructured-runtime-object',
          scope: 'executeChainAction',
          evidence: 'const { action, prefill } = suggestion;',
          reason: 'fixture: registerChainService shape',
        },
      ],
    );
    expect(call.resolved).toBe(false);
    expect(call.proof).not.toBeNull();
  });

  it('does not let an unrelated same-named binding in another scope disturb the proven call', () => {
    const call = expectAccepted(
      'unrelated binding in another function',
      `async function f(toolCall: any) {
         ${DESTRUCTURE}
         return tauriAdapter.invoke('task:create', taskData);
       }
       function unrelated() {
         const taskData = { title: 'Not the payload' };
         return taskData;
       }`,
    );
    expect(call.proof).not.toBeNull();
  });

  it('accepts fully resolved ordinary task payloads using assignee', () => {
    const call = expectAccepted(
      'ordinary assignee payload',
      `async function f(projectId: string, owner: string) {
         return tauriAdapter.invoke('task:create', {
           projectId,
           title: 'Steypa',
           status: 'todo',
           priority: 'medium',
           assignee: owner,
         });
       }`,
    );
    expect(call.resolved).toBe(true);
    expect(call.props).toContain('assignee');
    expect(call.props).not.toContain('assignedTo');
  });
});

// ── component harness ─────────────────────────────────────────────────────────
async function flush(times = 5) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const buttonTexts = () =>
  [...document.body.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());

const findButtonByText = (needle: string) =>
  [...document.body.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(needle)) as
    | HTMLButtonElement
    | undefined;

const ANALYSIS = {
  currentSituation: 'Framkvæmdir ganga vel.',
  resolvedPreviously: ['Samþykkt að steypa.'],
  ongoingItems: ['Burðarveggur í vinnslu.'],
  lookOutFor: ['Veður getur seinkað steypu.'],
  questionsForNextMeeting: ['Hvenær hefst steypa?'],
  actionItems: [
    {
      title: 'Steypa kjallara',
      assignee: 'Jón Jónsson',
      dueDate: '2026-11-01',
      priority: 'high',
    },
  ],
  lastUpdated: '2026-10-06T10:00:00.000Z',
  notebookName: 'Fundargerðir',
  sourceType: 'digest',
};

function meetingData(): MeetingMinutesData {
  return {
    ...newEmptyMeeting('en'),
    projectNo: '24123',
    projectName: 'Menningarhúsið í Skagafirði',
    meetingTitle: 'Hönnunarfundur',
    meetingNo: '003',
    date: '2026-10-06',
    attendees: [
      { id: 'a1', name: 'Jón Jónsson', company: 'Verkís', email: '', phone: '', present: true },
    ],
    items: [
      {
        id: 'i1',
        itemNo: '1',
        topic: 'Burðarveggur',
        content: 'Samþykkt að steypa.',
        actionBy: 'Jón Jónsson',
        dateRequired: '2026-11-01',
        isNew: true,
      },
    ],
  };
}

describe('meeting actions, owners and dates survive the retirement', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (channel: string) => {
      if (channel === 'project:get_linked_knowledge_bases') return [{ id: 'kb-1', name: 'Fundargerðir' }];
      if (channel === 'knowledgebase:list') return [{ id: 'kb-1', name: 'Fundargerðir' }];
      if (channel === 'meeting_intelligence_load') return ANALYSIS;
      return null;
    });
    meetingsList.mockReset();
    meetingsList.mockResolvedValue([]);
    meetingsUpdate.mockReset();
    meetingsUpdate.mockResolvedValue({ id: 'mm-1' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
  });

  it('MeetingIntelligence still shows an action item with its owner and due date', async () => {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(MeetingIntelligence as any, {
            projectId: 'p-1',
            projectName: 'Menningarhúsið í Skagafirði',
            projectNr: '24123',
          }),
        ),
      );
    });
    await flush(6);

    const text = document.body.textContent ?? '';
    expect(text).toContain('Steypa kjallara');
    expect(text).toContain('Jón Jónsson');
    expect(text).toContain('2026-11-01');
    // The owner/due fields are the register's structured values, not coercion.
    expect(text).toContain('Framkvæmdir ganga vel.');
  });

  it('MeetingIntelligence offers no create-task control', async () => {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(MeetingIntelligence as any, {
            projectId: 'p-1',
            projectName: 'Menningarhúsið í Skagafirði',
            projectNr: '24123',
          }),
        ),
      );
    });
    await flush(6);

    const banned = buttonTexts().filter((t) =>
      /Create Task|Búa til verk|→ Task|→ Verkefni|Búið|Created$/i.test(t),
    );
    expect(banned).toEqual([]);
  });

  it('MeetingMinutesDialog editor still shows the action, owner and due date', async () => {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(MeetingMinutesDialog as any, {
            open: true,
            onOpenChange: () => {},
            projectId: 'p-1',
            projectName: 'Menningarhúsið í Skagafirði',
            projectNr: '24123',
            onSaved: () => {},
            editingNoteId: 'mm-1',
            initialData: meetingData(),
          }),
        ),
      );
    });
    await flush(6);

    const textareas = [...document.body.querySelectorAll('textarea')].map(
      (t) => (t as HTMLTextAreaElement).value,
    );
    expect(textareas).toContain('Burðarveggur');
    expect(textareas).toContain('Samþykkt að steypa.');

    const inputs = [...document.body.querySelectorAll('input')].map(
      (i) => (i as HTMLInputElement).value,
    );
    expect(inputs).toContain('Jón Jónsson');
    expect(inputs).toContain('2026-11-01');

    // The structured field labels are still there.
    expect(document.body.textContent).toContain('ACTION BY');
    expect(document.body.textContent).toContain('DATE REQUIRED');

    // No per-item or Atlas create-task control remains.
    const banned = buttonTexts().filter((t) =>
      /Create Task|Búa til verk|→ Task|→ Verkefni|Create task from this item/i.test(t),
    );
    expect(banned).toEqual([]);
  });

  it('MeetingMinutesDialog editing still saves an update through the canonical IPC', async () => {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(MeetingMinutesDialog as any, {
            open: true,
            onOpenChange: () => {},
            projectId: 'p-1',
            projectName: 'Menningarhúsið í Skagafirði',
            projectNr: '24123',
            onSaved: () => {},
            editingNoteId: 'mm-1',
            initialData: meetingData(),
          }),
        ),
      );
    });
    await flush(6);

    const save = findButtonByText('Save Changes');
    expect(save, 'the edit-mode save control must still be present').toBeTruthy();
    await act(async () => save!.click());
    await flush(6);

    expect(meetingsUpdate).toHaveBeenCalledTimes(1);
    const [noteId, payload] = meetingsUpdate.mock.calls[0] as any[];
    expect(noteId).toBe('mm-1');
    expect(payload.title).toContain('Hönnunarfundur');
    expect(payload.data.items).toHaveLength(1);
    expect(payload.data.items[0]).toMatchObject({
      topic: 'Burðarveggur',
      content: 'Samþykkt að steypa.',
      actionBy: 'Jón Jónsson',
      dateRequired: '2026-11-01',
    });

    // The retired routes wrote nothing anywhere.
    expect(invokeMock.mock.calls.some(([c]) => c === 'task:create')).toBe(false);
    expect(meetingsCreate).not.toHaveBeenCalled();
  });
});
