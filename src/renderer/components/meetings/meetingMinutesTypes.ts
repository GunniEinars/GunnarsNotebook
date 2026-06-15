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

export interface MeetingMinutesData {
  subtype: 'meeting_minutes';
  language: MeetingLanguage;

  // Header
  projectNo: string;
  projectName: string;
  meetingTitle: string;   // e.g. "COORDINATION MEETING"
  meetingNo: string;      // e.g. "003"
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
  return coerceMeeting(rec.data ?? {});
}

// Coerce a stored object — fills in missing fields for forward/backward compat
export function coerceMeeting(d: any): MeetingMinutesData {
  return {
    subtype: 'meeting_minutes',
    language: d.language || 'en',
    projectNo: d.projectNo || '',
    projectName: d.projectName || '',
    meetingTitle: d.meetingTitle || '',
    meetingNo: d.meetingNo || '',
    date: d.date || new Date().toISOString().slice(0, 10),
    package: d.package || '',
    nr: d.nr || '',
    location: d.location || '',
    timeStart: d.timeStart || '',
    timeEnd: d.timeEnd || '',
    attendees: Array.isArray(d.attendees) ? d.attendees.map(coerceAttendee) : [],
    copiesTo: d.copiesTo || '',
    items: Array.isArray(d.items) ? d.items.map(coerceItem) : [],
    attachments: d.attachments || '',
    meetingEnded: d.meetingEnded || '',
    nextMeeting: d.nextMeeting || '',
    minutedBy: d.minutedBy || '',
  };
}

function coerceAttendee(a: any): MeetingAttendee {
  return {
    id: a.id || `a-${Math.random()}`,
    name: String(a.name || ''),
    company: String(a.company || ''),
    email: String(a.email || ''),
    phone: String(a.phone || ''),
    present: a.present !== false,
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

export function newEmptyMeeting(lang: MeetingLanguage = 'en'): MeetingMinutesData {
  return {
    subtype: 'meeting_minutes',
    language: lang,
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
