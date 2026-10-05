/**
 * Smart Intent Router - Local-Only DirectCRUD Fast-Path
 *
 * Architecture (unified single-model, no classification layer):
 * - FAST path → Regex pattern match, instant responses (0ms)
 * - DIRECT CRUD → Regex-matched list/search ops, no LLM call
 * - CHAT → Everything else goes directly to foreground model
 *
 * Model: the local main model (MODELS.foreground) — handles ALL tiers (single-brain)
 * Vision: qwen3-vl:4b-instruct — image/OCR tasks only
 */

import { MODELS } from './models';
import { NAV_ITEMS } from '../components/layout/navItems';

export type TaskTier = 'ultraFast' | 'tool' | 'chat' | 'document' | 'vision' | 'ocr' | 'embedding';

export interface RouteDecision {
  tier: TaskTier;
  model: string;
  role?: 'assistant' | 'reasoner' | 'manager' | 'ocr' | 'embedding';
  reason: string;
  estimatedSeconds: number;
  interfaceContext?: 'notebook' | 'chat' | 'project';
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Extract interface context and clean input message
 */
export function extractInterfaceContext(userInput: string): {
  interfaceContext: 'notebook' | 'chat' | 'project' | undefined;
  cleanInput: string;
} {
  const input = userInput.trim();

  // Known interface prefixes
  if (input.startsWith('[Notebook Mode]')) {
    return { interfaceContext: 'notebook', cleanInput: input.replace(/\[Notebook Mode\]\s*/, '') };
  }

  if (input.startsWith('[Chat Mode]')) {
    return { interfaceContext: 'chat', cleanInput: input.replace(/\[Chat Mode\]\s*/, '') };
  }

  if (input.startsWith('[Project Mode]')) {
    return { interfaceContext: 'project', cleanInput: input.replace(/\[Project Mode\]\s*/, '') };
  }

  return { interfaceContext: undefined, cleanInput: input };
}

/**
 * Clean common conversational prefixes
 */
export function cleanConversationalPrefix(input: string): string {
  return input
    .trim()
    .replace(/^(ok|okay|great|cool|awesome|please|can\s+you|then|so)\s+/i, '')
    .trim();
}

// ============================================================================
// FAST PATH: Greetings and simple patterns (NO LLM)
// ============================================================================

/**
 * Check if a prompt should bypass LLM entirely (fast-path)
 * Returns a response if fast-path matches, null otherwise
 */
export function checkFastPath(normalizedPrompt: string): string | null {
  const { cleanInput: rawPrompt } = extractInterfaceContext(normalizedPrompt);
  const cleanPrompt = cleanConversationalPrefix(rawPrompt);

  const identityPatterns: Array<{ pattern: RegExp; response: string }> = [
    // GREETINGS - handled instantly without AI
    { pattern: /^(hi|hello|hey)(\s|$|!|\?)/i, response: 'Hey — what do you need?' },
    {
      pattern: /^good\s+(morning|afternoon|evening)(\s|$|!|\?)/i,
      response: "Morning. What's on the agenda?",
    },
    {
      pattern: /^who\s+are\s+you(\?|\s|$)/i,
      response:
        "I'm Atlas, the project manager built into Gunnars Notebook. I hold your registers — RFIs, change orders, transmittals, risks, submittals, procurement, coordination — plus tasks, calendar, notes and documents. What do you need?",
    },
    {
      pattern: /^what\s+can\s+you\s+do(\?|\s|$)/i,
      response:
        'I run the project admin: RFIs, change orders, transmittals, risks, submittals, procurement and design coordination, plus tasks, calendar, notes, document analysis and project planning. Tell me what you need in plain English or Icelandic.',
    },
    {
      pattern: /^(thanks?|thank\s+you|merci|danke|takk)(\s|$|!|\?)/i,
      response: 'Of course. Anything else?',
    },
    {
      pattern: /^(ok|okay|great|cool|awesome|nice|perfect|got\s+it|understood)(\s|$|!|\?)/i,
      response: "Got it. What's next?",
    },
    // Help patterns
    {
      pattern: /^help\s+me(\s|$|\?)/i,
      response:
        'What are you trying to do? I can create and manage projects, tasks, events, and notes — or search through your documents. Just say what you need.',
    },
    {
      pattern: /^how\s+does\s+this\s+work(\?|\s|$)/i,
      response:
        'Talk to me like you\'d talk to a colleague. Tell me what you need and I\'ll handle it. Try: "create a project called X" or "what tasks are due this week".',
    },
    // CREATE COMMANDS - these open the creation UI directly without AI
    // NOTE: These ONLY match very generic "create project" (no project name given).
    // "Create a new construction project" has a name → must go to classification
    // so the AI can extract "construction project" and create it properly.
    { pattern: /^create\s+(a\s+)?new\s+project\s*$/i, response: 'FAST_PATH:CREATE_PROJECT' },
    { pattern: /^create\s+(a\s+)?project\s*$/i, response: 'FAST_PATH:CREATE_PROJECT' },
    { pattern: /^new\s+project\s*$/i, response: 'FAST_PATH:CREATE_PROJECT' },
    { pattern: /^create\s+(a\s+)?new\s+task\s*$/i, response: 'FAST_PATH:CREATE_TASK' },
    { pattern: /^create\s+(a\s+)?task\s*$/i, response: 'FAST_PATH:CREATE_TASK' },
    { pattern: /^add\s+(a\s+)?task\s*$/i, response: 'FAST_PATH:CREATE_TASK' },
  ];

  for (const { pattern, response } of identityPatterns) {
    // FAST_PATH commands (e.g. "create a new project") always match — they are deterministic.
    // Conversational patterns (greetings, acknowledgments) only match short inputs to prevent
    // swallowing commands like "Ok, create a project called X".
    const isFastPath = response.startsWith('FAST_PATH:');
    if (pattern.test(rawPrompt) && (isFastPath || rawPrompt.trim().length < 20)) {
      return response;
    }
    if (pattern.test(cleanPrompt) && (isFastPath || cleanPrompt.length < 20)) {
      return response;
    }
  }

  return null;
}

// ============================================================================
// PROACTIVE PATTERNS: Human-like project management suggestions
// ============================================================================

/**
 * Check for proactive project management patterns
 * These trigger intelligent suggestions based on project state
 */
export function checkProactivePatterns(
  input: string
): { name: string; args: any; response: string } | null {
  const { cleanInput: rawInput } = extractInterfaceContext(input);
  const normalized = cleanConversationalPrefix(rawInput).toLowerCase();

  // Project status checks
  const statusPatterns = [
    {
      pattern: /^(how\s+is|what('s|\s+is)\s+the\s+status\s+of|status\s+of)/i,
      action: 'list_projects',
      response: "I'll check the status of your projects.",
    },
    {
      pattern: /^(show\s+me\s+the|get\s+me\s+the)\s+(project\s+)?summary/i,
      action: 'list_projects',
      response: "I'll show you a project summary.",
    },
    {
      pattern: /^(what\s+projects|which\s+projects)/i,
      action: 'list_projects',
      response: 'Let me show your projects.',
    },
    // Priority tasks
    {
      pattern: /^(urgent|important|critical|priority)\s+(tasks?)/i,
      action: 'list_tasks',
      args: { status: 'pending', priority: 'urgent' },
      response: "I'll find your urgent tasks.",
    },
    {
      pattern: /^(overdue|late|passed\s+deadline)/i,
      action: 'list_tasks',
      args: { status: 'pending' },
      response: 'Let me check for overdue tasks.',
    },
    // Recent activity
    {
      pattern: /^(recent|latest|newest)\s+(activity|updates|changes)/i,
      action: 'list_projects',
      response: "I'll show your most recent activity.",
    },
    // Deadline focus
    {
      pattern: /^(upcoming|coming|this\s+week)\s+(deadlines?|tasks?|work)/i,
      action: 'list_tasks',
      response: 'Let me check your upcoming deadlines.',
    },
  ];

  for (const { pattern, action, args = {}, response } of statusPatterns) {
    if (pattern.test(normalized)) {
      return { name: action, args, response };
    }
  }

  return null;
}

// ============================================================================
// DIRECT TOOL: Simple LIST operations (NO LLM)
// ============================================================================

/**
 * Check if a prompt matches a simple LIST pattern (no LLM needed)
 * Only handles LIST operations. All CREATE/UPDATE/DELETE go through LLM.
 */
export function checkDirectTool(
  input: string
): { name: string; args: any; response: string } | null {
  const { cleanInput: rawInput } = extractInterfaceContext(input);
  const normalized = cleanConversationalPrefix(rawInput).toLowerCase();

  // 1. Calendar: List Events (Today/Tomorrow/This week)
  const calendarPatterns = [
    /^(list|show|check|get|view|search)\s+(my\s+)?(events?|meetings?|appointments?|calendar|schedule)/i,
    /^(events?|meetings?|appointments?)\s+(today|tomorrow|for\s+today|for\s+tomorrow)/i,
    /^meeting(s)?\s+(today|tomorrow|this\s+week)/i,
    // "Any meetings today?", "Do I have meetings today?", "Are there events today?"
    /^(any|do\s+i\s+have|are\s+there|what('s|\s+is|\s+are)?)\s+(any\s+)?(events?|meetings?|appointments?|calendar)\s*(today|tomorrow|this\s+week)?/i,
  ];

  if (calendarPatterns.some((p) => p.test(normalized))) {
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const todayStr = today.toISOString().split('T')[0];
    const tomorrowStr = tomorrow.toISOString().split('T')[0];

    if (normalized.includes('tomorrow')) {
      return {
        name: 'list_events',
        args: { startDate: tomorrowStr, endDate: tomorrowStr },
        response: "I'll check your events for tomorrow.",
      };
    } else if (normalized.includes('this week') || normalized.includes('week')) {
      const startOfWeek = new Date(today);
      startOfWeek.setDate(today.getDate() - today.getDay());
      const endOfWeek = new Date(startOfWeek);
      endOfWeek.setDate(startOfWeek.getDate() + 6);
      return {
        name: 'list_events',
        args: {
          startDate: startOfWeek.toISOString().split('T')[0],
          endDate: endOfWeek.toISOString().split('T')[0],
        },
        response: "I'll check your events for this week.",
      };
    }
    return {
      name: 'list_events',
      args: { startDate: todayStr, endDate: todayStr },
      response: "I'll check your events for today.",
    };
  }

  // 2. Tasks: List Tasks
  const taskListPatterns = [
    /^(list|show|check|get|view)\s+(my\s+)?(tasks|todos|to-dos)/i,
    /^what\s+(tasks|todos)\s+do\s+i\s+have/i,
  ];

  if (taskListPatterns.some((p) => p.test(normalized))) {
    let status = undefined;
    if (normalized.includes('completed') || normalized.includes('done')) status = 'completed';
    if (
      normalized.includes('pending') ||
      normalized.includes('open') ||
      normalized.includes('incomplete')
    )
      status = 'pending';
    return {
      name: 'list_tasks',
      args: { status },
      response: status ? `I'll show your ${status} tasks.` : "I'll show your tasks.",
    };
  }

  // 3. Projects: List Projects
  if (/^(list|show|get|view)\s+(my\s+|all\s+)?(projects)/i.test(normalized)) {
    return { name: 'list_projects', args: {}, response: "I'll show your projects." };
  }

  // 4. Notes: List Notes
  if (/^(list|show|get|view)\s+(my\s+|all\s+)?(notes)/i.test(normalized)) {
    return { name: 'list_notes', args: {}, response: "I'll show your notes." };
  }

  // 5. Events: Filtered by status or type
  const eventFilterPatterns = [
    /^all\s+(my\s+)?(events?|meetings?|appointments?)/i,
    /^upcoming\s+(events?|meetings?|appointments?)/i,
    /^show\s+(my\s+)?(events?|meetings?)(\s+|$)/i,
  ];

  if (eventFilterPatterns.some((p) => p.test(normalized))) {
    return { name: 'list_events', args: {}, response: "I'll show all your events." };
  }

  // 6. Tasks: Filtered lists
  const taskFilterPatterns = [
    /^all\s+(my\s+)?(tasks?|todos)/i,
    /^my\s+(tasks?|todos)(\s+|$)/i,
    /^show\s+(my\s+)?(tasks?|todos)/i,
    /^what(\s+i\s+)?need(s)?\s+to\s+do/i,
    /^what('s|is)\s+on\s+my\s+plate/i,
  ];

  if (taskFilterPatterns.some((p) => p.test(normalized))) {
    let status = undefined;
    if (normalized.includes('completed') || normalized.includes('done')) status = 'completed';
    if (
      normalized.includes('pending') ||
      normalized.includes('open') ||
      normalized.includes('incomplete')
    )
      status = 'pending';
    return {
      name: 'list_tasks',
      args: { status },
      response: status ? `I'll show your ${status} tasks.` : "I'll show all your tasks.",
    };
  }

  // 7. Projects: Filtered lists
  const projectFilterPatterns = [
    /^all\s+(my\s+)?(projects?)/i,
    /^show\s+(my\s+)?(projects?)/i,
    /^what\s+(projects?|work)\s+do\s+i\s+have/i,
  ];

  if (projectFilterPatterns.some((p) => p.test(normalized))) {
    return { name: 'list_projects', args: {}, response: "I'll show all your projects." };
  }

  // 8. Calendar: What's on my calendar today/tomorrow
  const calendarTodayPatterns = [
    /^what('s|is)\s+(on\s+)?my\s+calendar(\s+today)?/i,
    /^do\s+i\s+have\s+(anything\s+)?(today|scheduled)/i,
    /^what\s+do\s+i\s+have\s+(today|scheduled)/i,
    /^my\s+(schedule|agenda)(\s+today)?/i,
  ];

  if (calendarTodayPatterns.some((p) => p.test(normalized))) {
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    return {
      name: 'list_events',
      args: { startDate: todayStr, endDate: todayStr },
      response: "I'll check what's on your calendar today.",
    };
  }

  // 9. Quick status checks
  const statusCheckPatterns = [
    /^how\s+am\s+i\s+doing(\?|\s|$)/i,
    /^what('s|is)\s+left(\s+to\s+do)?/i,
    /^what\s+do\s+i\s+have\s+(coming|up)/i,
    /^any\s+(tasks?|things?)\s+(to\s+)?do/i,
  ];

  if (statusCheckPatterns.some((p) => p.test(normalized))) {
    return {
      name: 'list_tasks',
      args: { status: 'pending' },
      response: "I'll check what you have pending.",
    };
  }

  // Everything else goes to LLM classification
  return null;
}

// ============================================================================
// CONFIRMATION / REJECTION DETECTION
// ============================================================================

/**
 * Normalise a confirmation/rejection candidate once, so the two predicates
 * below cannot drift in how they read the same user turn. Lowercases, collapses
 * whitespace, converts a curly apostrophe, and strips a trailing run of
 * sentence punctuation. Deliberately does NOT strip embedded punctuation: a
 * comma is what separates "já, en ekki eyða því" from a bare "já".
 */
function normaliseConfirmationInput(input: string): string {
  return cleanConversationalPrefix(extractInterfaceContext(input ?? '').cleanInput)
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[.!?,;:]+$/, '')
    .trim();
}

/**
 * A yes that carries a condition, a doubt or a prohibition is not an
 * unconditional confirmation. This is the guard that makes the Icelandic form
 * safe: "já, en ekki eyða því", "já kannski", "já ef …" all name a caveat, and a
 * destructive action must never be taken on those. English gets the same guard
 * — "yes, but do not delete it" was previously confirmed.
 *
 * Matched on whole words (`\b`), so "then"/"note"/"often" do not trip it.
 */
const CONDITIONAL_OR_NEGATED_YES = new RegExp(
  String.raw`\b(en|ef|ekki|kannski|bíddu|nema|heldur|samt|þegar|seinna|síðar|hvort|but|if|unless|maybe|wait|except|however|instead|don't|do\s+not|not)\b`,
  'i'
);

/**
 * Deliberate, standalone affirmative confirmations.
 *
 * Icelandic is a first-class confirmation language here — "já" is how the user
 * answers "á ég að eyða þessu?". The list is intentionally closed: an exact
 * phrase match is what makes "já kannski" (rejected by the guard above) safe
 * and prevents an unrelated sentence that merely starts with "já" from
 * authorising a write.
 */
const CONFIRM_PATTERNS: RegExp[] = [
  // English — the original vocabulary, now anchored end-to-end.
  /^(yes|yeah|yep|yup|sure|ok|okay)$/,
  /^(yes|yeah|yep|yup|ok|okay)\s+(please|thanks|takk)$/,
  /^(yes\s+)?(please\s+)?(do\s+it|go\s+ahead|proceed|run\s+it|execute|go\s+for\s+it)$/,
  /^(sounds\s+good|that\s+works|do\s+that|let's\s+(do\s+it|go))$/,
  /^(confirm|confirmed|approved)$/,
  /^(yes\s+)?please\s+proceed$/,
  // Icelandic — deliberate standalone confirmations.
  /^(já|ja|jájá)$/,
  /^já\s+já$/,
  /^já\s+takk$/,
  /^já\s+gerðu\s+það$/,
  /^(gerðu|gera)\s+það$/,
  /^staðfest(i)?(\s+það)?$/,
  /^já\s+staðfesti(\s+það)?$/,
];

/**
 * Check if user is confirming a previously proposed action.
 * Returns true for deliberate affirmative phrases like "yes", "já", "gerðu það".
 */
export function checkConfirmation(input: string): boolean {
  const clean = normaliseConfirmationInput(input);
  if (!clean) return false;
  // A conditional/negated yes is never an unconditional confirmation.
  if (CONDITIONAL_OR_NEGATED_YES.test(clean)) return false;
  return CONFIRM_PATTERNS.some((p) => p.test(clean));
}

/**
 * Cancellations, with Icelandic as a first-class language: the destructive
 * gate in `agentController` reads this to cancel a pending proposal, and a PM
 * typing "nei" or "hætta við" must be able to stop a delete as reliably as one
 * typing "no".
 */
const REJECT_PATTERNS: RegExp[] = [
  /^(no|nope|nah|cancel|stop|abort)(\s|$|[.!])/,
  /^(no|nope|nah)\s+(thanks|thank\s+you|takk)/,
  /^(don't|do\s+not|never\s*mind)(\s|$|[.!])/,
  /^(not\s+now|skip\s+it|forget\s+it|don't\s+do\s+it|do\s+not\s+do\s+it|hold\s+off)(\s|$|[.!])/,
  // Icelandic
  /^(nei|neibb)(\s|$|[.!])/,
  /^(ekki)(\s|$|[.!])/,
  /^(hætta|hættu)(\s|$|[.!])/,
  /^stopp(\s|$|[.!])/,
];

/**
 * Check if user is rejecting a previously proposed action.
 * Returns true for negative phrases like "no", "nei", "cancel", "hætta við".
 */
export function checkRejection(input: string): boolean {
  const clean = normaliseConfirmationInput(input);
  if (!clean) return false;
  return REJECT_PATTERNS.some((p) => p.test(clean));
}

// ============================================================================
// NAVIGATION INTENT
// ============================================================================

/**
 * Extra ways a destination gets asked for, beyond its `NAV_ITEMS` name.
 *
 * Keyed by href so it stays anchored to the real route. Icelandic matters here:
 * the content of this app is Icelandic and "opnaðu áhættuskrána" is how the
 * register actually gets referred to out loud.
 */
const NAV_ALIASES: Record<string, string[]> = {
  '/': ['dashboard', 'home', 'yfirlit', 'forsíða'],
  '/projects': ['project', 'verkefni', 'verkefnin'],
  '/tasks': ['task', 'to-?dos?', 'verkþættir', 'verkþátt', 'verk'],
  '/calendar': ['dagatal', 'agenda', 'schedule'],
  '/notes': ['note', 'minnispunktar', 'glósur'],
  '/notebook': ['knowledge\\s*base', 'documents', 'library', 'skjöl', 'gagnasafn'],
  '/transmittals': ['transmittal', 'sendingar', 'útsendingar'],
  '/rfis': ['rfi', 'rfis', 'rfi\\s*log', 'fyrirspurnir', 'fyrirspurnaskrá'],
  '/change-orders': ['change\\s*order', 'co\\s*log', 'breytingar', 'tilkynning(?:ar)?', 'aukaverk'],
  '/risks': ['risk', 'risk\\s*register', 'áhætta', 'áhættuskrá(?:na)?'],
  '/emails': ['email', 'mail', 'tölvupóstur', 'póstur'],
  '/procurement': ['procurement', 'tender(?:ing)?', 'útboð', 'útboðin'],
  '/coordination': ['coordination', 'samræming(?:u|una)?', 'interfaces', 'snertifletir'],
  '/submittals': ['submittal', 'efnissamþykktir'],
  '/contacts': ['contact', 'tengiliðir'],
  '/team': ['team', 'staff', 'teymi', 'starfsfólk', 'starfsmenn'],
  '/capacity': ['capacity', 'workload', 'álag', 'geta'],
  '/catchup': ['catch-?up', 'yfirferð'],
  '/playbooks': ['playbook', 'automation', 'sjálfvirkni'],
  '/activity': ['activity', 'atlas\\s*activity', 'virkni'],
  '/memory': ['memory', 'memories', 'minni'],
  '/settings': ['setting', 'preferences', 'stillingar'],
};

/** Longest-first so "risk register" wins over "risk", and "/" never shadows a real page. */
const NAV_TARGETS: Array<{ path: string; name: string; pattern: RegExp }> = NAV_ITEMS.map(
  (item) => {
    const terms = [item.name, ...(NAV_ALIASES[item.href] ?? [])]
      .map((t) => t.toLowerCase())
      // Alias entries are authored as regex fragments; a nav NAME is literal text.
      .map((t) => (NAV_ALIASES[item.href]?.includes(t) ? t : t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .map((t) => t.replace(/\s+/g, '\\s*'))
      .sort((a, b) => b.length - a.length);
    return {
      path: item.href,
      name: item.name,
      // The trailing guard is `(?!\p{L})`, not `\b`: `\b` is ASCII-only, so it
      // never fires after an Icelandic ð/á/ú and "farðu í útboð" silently failed
      // to match. The lookahead ends the term at any non-letter or end-of-input.
      pattern: new RegExp(
        `(?:go\\s+to|open|show|view|navigate\\s+to|take\\s+me\\s+to|opna(?:ðu)?|sýndu|farðu\\s+(?:á|í))\\s+(?:the\\s+|my\\s+)?(?:${terms.join('|')})(?!\\p{L})`,
        'iu'
      ),
    };
  }
).sort((a, b) => b.name.length - a.name.length);

/**
 * Navigation intent matching — returns a navigation action if matched.
 *
 * Derived from `NAV_ITEMS`, the single source of truth for navigation. The
 * previous version hand-listed seven destinations while the app had twenty-two,
 * so "open the RFI log", "show the risk register" and every other register fell
 * through to the model instead of navigating. A second hand-written route table
 * is exactly the drift `navItems.ts` was extracted to prevent.
 */
export function checkNavigationIntent(
  normalizedPrompt: string
): { path: string; response: string } | null {
  for (const { pattern, path, name } of NAV_TARGETS) {
    if (pattern.test(normalizedPrompt)) {
      return { path, response: `Navigating to ${name}...` };
    }
  }

  return null;
}

// ============================================================================
// SPECIALIZED TASKS (Direct routing to tier)
// ============================================================================

/**
 * Check for specialized tasks that need specific models
 */
export function checkSpecializedTask(
  userInput: string
): { tier: 'ocr' | 'vision'; model: string; role: string; reason: string } | null {
  const { cleanInput } = extractInterfaceContext(userInput);

  // OCR Requests
  if (/extract\s+text|read\s+this\s+pdf|ocr|from\s+image|scan/i.test(cleanInput)) {
    return {
      tier: 'ocr',
      model: MODELS.ocr,
      role: 'ocr',
      reason: 'OCR Task - Qwen3-VL Vision Model',
    };
  }

  // Vision Requests - Use qwen3-vl:4b for vision tasks
  // NOTE: Image description and analysis queries use the vision model
  if (
    /what's\s+in\s+this|describe\s+this\s+image|analyze\s+photo|look\s+at\s+this/i.test(cleanInput)
  ) {
    return {
      tier: 'vision',
      model: MODELS.vision,
      role: 'assistant',
      reason: 'Vision Task - Qwen3-VL Image Analysis',
    };
  }

  return null;
}

// ============================================================================
// DIRECT CRUD: Regex-extracted create/update commands (NO LLM needed)
// ============================================================================

export interface DirectCRUDMatch {
  action: 'CREATE_PROJECT' | 'CREATE_TASK' | 'CREATE_NOTE' | 'LINK_NOTEBOOK' | 'CREATE_EVENT' | 'SCAFFOLD_PROJECT' | 'CREATE_PROJECT_FROM_DOCUMENTS' | 'AUTONOMOUS_ADD_GOAL' | 'AUTONOMOUS_LIST_GOALS' | 'AUTONOMOUS_ENABLE';
  parameters: Record<string, any>;
}

/** Parse "12pm", "1:30pm", "13", "13:00" → "HH:MM" 24h string. Returns null if unparseable. */
function parseTimeStr(t: string): string | null {
  t = t.trim().toLowerCase();
  const pm = t.endsWith('pm');
  const am = t.endsWith('am');
  t = t.replace(/[ap]m$/, '').trim();
  const [hStr, mStr = '00'] = t.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(h) || isNaN(m)) return null;
  let hour = h;
  // If hour is already ≥ 13 it's 24h format — ignore any am/pm suffix (e.g. "13pm" → 13:00)
  if (hour < 13) {
    if (pm && hour !== 12) hour += 12;
    if (am && hour === 12) hour = 0;
  }
  if (hour > 23 || m > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Parse "today" / "tomorrow" / weekday name → "YYYY-MM-DD". */
function parseDateWord(word: string): string | null {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const w = word.toLowerCase().trim();
  let offset = 0;
  if (w === 'today') {
    offset = 0;
  } else if (w === 'tomorrow') {
    offset = 1;
  } else {
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const target = days.indexOf(w);
    if (target === -1) return null;
    offset = target - today.getDay();
    if (offset <= 0) offset += 7;
  }
  const d = new Date(today.getTime() + offset * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Check if a prompt is an unambiguous create command with an explicitly stated name.
 * Only matches when the entity name is given via "called / named / titled".
 * This avoids false positives on vague commands that genuinely need the router.
 *
 * WHY: LLM classification costs 2-3 s on CPU for every request.
 * Every "create project called X" command is deterministic — no model needed.
 */
export function checkDirectCRUD(input: string): DirectCRUDMatch | null {
  const { cleanInput } = extractInterfaceContext(input);
  const raw = cleanConversationalPrefix(cleanInput).trim();

  // ─── CREATE PROJECT ────────────────────────────────────────────────────────
  // "create (a) (new) ([category words]) project called/named/titled [name]"
  // e.g. "Create a new construction project called Hús"
  //      "Make a project called Bridge Renovation"
  //      "Start a commercial renovation project called Hafnarfjörður Site"
  // GUARD: If the message starts as an event creation command, skip project match.
  // Only triggers when the verb+noun pattern clearly indicates an event, not when
  // event words appear in project names or qualifiers.
  const isEventCreation =
    /^(?:create|add|schedule|set\s+up)\s+(?:a\s+)?(?:new\s+)?(?:meeting|event|appointment|call|session|interview)\b/i.test(
      raw
    );
  const projectMatch =
    !isEventCreation &&
    raw.match(
      /^(?:create|make|start|add)\s+(?:a\s+)?(?:new\s+)?((?:[\w]+\s+)*)project\s+(?:called|named|titled)\s+["']?(.{1,120}?)["']?\s*$/i
    );
  if (projectMatch) {
    const category = (projectMatch[1] || '').trim().toLowerCase();
    let name = projectMatch[2].trim();

    // Detect notebook/knowledge-base request in the full input before stripping
    const wantsNotebook = /\b(notebook|knowledge\s*base)\b/i.test(raw);

    // Strip suffixes that aren't part of the project name:
    // "...and create/add/make a notebook", "...with a notebook", "...and a notebook"
    name = name
      .replace(/\s+and\s+(?:create|add|make|link|set\s+up|set|include|build)\b.*/i, '')
      .trim();
    name = name
      .replace(/\s+with\s+(?:a\s+)?(?:linked\s+)?(?:notebook|knowledge\s*base).*/i, '')
      .trim();
    name = name.replace(/\s+and\s+(?:a\s+)?(?:notebook|knowledge\s*base).*/i, '').trim();

    if (name) {
      const params: Record<string, any> = { name, status: 'active' };

      // Map category words → valid project type values (same options as the UI form)
      if (category) {
        let projectType = 'general';
        if (
          /\b(construction|building|civil|site|infrastructure|renovation|architect)\b/.test(
            category
          )
        )
          projectType = 'construction';
        else if (
          /\b(software|app|application|dev|development|web|tech|it|digital|code|coding|platform|api|backend|frontend)\b/.test(
            category
          )
        )
          projectType = 'software';
        else if (
          /\b(research|study|analysis|survey|academic|science|investigation)\b/.test(category)
        )
          projectType = 'research';
        else if (
          /\b(design|ui|ux|branding|creative|graphic|visual|art|illustration)\b/.test(category)
        )
          projectType = 'design';
        params.type = projectType;
      } else {
        params.type = 'general';
      }

      if (wantsNotebook) params.createNotebook = true;
      return { action: 'CREATE_PROJECT', parameters: params };
    }
  }

  // ─── CREATE TASK ───────────────────────────────────────────────────────────
  // Handles both:
  //   "create a task called [title]"
  //   "create a task for project [name] called [title] [, priority] [deadline ...]"
  const taskForProjectMatch = raw.match(
    /^(?:create|add|make)\s+(?:a\s+)?(?:(urgent|high|medium|low)\s+priority\s+)?task\s+for\s+project\s+(.{1,80}?)\s+called\s+["']?([^"']{1,200}?)["']?\s*(?:[,.]?\s*(urgent|high|medium|low)\s+priority)?\s*$/i
  );
  if (taskForProjectMatch) {
    const priorityPrefix = (taskForProjectMatch[1] || '').toLowerCase();
    const projectName = taskForProjectMatch[2].trim();
    let title = taskForProjectMatch[3].trim();
    const prioritySuffix = (taskForProjectMatch[4] || '').toLowerCase();
    const priority = (priorityPrefix || prioritySuffix || 'medium') as
      | 'urgent'
      | 'high'
      | 'medium'
      | 'low';
    // Strip deadline-like suffixes from title — fall through to LLM only for complex deadline parsing
    const deadlineMatch = title.match(/\s+(?:deadline|due|by)\s+.*/i);
    if (deadlineMatch) title = title.slice(0, title.length - deadlineMatch[0].length).trim();
    if (title) {
      return {
        action: 'CREATE_TASK',
        parameters: { title, status: 'todo', priority, _projectName: projectName },
      };
    }
  }

  // "create/add (a) ([priority]) task called/named/titled [name] (, [priority] priority)"
  // e.g. "Create a task called Inspect foundation"
  //      "Add a high priority task called Review permit"
  //
  // The title capture EXCLUDES quote characters, so a quoted title ends at its
  // closing quote and the pattern then has to match the rest of the sentence.
  // It previously used `(.{1,200}?)`, whose lazy capture plus a trailing
  // `["']?` made the whole remainder the title:
  //
  //   "Create a task titled 'Should not exist' in either the Cloud Cert B
  //    project or the Cloud Cert C project — I have not decided which."
  //     → title: "Should not exist' in either the Cloud Cert B project or …"
  //
  // That is a junk row in the live register, created with NO model involved —
  // the 335 ms fast path, not the LLM. With the capture bounded, a sentence
  // this fast path cannot parse simply falls through to the model, where the
  // project preflight and the turn-level veto live.
  const taskMatch = raw.match(
    /^(?:create|add|make)\s+(?:a\s+)?(?:(urgent|high|medium|low)\s+priority\s+)?task\s+(?:called|named|titled)\s+["']?([^"']{1,200}?)["']?\s*(?:[,.]?\s*(urgent|high|medium|low)\s+priority)?\s*$/i
  );
  if (taskMatch) {
    const priorityPrefix = (taskMatch[1] || '').toLowerCase();
    const title = taskMatch[2].trim();
    const prioritySuffix = (taskMatch[3] || '').toLowerCase();
    const priority = (priorityPrefix || prioritySuffix || 'medium') as
      | 'urgent'
      | 'high'
      | 'medium'
      | 'low';
    // If the "title" contains description/deadline/due directives, fall through to LLM for full parsing
    if (/\b(description|deadline|due|by tomorrow|by today|dueDate)\b/i.test(title)) return null;
    if (title) {
      return { action: 'CREATE_TASK', parameters: { title, status: 'todo', priority } };
    }
  }

  // ─── CREATE NOTE ───────────────────────────────────────────────────────────
  // Patterns checked in order of specificity:
  // 1. "create a note for project [name] called [title]. [content]" — full form
  // 2. "create a note called [title] and say/with content [body]" — explicit body
  // 3. "create a note called [title]" — title only

  // Pattern 1: with project name + content after the title
  // "Create a note for project Test called Office Empty. Office is empty so..."
  const noteForProjectMatch = raw.match(
    /^(?:create|add|write|save)\s+(?:a\s+)?note\s+for\s+project\s+(.{1,80}?)\s+called\s+(.{1,120}?)(?:[.!]\s+(.{1,2000})|\s*$)/i
  );
  if (noteForProjectMatch) {
    const projectName = noteForProjectMatch[1].trim();
    const title = noteForProjectMatch[2].trim();
    // content = everything after "[title]. " or empty if not present
    const content = (noteForProjectMatch[3] || '').trim() || title;
    if (title && title.length > 1) {
      return { action: 'CREATE_NOTE', parameters: { title, content, _projectName: projectName } };
    }
  }

  // Pattern 2: title AND content split by "and say/write/with content/saying"
  const noteTitleContentMatch = raw.match(
    /^(?:create|add|write|save)\s+(?:a\s+)?note\s+(?:for\s+project\s+\S+\s+)?(?:called|named|titled)\s+["']?(.{1,80}?)["']?\s+(?:and\s+(?:say|write)(?:\s+in\s+the\s+note)?|with\s+content|saying)\s+["']?(.{1,500}?)["']?\s*$/i
  );
  if (noteTitleContentMatch) {
    const title = noteTitleContentMatch[1].trim();
    const content = noteTitleContentMatch[2].trim().replace(/^that\s+/i, '');
    if (title && content) {
      return { action: 'CREATE_NOTE', parameters: { title, content } };
    }
  }

  // Pattern 3: simple "called [name]" — content defaults to title
  const noteSimpleMatch = raw.match(
    /^(?:create|add|write|save)\s+(?:a\s+)?note\s+(?:(?:called|named|titled)\s+|[—–-]+\s*)["']?([^"'\n]{1,120}?)["']?\s*$/i
  );
  if (noteSimpleMatch) {
    const title = noteSimpleMatch[1].trim();
    if (title) {
      return { action: 'CREATE_NOTE', parameters: { title, content: title } };
    }
  }

  // ─── CREATE EVENT ──────────────────────────────────────────────────────────
  // Handles: "create/schedule a meeting called X [for/on] today/tomorrow/Monday at Hpm to Jpm"
  // Also: "set it for today at 12pm to 13pm" style suffix
  // Requires BOTH start AND end time to be parseable; date word must be recognisable.
  // If any field is ambiguous, falls through to LLM.
  const eventMatch = raw.match(
    /^(?:now\s+)?(?:create|add|schedule|set\s+up)\s+(?:a\s+)?(?:new\s+)?(?:meeting|event|appointment|call|session|interview)\s+(?:called|named|titled)\s+["']?(.{1,150}?)["']?\s+(?:and\s+set\s+it\s+for\s+|and\s+for\s+|for\s+|on\s+)?(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+at\s+(\d{1,2}(?::\d{2})?(?:\s*[ap]m)?)\s+(?:to|until|-)\s+(\d{1,2}(?::\d{2})?(?:\s*[ap]m)?)\s*$/i
  );
  if (eventMatch) {
    const title = eventMatch[1].trim();
    const dateStr = parseDateWord(eventMatch[2]);
    const startTime = parseTimeStr(eventMatch[3]);
    const endTime = parseTimeStr(eventMatch[4]);
    if (title && dateStr && startTime && endTime) {
      return {
        action: 'CREATE_EVENT',
        parameters: { title, startDate: dateStr, startTime, endDate: dateStr, endTime },
      };
    }
  }

  // ─── CREATE EVENT (simple) ───────────────────────────────────────────────
  // Matches: "create a meeting", "schedule an event" — without full time details.
  // These need the model to ask for clarification about time/title.
  // Returns a CREATE_EVENT action with default placeholder values so the model
  // doesn't need to produce a complex action block — the tool executor will prompt
  // the user for missing details.
  const simpleEventMatch = raw.match(
    /^(?:create|add|schedule|set\s+up)\s+(?:a\s+)?(?:new\s+)?(?:meeting|event|appointment|call|session|interview)\s*$/i
  );
  if (simpleEventMatch) {
    // No title or time provided — return a minimal action that the tool executor
    // can handle. The toolExecutor for create_event will show a creation form
    // or prompt for missing details.
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    return {
      action: 'CREATE_EVENT',
      parameters: {
        title: 'New Meeting',
        startDate: todayStr,
        startTime: '10:00',
        endDate: todayStr,
        endTime: '11:00',
      },
    };
  }

  // ─── CREATE EVENT (with title, no time) ────────────────────────────────────
  // Matches: "create a meeting called Team Standup", "schedule a meeting named Review"
  const titledEventMatch = raw.match(
    /^(?:create|add|schedule|set\s+up)\s+(?:a\s+)?(?:new\s+)?(?:meeting|event|appointment|call|session|interview)\s+(?:called|named|titled|about|for)\s+["']?(.{1,150}?)["']?\s*$/i
  );
  if (titledEventMatch) {
    const title = titledEventMatch[1].trim();
    if (title) {
      const today = new Date();
      const todayStr = today.toISOString().split('T')[0];
      return {
        action: 'CREATE_EVENT',
        parameters: {
          title,
          startDate: todayStr,
          startTime: '10:00',
          endDate: todayStr,
          endTime: '11:00',
        },
      };
    }
  }

  // ─── LINK NOTEBOOK TO EXISTING PROJECT ────────────────────────────────────
  // Matches: "create/add a notebook for project X"
  //          "now create a notebook for project X"
  //          "I need a notebook for project X"
  //          "add notebook to project X"
  //          "create a knowledge base for X"
  const notebookForProjectMatch = raw.match(
    /^(?:i\s+need\s+(?:a\s+)?(?:notebook|knowledge\s*base)\s+(?:created\s+)?(?:for|on)\s+(?:project\s+)?|(?:now\s+)?(?:create|add|make|set\s+up)\s+(?:a\s+)?(?:notebook|knowledge\s*base)\s+(?:for|on|to)\s+(?:project\s+)?)(.{2,80})$/i
  );
  if (notebookForProjectMatch) {
    const projectName = notebookForProjectMatch[1].trim().replace(/['"]/g, '');
    if (projectName) {
      return { action: 'LINK_NOTEBOOK', parameters: { _projectName: projectName } };
    }
  }

  // ─── SCAFFOLD PROJECT FROM DOCUMENTS ────────────────────────────────────────
  // Matches: "scaffold project", "create project from documents",
  //          "extract project from these documents", "build project from docs"
  const scaffoldPatterns = [
    /^(?:scaffold|build|extract|create)\s+(?:a\s+)?project\s+(?:from|out\s+of)\s+(?:these\s+)?(?:documents?|docs|files|pdfs)/i,
    /^(?:create|build|generate)\s+(?:a\s+)?(?:comprehensive\s+)?project\s+(?:structure|plan|schedule)\s+from\s+(?:these\s+)?(?:documents?|docs|files|pdfs)/i,
    /^scaffold\s+(?:the\s+)?project/i,
    /^extract\s+(?:the\s+)?project\s+structure/i,
  ];
  for (const pattern of scaffoldPatterns) {
    if (pattern.test(raw)) {
      // If a project name is mentioned, pass it through
      const nameMatch = raw.match(/(?:called|named|titled)\s+["']?(.{2,80}?)["']?\s*$/i);
      const params: Record<string, any> = {};
      if (nameMatch) params.name = nameMatch[1].trim();
      return { action: 'SCAFFOLD_PROJECT', parameters: params };
    }
  }

  // ─── CREATE PROJECT FROM DOCUMENTS (full orchestrated flow) ────────────────
  // Matches: "create a project called X from these documents",
  //          "set up project X from documents", "build a project from these files called X"
  const projectFromDocsPatterns = [
    /^(?:create|make|start|set\s+up)\s+(?:a\s+)?(?:new\s+)?((?:[\w]+\s+)*)project\s+(?:called|named|titled)\s+["']?(.{1,120}?)["']?\s+from\s+(?:these\s+)?(?:documents?|docs|files|pdfs)/i,
    /^(?:create|make|start|set\s+up)\s+(?:a\s+)?(?:new\s+)?project\s+from\s+(?:these\s+)?(?:documents?|docs|files|pdfs)\s+(?:called|named|titled)\s+["']?(.{1,120}?)["']?\s*$/i,
    /^from\s+(?:these\s+)?(?:documents?|docs|files|pdfs)[,\s]+(?:create|make|start|set\s+up)\s+(?:a\s+)?(?:new\s+)?project\s+(?:called|named|titled)\s+["']?(.{1,120}?)["']?\s*$/i,
  ];
  for (const pattern of projectFromDocsPatterns) {
    const match = raw.match(pattern);
    if (match) {
      // match[2] is the name in most patterns, match[1] may be category words
      const name = (match[2] || match[1] || '').trim();
      if (name && name.length > 1) {
        const params: Record<string, any> = { name };
        // Detect project type from category words
        const category = (match[1] || '').trim().toLowerCase();
        if (/\b(construction|building|civil|site|infrastructure|renovation)\b/.test(category)) {
          params.type = 'construction';
          params.templateId = 'standard-construction';
        } else if (/\b(software|app|development|tech)\b/.test(category)) {
          params.type = 'software';
        }
        return { action: 'CREATE_PROJECT_FROM_DOCUMENTS', parameters: params };
      }
    }
  }

  // ─── AUTONOMOUS AGENT PATTERNS ────────────────────────────────────────────
  // "start autonomous mode" / "let the agent handle this" / "enable autonomous agent"
  const autonomousEnablePatterns = [
    /^(?:start|enable|turn\s+on)\s+(?:the\s+)?(?:autonomous|agent|atlas)\s*(?:mode)?$/i,
    /^let\s+(?:the\s+)?agent\s+handle\s+(?:this|everything|it)/i,
    /^(?:autonomous|atlas)\s+mode/i,
  ];
  for (const pattern of autonomousEnablePatterns) {
    if (pattern.test(raw)) {
      return { action: 'AUTONOMOUS_ENABLE', parameters: {} };
    }
  }

  // "add goal: X" / "agent goal: X"
  const addGoalMatch = raw.match(
    /^(?:add|create|set)\s+(?:a\s+)?(?:agent\s+)?goal\s*[:-]?\s*(.{1,200})$/i
  );
  if (addGoalMatch) {
    return {
      action: 'AUTONOMOUS_ADD_GOAL',
      parameters: { description: addGoalMatch[1].trim() },
    };
  }

  // "what is the agent doing?" / "show agent goals"
  const listGoalPatterns = [
    /^(?:what\s+is|what('s|is))\s+(?:the\s+)?agent\s+doing/i,
    /^(?:show|list|view)\s+(?:agent\s+)?goals/i,
    /^(?:agent|autonomous)\s+status/i,
  ];
  for (const pattern of listGoalPatterns) {
    if (pattern.test(raw)) {
      return { action: 'AUTONOMOUS_LIST_GOALS', parameters: {} };
    }
  }

  return null;
}

// ============================================================================
// INTENT CLASSIFICATION (regex fast-path for CRUD operations; chat falls through to foreground model)
// ============================================================================

/**
 * Classify user intent for CRUD operations
 * Returns tier: 'tool' for CRUD operations that need parameter extraction
 * NOTE: The actual action classification (CREATE_TASK vs CREATE_PROJECT)
 * is done by LLM in agentController.ts
 */
export function classifyIntent(userInput: string): RouteDecision {
  const { interfaceContext, cleanInput: rawInput } = extractInterfaceContext(userInput);
  const cleanInput = cleanConversationalPrefix(rawInput);

  // Check for specialized tasks first
  const specialized = checkSpecializedTask(cleanInput);
  if (specialized) {
    return {
      tier: specialized.tier,
      model: specialized.model,
      role: specialized.role as RouteDecision['role'],
      reason: specialized.reason,
      estimatedSeconds: specialized.tier === 'ocr' ? 8 : specialized.tier === 'vision' ? 12 : 45,
      interfaceContext,
    };
  }

  // Route based on interface context
  if (interfaceContext === 'notebook') {
    // Notebook tasks use router model for document analysis (fast)
    return {
      tier: 'document',
      model: MODELS.router,
      role: 'assistant',
      reason: 'Notebook/Document processing - Qwen3 4B',
      estimatedSeconds: 3,
      interfaceContext,
    };
  }

  // Default: Route to tool model for CRUD operations
  return {
    tier: 'tool',
    model: MODELS.tool,
    role: 'manager',
    reason: 'CRUD operation - Qwen3 4B',
    estimatedSeconds: 2,
    interfaceContext,
  };
}
