/**
 * Types and helpers for Meeting Minutes (Fundargerð)
 * Verkís format FS-013-05
 *
 * Stored in the `meeting_minutes` table (schema v21) via `ipc.meetingMinutes.*`.
 * The full MeetingMinutesData object lives in the record's `data` field; a few
 * scalar fields (meetingTitle/meetingNo/meetingDate/language) are flattened out
 * server-side for queryability. Pre-v21 records were notes with
 * metadata.subtype = 'meeting_minutes' (backfilled by the v21 boot migration).
 */

import type { MeetingMinutes as MeetingMinutesRecord } from '../../lib/bindings';

export type { MeetingMinutesRecord };

export type MeetingLanguage = 'is' | 'en';

// ── Core data types ────────────────────────────────────────────────────────────

export interface MeetingAttendee {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  present: boolean;
}

export interface MeetingItem {
  id: string;
  itemNo: string;       // manually typed, e.g. "2.1.3"
  topic: string;        // section heading / short summary
  content: string;      // full detail: all bullet points, decisions, observations under this item
  actionBy: string;     // primary responsible party (for task creation)
  dateRequired: string; // YYYY-MM-DD or free text
  isNew: boolean;       // true = blue (new), false = italic (carried forward)
}

/**
 * A meeting-minute document attached to a meeting (usually the PDF minutes
 * signed by the parties). The BYTES live in the app's managed attachment
 * folder (`storedPath`); this record is the durable association between those
 * bytes and the meeting. Attachments and metadata are deliberately separate —
 * attaching a file must never move the meeting's date, status or attendees.
 *
 * Kept inside the existing `meeting_minutes.data` JSON blob so there is no new
 * table and no migration: the row already round-trips this field generically.
 */
export interface MeetingFile {
  id: string;
  /** Original file name as the user sees it. */
  name: string;
  /**
   * Absolute path inside the app's managed attachment directory. Absent on a
   * Notebook SOURCE REFERENCE: that record reuses the document's existing
   * `source_assets/` copy instead of filing a second one.
   */
  storedPath?: string;
  /** Notebook document this file references (no byte copy). */
  sourceDocumentId?: string;
  /** The Notebook asset backing the referenced document. */
  assetId?: string;
  /** How the file reached the record. Absent on a legacy copied file. */
  source?: 'notebook';
  /** Bytes, when known. */
  size?: number;
  /** Coarse kind: document | image | audio | video | file. */
  type?: string;
  /** ms epoch the file was attached. */
  addedAt?: number;
  /** Who attached it — `user` (UI) or `atlas`. */
  addedBy?: 'user' | 'atlas';
}

export interface MeetingMinutesData {
  subtype: 'meeting_minutes';
  language: MeetingLanguage;

  /**
   * The calendar event this set of minutes belongs to, when it was started from
   * one. This is the EXACT association (not the date/project heuristic the
   * panel used before): it is what lets "attach minutes to last Thursday's
   * meeting" resolve the right row even when two meetings share a date.
   * Absent on records created before this field existed — the heuristic still
   * covers those.
   */
  sourceEventId?: string;

  /**
   * The Notebook document these minutes were seeded from, when they were created
   * from an already-uploaded source. The document stays the source of truth (its
   * text and chunks are never copied here); this is a provenance reference.
   */
  sourceDocumentId?: string;

  /** Attached minute documents (PDF/Word/…). Never the meeting's own metadata. */
  files?: MeetingFile[];

  // Header
  projectNo: string;
  projectName: string;
  meetingTitle: string;   // e.g. "COORDINATION MEETING"
  meetingNo: string;      // e.g. "003"
  /**
   * True when `meetingNo` came from an UNVERIFIED source — the pasted/extracted
   * text — and not from an authoritative meeting record. A reference to a
   * previous meeting in the pasted content ("samkvæmt fundi 29. sept … fundur
   * nr. 002") can look exactly like this meeting's own number, so an extracted
   * number is surfaced for the user to confirm rather than trusted. Cleared as
   * soon as the user edits the field or an authoritative number is applied.
   */
  meetingNoUnverified?: boolean;
  date: string;           // YYYY-MM-DD
  package: string;        // e.g. "General"
  nr: string;             // e.g. "01"
  location: string;
  timeStart: string;      // e.g. "13:00"
  timeEnd: string;        // e.g. "14:30"

