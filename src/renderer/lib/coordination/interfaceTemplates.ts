/**
 * Seed data for a new coordination register (confirmed by PM 2026-07-06):
 *   - Gates  = Verkís design phases (Frumhönnun → Forhönnun → Verkhönnun → Útboðsgögn), editable per project.
 *   - Matrix = the standard húsbygging cross-discipline interface set.
 * Consumers apply these once to a project; every row is editable/removable afterwards.
 */

/** Verkís design-phase gates. `sequence` sets the gate order. */
export interface GateTemplateRow {
  name: string;
  sequence: number;
}

export const DEFAULT_GATE_TEMPLATE: GateTemplateRow[] = [
  { name: 'Frumhönnun', sequence: 1 },
  { name: 'Forhönnun', sequence: 2 },
  { name: 'Verkhönnun', sequence: 3 },
  { name: 'Útboðsgögn', sequence: 4 },
];

/**
 * A standard building-design cross-discipline dependency. `gate` names the phase it is
 * typically due before (matched to a seeded gate by name at apply time).
 */
export interface InterfaceTemplateRow {
  provider: string;
  consumer: string;
  title: string;
  criticality: number; // 1–5
  gate: string;
}

export const STANDARD_BUILDING_INTERFACES: InterfaceTemplateRow[] = [
  // Arkitekt → everyone (grids / layout / space plan)
  { provider: 'Arkitekt', consumer: 'Burður', title: 'Grunnmynd, ásakerfi og hæðarkótar', criticality: 5, gate: 'Forhönnun' },
  { provider: 'Arkitekt', consumer: 'Lagnir', title: 'Rýmisáætlun, skaftar og lokaðir frágangar', criticality: 4, gate: 'Forhönnun' },
  { provider: 'Arkitekt', consumer: 'Rafmagn', title: 'Rýmisáætlun, lofthæðir og innréttingar', criticality: 4, gate: 'Forhönnun' },
  { provider: 'Arkitekt', consumer: 'Loftræsting', title: 'Loftaplan og tæknirými', criticality: 4, gate: 'Forhönnun' },
  // Burður → Lagnir / Rafmagn / Loftræsting (penetrations, sleeves, loads)
  { provider: 'Burður', consumer: 'Lagnir', title: 'Göt og hulsur í plötum og veggjum', criticality: 5, gate: 'Verkhönnun' },
  { provider: 'Burður', consumer: 'Rafmagn', title: 'Göt, hulsur og festingarálag', criticality: 4, gate: 'Verkhönnun' },
  { provider: 'Burður', consumer: 'Loftræsting', title: 'Stokkagöt og burðarþol tæknirýma', criticality: 4, gate: 'Verkhönnun' },
  // Lagnir ↔ Rafmagn (ceiling / shaft routing — the classic clash zone)
  { provider: 'Lagnir', consumer: 'Rafmagn', title: 'Leiðaleiðir í loftum og skafti — árekstrarýni', criticality: 4, gate: 'Verkhönnun' },
  { provider: 'Rafmagn', consumer: 'Lagnir', title: 'Kaplaleiðir og töfluklefar — árekstrarýni', criticality: 3, gate: 'Verkhönnun' },
  // Loftræsting ↔ Burður / Rafmagn
  { provider: 'Loftræsting', consumer: 'Burður', title: 'Stokkaleiðir og álag loftræstisamstæðna', criticality: 4, gate: 'Verkhönnun' },
  { provider: 'Loftræsting', consumer: 'Rafmagn', title: 'Aflþörf og stýringar loftræstisamstæðna', criticality: 3, gate: 'Verkhönnun' },
];

/** Distinct discipline labels referenced by the standard matrix. */
export const STANDARD_DISCIPLINES = ['Arkitekt', 'Burður', 'Lagnir', 'Rafmagn', 'Loftræsting'] as const;
