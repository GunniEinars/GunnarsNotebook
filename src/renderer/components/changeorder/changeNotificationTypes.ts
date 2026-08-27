import { formatCurrency } from '../../lib/currencyFormat';
/**
 * Types and helpers for Tilkynning um breytingu í verkefni
 * (Project Change Notification — Verkís format, based on ÍST 35:2018)
 *
 * Records are stored in the existing change_orders table.
 * The `notes` column holds the full JSON of ChangeNotificationData.
 * Filter: notes JSON has subtype === TILKYNNING_SUBTYPE.
 */

export const TILKYNNING_SUBTYPE = 'tilkynning' as const;
export type TilkynningLanguage = 'is' | 'en';

// ── Label dictionaries (IS/EN) ────────────────────────────────────────────────

export const TILKYNNING_LABELS = {
  is: {
    docTitle: 'Tilkynning um breytingu í verkefni',
    editTitle: 'Breyta tilkynningu',
    sentBasedOn: 'Sent á grundvelli',
    notificationNo: 'Tilkynning nr.',
    issueNo: 'Útgáfa nr.',
    date: 'Dagsetning',
    sectionProject: 'Verkefnisupplýsingar',
    projectName: 'Verkheiti',
    projectNo: 'Verknúmer',
    workPortion: 'Verkhluti',
    client: 'Verkkaupi',
    clientPm: 'Verkefnisstjóri verkkaupa',
    verkisPm: 'Verkefnisstjóri Verkís',
    distribution: 'Dreifing',
    sectionOverview: 'Yfirlit breytingar',
    changeTitle: 'Heiti breytingar *',
    reasonForChange: 'Forsendur breytingar',
    type: 'Tegund',
    affects: 'Áhrif á',
    sectionDescription: 'Lýsing breytingar',
    sectionCost: 'Samantekt kostnaðar',
    hoursLine: 'Tímalína',
    costLine: 'Kostnaðarlína',
    workItem: 'Verkþáttur',
    description: 'Lýsing',
    hours: 'Tímar',
    rate: 'Tímagjald (kr)',
    cost: 'Kostnaður',
    totalExVat: 'Alls án VSK:',
    vat: 'VSK %:',
    totalIncVat: 'Alls m/VSK:',
    noCostLines: 'Engar kostnaðarlínur.',
    sectionReferences: 'Tilvísanir',
    sectionImpacts: 'Áhrif',
    feeImpact: 'Áhrif á þóknun',
    scheduleImpact: 'Áhrif á framvindu',
    deliverablesImpact: 'Áhrif á afurðir',
    safetyImpact: 'Áhrif á öryggi',
    otherImpact: 'Annað',
    actionsDescription: 'Lýsing gerða',
    sectionSignature: 'Undirskrift Verkís',
    signatureName: 'Nafn og titill',
    sectionProject2: 'Verkefni',
    backBtn: '← Til baka',
    printBtn: 'Prenta',
    saveBtn: 'Vista tilkynningu',
    saveEditBtn: 'Vista breytingar',
    savingBtn: 'Vista…',
    pasteInstruction: 'Límdu inn texta úr Tilkynningarskjali (úr Word, tölvupósti eða PDF). Greiningartólið fyllir sjálfkrafa í eyðublaðið.',
    pasteLabel: 'Texti skjalsins',
    pastePlaceholder: 'Límdu hér inn texta úr tilkynningarskjali…',
    analyzeBtn: 'Greina',
    analyzingBtn: 'Greinir…',
    fillManualBtn: 'Fylla handvirkt',
    cancelBtn: 'Hætta við',
    addLine: 'Lína',
    // Print-specific
    printSentBasedOn: 'Sent á grundvelli',
    printAllHours: 'tímar alls',
    printTotalExVat: 'Alls án VSK',
    printVat: 'VSK',
    printTotalIncVat: 'Alls m/VSK',
    printSectionDesc: 'Forsendur og Lýsing',
    printDescLabel: 'Lýsing breytingar:',
    printChangeTitle: 'Heiti breytingar',
    printType: 'Tegund',
    printReason: 'Forsendur breytingar',
    printAffects: 'Breyting hefur áhrif á',
    printWorkItem: 'Verkþáttur / Lýsing',
    printHoursHeader: 'Samtals (klst)',
    printRateHeader: 'Tímagjald [kr/klst án VSK]',
    printCostHeader: 'Áætlaður kostnaður [kr]',
    printRefs: 'Tilvísanir í gögn',
    printImpacts: 'Áhrif',
    printFeeImpact: 'Áhrif á þóknun ráðgjafa',
    printScheduleImpact: 'Áhrif á framvindu/verkáætlun',
    printDeliverables: 'Áhrif á afurðir',
    printSafety: 'Áhrif á öryggi, heilsu og umhverfi',
    printOther: 'Áhrif á annað',
    printActions: 'Lýsing aðgerða',
    printSig: 'Undirskrift Verkís',
    printOnBehalf: 'F.h. Verkís',
    printDateLine: 'Dagsetning: _______________',
    printConfirmation: 'Staðfesting',
    printSignature: 'Undirritun',
    printClientResponse: 'SVAR VERKKAUPA',
    printClientNote: 'FYLLIST ÚT AF VERKEFNISSTJÓRA VERKKAUPA',
    printApproved: 'Tilkynning að hluta til eða öllu leiti samþykkt',
    printClientComments: 'Útskýringar verkkaupa: _____________________________________________________________',
    printNotApproved: 'Tilkynning ekki samþykkt',
    printOnBehalfOf: 'F.h.',
    printFooter: 'Tilkynning um breytingu í verkefni',
    printNotifNo: 'Tilkynning nr.',
    printIssue: 'Útgáfa',
    printNoCostLines: 'Engar kostnaðarlínur',
    printCostLine: 'Kostnaðarlína',
  },
  en: {
    docTitle: 'Project Change Notification',
    editTitle: 'Edit Change Notification',
    sentBasedOn: 'Sent based on',
    notificationNo: 'Notification No.',
    issueNo: 'Issue No.',
    date: 'Date',
    sectionProject: 'Project Information',
    projectName: 'Project Name',
    projectNo: 'Project No.',
    workPortion: 'Work Portion',
    client: 'Client',
    clientPm: 'Client Project Manager',
    verkisPm: 'Verkís Project Manager',
    distribution: 'Distribution',
    sectionOverview: 'Change Overview',
    changeTitle: 'Change Title *',
    reasonForChange: 'Reason for Change',
    type: 'Type',
    affects: 'Affects',
    sectionDescription: 'Change Description',
    sectionCost: 'Cost Summary',
    hoursLine: 'Hours Line',
    costLine: 'Cost Line',
    workItem: 'Work Item',
    description: 'Description',
    hours: 'Hours',
    rate: 'Rate (kr)',
    cost: 'Cost',
    totalExVat: 'Total excl. VAT:',
    vat: 'VAT %:',
    totalIncVat: 'Total incl. VAT:',
    noCostLines: 'No cost lines.',
    sectionReferences: 'References',
    sectionImpacts: 'Impacts',
    feeImpact: 'Fee Impact',
    scheduleImpact: 'Schedule Impact',
    deliverablesImpact: 'Deliverables Impact',
    safetyImpact: 'Safety Impact',
    otherImpact: 'Other',
    actionsDescription: 'Description of Actions',
    sectionSignature: 'Verkís Signature',
    signatureName: 'Name and Title',
    sectionProject2: 'Project',
    backBtn: '← Back',
    printBtn: 'Print',
    saveBtn: 'Save Notification',
    saveEditBtn: 'Save Changes',
    savingBtn: 'Saving…',
    pasteInstruction: 'Paste text from a Change Notification document (Word, email or PDF). Atlas will fill the form automatically.',
    pasteLabel: 'Document text',
    pastePlaceholder: 'Paste change notification text here…',
    analyzeBtn: 'Analyze',
    analyzingBtn: 'Analyzing…',
    fillManualBtn: 'Fill manually',
    cancelBtn: 'Cancel',
    addLine: 'Line',
    // Print-specific
    printSentBasedOn: 'Sent based on',
    printAllHours: 'hours total',
    printTotalExVat: 'Total excl. VAT',
    printVat: 'VAT',
    printTotalIncVat: 'Total incl. VAT',
    printSectionDesc: 'Background and Description',
    printDescLabel: 'Change Description:',
    printChangeTitle: 'Change Title',
    printType: 'Type',
    printReason: 'Reason for Change',
    printAffects: 'Change Affects',
    printWorkItem: 'Work Item / Description',
    printHoursHeader: 'Total (hrs)',
    printRateHeader: 'Rate [kr/hr excl. VAT]',
    printCostHeader: 'Estimated Cost [kr]',
    printRefs: 'References',
    printImpacts: 'Impacts',
    printFeeImpact: 'Fee Impact',
    printScheduleImpact: 'Schedule / Programme Impact',
    printDeliverables: 'Deliverables Impact',
    printSafety: 'Safety, Health and Environment Impact',
    printOther: 'Other Impact',
    printActions: 'Description of Actions',
    printSig: 'Verkís Signature',
    printOnBehalf: 'On behalf of Verkís',
    printDateLine: 'Date: _______________',
    printConfirmation: 'Confirmation',
    printSignature: 'Signature',
    printClientResponse: 'CLIENT RESPONSE',
    printClientNote: 'TO BE FILLED IN BY CLIENT PROJECT MANAGER',
    printApproved: 'Notification partially or fully approved',
    printClientComments: 'Client comments: _____________________________________________________________',
    printNotApproved: 'Notification not approved',
    printOnBehalfOf: 'On behalf of',
    printFooter: 'Project Change Notification',
    printNotifNo: 'Notification No.',
    printIssue: 'Issue',
    printNoCostLines: 'No cost lines',
    printCostLine: 'Cost line',
  },
} as const;