  // Attendees
  attendees: MeetingAttendee[];
  copiesTo: string;

  // Items
  items: MeetingItem[];

  // Footer
  attachments: string;
  meetingEnded: string;
  nextMeeting: string;
  minutedBy: string;
}

// ── Label dictionaries ─────────────────────────────────────────────────────────

export const MEETING_LABELS = {
  is: {
    // Document
    docTitle: 'Fundargerð',
    docRef: 'FS-013-05',
    // Header fields
    projectNo: 'Verkefnisnúmer',
    projectName: 'Verkefni',
    meetingTitle: 'Heiti fundar',
    meetingNo: 'Fundarnúmer',
    date: 'Dagsetning',
    package: 'Pakki',
    nr: 'Nr.',
    location: 'Staðsetning',
    meetingTime: 'Fundartími',
    from: 'frá',
    to: 'til',
    // Attendees
    attendeesHeader: 'BOÐAÐIR / VIÐSTADDIR',
    name: 'Nafn',
    company: 'Fyrirtæki',
    email: 'Tölvupóstur',
    phone: 'Sími',
    present: 'Mætt',
    yes: 'Já',
    no: 'Nei',
    copiesTo: 'Afrit til',
    // Legend
    legend: 'Nýr texti með bláum lit. Texti frá fyrri fundargerð með svörtum skáletu.',
    // Items table
    itemNo: 'LIÐAR',
    topicConclusion: 'UMRÆÐUEFNI / NIÐURSTAÐA',
    actionBy: 'ÁBYRGÐARAÐILI',
    dateRequired: 'SKILADAGUR',
    // Footer
    attachments: 'Fylgiskjöl',
    meetingEnded: 'Fundi lauk',
    nextMeeting: 'Næsti fundur',
    minutedBy: 'Fundarritari',
    name2: 'Nafn',
    newBadge: 'Nýtt',
    carriedBadge: 'Flutt',
    // Form UI
    formTitle: 'Fundargerð — Verkís',
    formEditTitle: 'Breyta fundargerð',
    sectionHeader: 'Fundarupplýsingar',
    sectionAttendees: 'Þátttakendur',
    sectionItems: 'Fundarliðir',
    sectionFooter: 'Lok fundar',
    pasteInstruction: 'Límdu inn texta úr fundargerð (Word, PDF eða tölvupóstur). Atlas fyllir sjálfkrafa í eyðublaðið.',
    pasteLabel: 'Texti fundargerðar',
    pastePlaceholder: 'Límdu hér inn texta úr fundargerð…',
    analyzeBtn: 'Greina',
    analyzingBtn: 'Greinir…',
    analyzingParts: 'Greini hluta {{done}}/{{total}}…',
    multipartNote: 'Textinn er langur — greining fer fram í {{total}} hlutum (nokkrar AI-fyrirspurnir). Ekkert er vistað fyrr en þú yfirferð og staðfestir.',
    cancelAnalysisBtn: 'Hætta við greiningu',
    fillManualBtn: 'Fylla handvirkt',
    loadPrevBtn: 'Sækja af síðasta fundi',
    loadPrevDesc: 'Atlas sækir ólokin málefni af síðasta fundi og fyller inn.',
    loadingPrev: 'Sæki síðasta fund…',
    noPrevMeeting: 'Engin fyrri fundargerð fannst fyrir þetta verkefni.',
    blankBtn: 'Autt eyðublað',
    chooseTitle: 'Hvernig viltu hefja fundargerðina?',
    backBtn: '← Til baka',
    printBtn: 'Prenta',
    saveBtn: 'Vista fundargerð',
    saveEditBtn: 'Vista breytingar',
    savingBtn: 'Vista…',
    atlasBtn: 'Atlas greining',
    cancelBtn: 'Hætta við',
    addAttendeeBtn: 'Bæta við þátttakanda',
    addItemBtn: 'Bæta við lið',
    isNewLabel: 'Nýtt',
    isCarriedLabel: 'Flutt',
    presentLabel: 'Mætt',
    absentLabel: 'Fjarverandi',
  },
  en: {
    // Document
    docTitle: 'Minutes of Meeting',
    docRef: 'FS-013-05',
    // Header fields
    projectNo: 'Project No.',
    projectName: 'Project',
    meetingTitle: 'Meeting Title',
    meetingNo: 'Meeting No.',
    date: 'Date',
    package: 'Package',
    nr: 'NR.',
    location: 'Location',
    meetingTime: 'Meeting Time',
    from: 'from',
    to: 'to',
    // Attendees
    attendeesHeader: 'PERSONS CALLED',
    name: 'Name',
    company: 'Company',
    email: 'E-Mail',
    phone: 'Phone',
    present: 'Present',
    yes: 'Yes',
    no: 'No',
    copiesTo: 'Copies to',
    // Legend
    legend: 'New text in blue colour. Text from earlier meeting in black "Italic" font.',
    // Items table
    itemNo: 'ITEM NO',
    topicConclusion: 'TOPIC / CONCLUSION',
    actionBy: 'ACTION BY',
    dateRequired: 'DATE REQUIRED',
    // Footer
    attachments: 'Attachment',
    meetingEnded: 'Meeting ended',
    nextMeeting: 'Next meeting',
    minutedBy: 'Minuted by',
    name2: 'Name',
    newBadge: 'New',
    carriedBadge: 'Carried',
    // Form UI
    formTitle: 'Meeting Minutes — Verkís',
    formEditTitle: 'Edit Meeting Minutes',
    sectionHeader: 'Meeting Information',
    sectionAttendees: 'Attendees',
    sectionItems: 'Agenda Items',
    sectionFooter: 'Meeting Close',
    pasteInstruction: 'Paste text from existing meeting minutes (Word, PDF or email). Atlas will fill the form automatically.',
    pasteLabel: 'Minutes text',
    pastePlaceholder: 'Paste meeting minutes text here…',
    analyzeBtn: 'Analyze',
    analyzingBtn: 'Analyzing…',
    analyzingParts: 'Analysing part {{done}}/{{total}}…',
    multipartNote: 'This text is long — analysis runs in {{total}} parts (several AI requests). Nothing is saved until you review and confirm the draft.',
    cancelAnalysisBtn: 'Cancel analysis',
    fillManualBtn: 'Fill manually',
    loadPrevBtn: 'Load from previous meeting',
    loadPrevDesc: 'Atlas loads all unresolved items from the last meeting and pre-populates the form.',
    loadingPrev: 'Loading previous meeting…',
    noPrevMeeting: 'No previous meeting minutes found for this project.',
    blankBtn: 'Blank form',
    chooseTitle: 'How do you want to start?',
    backBtn: '← Back',
    printBtn: 'Print',
    saveBtn: 'Save Minutes',
    saveEditBtn: 'Save Changes',
    savingBtn: 'Saving…',
    atlasBtn: 'Atlas Analysis',
    cancelBtn: 'Cancel',
    addAttendeeBtn: 'Add Attendee',
    addItemBtn: 'Add Item',
    isNewLabel: 'New',
    isCarriedLabel: 'Carried',
    presentLabel: 'Present',
    absentLabel: 'Absent',
  },
} as const;

export type MeetingLabels = typeof MEETING_LABELS['en'];

export function getMeetingLabels(lang: MeetingLanguage): MeetingLabels {
  return (MEETING_LABELS[lang] ?? MEETING_LABELS.en) as MeetingLabels;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

export function isMeetingMinutes(metadataJson: string): boolean {
  try { return JSON.parse(metadataJson).subtype === 'meeting_minutes'; } catch { return false; }
}

export function parseMeetingMinutes(metadataJson: string): MeetingMinutesData | null {
  try {
    const d = JSON.parse(metadataJson);
    return d.subtype === 'meeting_minutes' ? coerceMeeting(d) : null;
  } catch { return null; }
}

/** Coerce a v21 `meeting_minutes` table record's `data` field into MeetingMinutesData. */
export function recordToMeeting(rec: MeetingMinutesRecord): MeetingMinutesData {
  const data = coerceMeeting(rec.data ?? {});
  // The row's own `title` and flattened `meeting_date` are the queryable truth;
  // a record whose blob predates the canonical shape (`create_meeting_minutes`
  // used to store a different blob — see coerceMeeting) still renders with a
  // title and a date rather than an empty header.
  if (!data.meetingTitle && rec.title) data.meetingTitle = rec.title;
  if (!data.date && rec.meetingDate) {
    const iso = isoDay(rec.meetingDate);
    if (iso) data.date = iso;
  }
  return data;
}

/** A date value (ISO day, ms epoch or parseable string) → `YYYY-MM-DD`, or ''. */
function isoDay(value: any): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? new Date(value).toISOString().slice(0, 10) : '';
  }
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10)) && s.length >= 10) return s.slice(0, 10);
  const t = new Date(s).getTime();
  return Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
}