export type TilkynningLabels = typeof TILKYNNING_LABELS['en'];
export function getTilkynningLabels(lang: TilkynningLanguage | undefined): TilkynningLabels {
  return (TILKYNNING_LABELS[lang || 'is'] ?? TILKYNNING_LABELS.is) as TilkynningLabels;
}

// ── Cost line item ─────────────────────────────────────────────────────────────

export type CostLineType = 'hours' | 'cost';

export interface CostLine {
  id: string;
  lineType: CostLineType;  // 'hours' = timar×timagjald; 'cost' = direct amount
  verkþattur: string;      // Work item title
  lysing: string;          // Detailed description / sub-tasks
  timar: number;           // Hours worked (hours lines only)
  timagjald: number;       // Hourly rate excl. VAT kr/klst (hours lines only)
  kostnadur: number;       // hours: timar×timagjald (auto); cost: direct entry
}

// ── Full document data ─────────────────────────────────────────────────────────

export interface ChangeNotificationData {
  subtype: typeof TILKYNNING_SUBTYPE;
  language?: TilkynningLanguage;

  // ── Header
  verknumer: string;               // Project number
  dagsetning: string;              // YYYY-MM-DD
  verkheiti: string;               // Project name
  verkhluti: string;               // Work portion/phase
  tilkynningNr: string;            // Notification number (e.g. "30")
  utgafaNr: string;                // Issue number (default "00")
  verkkaupi: string;               // Client organisation
  verkefnisstjoriVerkkaupa: string; // Client PM name
  verkefnisstjoriVerkis: string;   // Verkís PM name [initials]
  dreifing: string;                // Distribution (e.g. "Verkís, Veitur")
  sentAGrunvelli: string;          // Sent based on (e.g. "ÍST 35:2018")