// Coerce a stored object — fills in missing fields for forward/backward compat.
//
// Two historical blob shapes are read, not migrated. Records written by the
// MEETING-MINUTES DIALOG carry `date`/`meetingTitle`/`attendees[]` objects and
// `items[]`. Records written by the OLD `create_meeting_minutes` handler carried
// `meetingDate` (ms epoch), `attendees` as strings, and `decisions`/`actionItems`
// arrays — and were double-encoded, so they are read here field by field rather
// than discarded. Reading them is the whole fix for "legacy records remain
// compatible"; there is no destructive migration.
export function coerceMeeting(d: any): MeetingMinutesData {
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { d = {}; }
  }
  if (!d || typeof d !== 'object') d = {};
  const legacyItems =
    Array.isArray(d.items) && d.items.length > 0
      ? null
      : [
          ...(Array.isArray(d.decisions)
            ? d.decisions.map((x: any, i: number) => ({
                id: `i-d${i}`, itemNo: '', topic: '', content: String(x), actionBy: '', dateRequired: '', isNew: true,
              }))
            : []),
          ...(Array.isArray(d.actionItems)
            ? d.actionItems.map((x: any, i: number) => ({
                id: `i-a${i}`, itemNo: '',
                topic: typeof x === 'string' ? x : String(x?.text ?? ''),
                content: '', actionBy: '', dateRequired: '', isNew: true,
              }))
            : []),
        ];
  return {
    subtype: 'meeting_minutes',
    language: d.language || 'en',
    sourceEventId: typeof d.sourceEventId === 'string' && d.sourceEventId ? d.sourceEventId : undefined,
    sourceDocumentId:
      typeof d.sourceDocumentId === 'string' && d.sourceDocumentId ? d.sourceDocumentId : undefined,
    files: Array.isArray(d.files) ? d.files.map(coerceFile).filter(Boolean) as MeetingFile[] : [],
    projectNo: d.projectNo || '',
    projectName: d.projectName || '',
    meetingTitle: d.meetingTitle || '',
    meetingNo: d.meetingNo || '',
    meetingNoUnverified: d.meetingNoUnverified === true,
    date: d.date || isoDay(d.meetingDate) || new Date().toISOString().slice(0, 10),
    package: d.package || '',
    nr: d.nr || '',
    location: d.location || '',
    timeStart: d.timeStart || '',
    timeEnd: d.timeEnd || '',
    attendees: Array.isArray(d.attendees)
      ? d.attendees.map((a: any, i: number) => coerceAttendee(a, i))
      : [],
    copiesTo: d.copiesTo || '',
    items: legacyItems ?? (Array.isArray(d.items) ? d.items.map(coerceItem) : []),
    attachments: d.attachments || '',
    meetingEnded: d.meetingEnded || '',
    nextMeeting: d.nextMeeting || '',
    minutedBy: d.minutedBy || '',
  };
}

function coerceAttendee(a: any, index: number): MeetingAttendee {
  // The legacy shape stored attendee NAMES as plain strings.
  if (typeof a === 'string') {
    return { id: `a-${index}`, name: a, company: '', email: '', phone: '', present: true };
  }
  return {
    id: a?.id || `a-${index}`,
    name: String(a?.name || ''),
    company: String(a?.company || ''),
    email: String(a?.email || ''),
    phone: String(a?.phone || ''),
    present: a?.present !== false,
  };
}

function coerceItem(i: any): MeetingItem {
  return {
    id: i.id || `i-${Math.random()}`,
    itemNo: String(i.itemNo || ''),
    topic: String(i.topic || ''),
    content: String(i.content || ''),
    actionBy: String(i.actionBy || ''),
    dateRequired: String(i.dateRequired || ''),
    isNew: i.isNew !== false,
  };
}

/**
 * Coerce one stored attachment record. A record is usable when it has a copied
 * `storedPath` (legacy) OR a Notebook `sourceDocumentId` reference (no copy).
 */
function coerceFile(f: any): MeetingFile | null {
  if (!f || typeof f !== 'object') return null;
  const storedPath = typeof f.storedPath === 'string' && f.storedPath ? f.storedPath : undefined;
  const sourceDocumentId =
    typeof f.sourceDocumentId === 'string' && f.sourceDocumentId ? f.sourceDocumentId : undefined;
  if (!storedPath && !sourceDocumentId) return null;
  return {
    id: typeof f.id === 'string' && f.id ? f.id : `f-${Math.random().toString(36).slice(2)}`,
    name: String(f.name || 'Document'),
    ...(storedPath ? { storedPath } : {}),
    ...(sourceDocumentId
      ? {
          sourceDocumentId,
          assetId: typeof f.assetId === 'string' && f.assetId ? f.assetId : undefined,
          source: 'notebook' as const,
        }
      : {}),
    size: typeof f.size === 'number' ? f.size : undefined,
    type: typeof f.type === 'string' ? f.type : undefined,
    addedAt: typeof f.addedAt === 'number' ? f.addedAt : undefined,
    addedBy: f.addedBy === 'atlas' ? 'atlas' : f.addedBy === 'user' ? 'user' : undefined,
  };
}

export function newEmptyMeeting(lang: MeetingLanguage = 'en'): MeetingMinutesData {
  return {
    subtype: 'meeting_minutes',
    language: lang,
    files: [],
    projectNo: '',
    projectName: '',
    meetingTitle: lang === 'is' ? 'SAMRÆÐINGAFUNDUR' : 'COORDINATION MEETING',
    meetingNo: '',
    date: new Date().toISOString().slice(0, 10),
    package: lang === 'is' ? 'Almennt' : 'General',
    nr: '01',
    location: '',
    timeStart: '',
    timeEnd: '',
    attendees: [],
    copiesTo: lang === 'is' ? 'Boðaðir' : 'Persons called',
    items: [],
    attachments: '',
    meetingEnded: '',
    nextMeeting: '',
    minutedBy: '',
  };
}

export function meetingNoteTitle(data: MeetingMinutesData): string {
  const no = data.meetingNo ? ` ${data.meetingNo}` : '';
  const proj = data.projectName || data.projectNo;
  return `${data.meetingTitle}${no}${proj ? ` — ${proj}` : ''}${data.date ? ` (${data.date})` : ''}`;
}

export function meetingNoteSummary(data: MeetingMinutesData): string {
  const itemLines = data.items.map(i => {
    const head = `• ${i.itemNo} ${i.topic.slice(0, 80)}${i.actionBy ? ` [${i.actionBy}]` : ''}`;
    const detail = i.content?.trim() ? `  ${i.content.slice(0, 200)}` : '';
    return detail ? `${head}\n${detail}` : head;
  });
  return [
    `Meeting: ${data.meetingTitle} No.${data.meetingNo}`,
    `Date: ${data.date} | Location: ${data.location}`,
    `Attendees: ${data.attendees.filter(a => a.present).map(a => a.name).join(', ')}`,
    itemLines.length ? `\nItems:\n${itemLines.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}