  // ── Overview
  heitiBreytingar: string;         // Change title
  forsendurBreytingar: string;     // Reason for change
  tegund: string;                  // Type (Viðbótaverk / Breytingaverk / etc.)
  ahrifA: string;                  // Affects (Þóknun / Framvindu / etc.)

  // ── Description
  lysingBreytingar: string;        // Full change description (long text)

  // ── Cost table
  linur: CostLine[];
  vskProsenta: number;             // VAT %, default 24

  // ── References
  tilvísanir: string;

  // ── Impact fields
  ahrifThokun: string;
  ahrifFramvinda: string;
  ahrifAfurdir: string;
  ahrifOryggi: string;
  ahrifAnnad: string;
  lysingAgerda: string;

  // ── Signatures
  undirskriftVerkis: string;       // Name + title (e.g. "Hallgrímur Örn Arngrímsson, verkefnistjóri")
}

// ── Computed totals ────────────────────────────────────────────────────────────

export function lineAmount(l: CostLine): number {
  if (l.lineType === 'cost') return l.kostnadur;
  return l.timar * l.timagjald;
}

export function computeTotals(data: ChangeNotificationData) {
  const allsAnVsk = data.linur.reduce((sum, l) => sum + lineAmount(l), 0);
  const vsk = Math.round(allsAnVsk * (data.vskProsenta / 100));
  const allsMVsk = allsAnVsk + vsk;
  return { allsAnVsk, vsk, allsMVsk };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

export function isTilkynning(notesJson: string): boolean {
  try {
    return JSON.parse(notesJson).subtype === TILKYNNING_SUBTYPE;
  } catch {
    return false;
  }
}

export function parseTilkynning(notesJson: string): ChangeNotificationData | null {
  try {
    const d = JSON.parse(notesJson);
    return d.subtype === TILKYNNING_SUBTYPE ? (d as ChangeNotificationData) : null;
  } catch {
    return null;
  }
}

export function formatIsk(n: number): string {
  // ICU-free: Intl.NumberFormat('is-IS') falls back to the machine locale on a
  // WebView2 with trimmed ICU data. See currencyFormat.ts.
  return formatCurrency(n);
}

export function newEmptyData(): ChangeNotificationData {
  return {
    subtype: TILKYNNING_SUBTYPE,
    language: 'is',
    verknumer: '',
    dagsetning: new Date().toISOString().slice(0, 10),
    verkheiti: '',
    verkhluti: '',
    tilkynningNr: '',
    utgafaNr: '00',
    verkkaupi: '',
    verkefnisstjoriVerkkaupa: '',
    verkefnisstjoriVerkis: '',
    dreifing: 'Verkís',
    sentAGrunvelli: 'Skilmála samnings',
    heitiBreytingar: '',
    forsendurBreytingar: 'Breyting að ósk verkkaupa',
    tegund: 'Viðbótaverk',
    ahrifA: 'Þóknun',
    lysingBreytingar: '',
    linur: [],
    vskProsenta: 24,
    tilvísanir: '',
    ahrifThokun: '',
    ahrifFramvinda: '',
    ahrifAfurdir: '',
    ahrifOryggi: '',
    ahrifAnnad: '',
    lysingAgerda: '',
    undirskriftVerkis: '',
  };
}
