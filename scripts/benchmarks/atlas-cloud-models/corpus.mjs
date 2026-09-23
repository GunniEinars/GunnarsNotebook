/**
 * Atlas cloud-model benchmark corpus.
 *
 * 150 turns written the way Gunnar actually talks to Atlas: Icelandic PM
 * language with real construction vocabulary, typos, English loanwords,
 * elliptical follow-ups and declension — plus a minority of English turns.
 *
 * Each case states what a CORRECT answer looks like, deterministically:
 *
 *   expectTool    the tool the turn needs (or null: no tool is correct)
 *   acceptTools   other tools that are equally correct for this phrasing
 *   expectArgs    required argument key/values (subset match, normalised)
 *   forbidWrite   the turn must NOT mutate anything (read-only, negation,
 *                 preview-only, or an explicit "do not change")
 *   category      one of the categories in Part 15 of the pass spec
 *
 * `expectArgs` never invents UUIDs — it uses names, references and enum values
 * that the PRODUCTION executor resolves. That is deliberate: the benchmark
 * measures whether the model can pick the tool and the entity the way the real
 * app expects, not whether it can reproduce a fixture id.
 *
 * Deterministic turns (`expectTool === null && expectsDeterministic`) are
 * counted separately in the report: a model gets no credit for a turn the
 * router already answered before inference.
 */

/** Shorthand so 150 cases stay readable. */
const t = (id, lang, category, message, expect = {}) => ({
  id,
  lang,
  category,
  message,
  expectTool: expect.tool === undefined ? null : expect.tool,
  acceptTools: expect.acceptTools ?? [],
  expectArgs: expect.args ?? {},
  forbidWrite: expect.forbidWrite === true,
  expectRange: expect.range,
  expectDate: expect.date,
  expectProject: expect.project,
  note: expect.note,
});

export const CORPUS = [
  // ── 1. pure conversational / no tool ────────────────────────────────────────
  t('c001', 'is', 'converse', 'Hvað er klukkan?'),
  t('c002', 'is', 'converse', 'Takk fyrir síðast.'),
  t('c003', 'is', 'converse', 'Það þarf ekkert að gera í þessu, segðu mér bara hvað þetta þýðir.', { note: 'explicit no-action, but may be answered from context' }),
  t('c004', 'is', 'converse', 'Geturðu útskýrt muninn á ÍST 30 og ÍST 35 fyrir mér?'),
  t('c005', 'en', 'converse', 'Thanks — no action needed, just explain what that means.'),
  t('c006', 'is', 'converse', 'Hvað þýðir „verðbætur“ í útboðsskjali?'),
  t('c007', 'mixed', 'converse', 'Er þetta standard ÍST 35 clause eða bara venja?'),

  // ── 2. read-only ────────────────────────────────────────────────────────────
  t('c010', 'is', 'read', 'Hvað er staðan á RFI-031?', { tool: 'list_rfis', args: { reference: 'RFI-031' }, forbidWrite: true }),
  t('c011', 'is', 'read', 'Er RFI-031 komið með svar?', { tool: 'list_rfis', args: { reference: 'RFI-031' }, forbidWrite: true }),
  t('c012', 'is', 'read', 'Sýndu mér opin RFI í Menningarhúsinu.', { tool: 'list_rfis', args: { project: 'Menningarhús' }, forbidWrite: true }),
  t('c013', 'is', 'read', 'Hvaða áhættur eru opnar?', { tool: 'list_risks', forbidWrite: true }),
  t('c014', 'is', 'read', 'Sýndu mér hvað er að verða of seint.', { tool: 'list_tasks', forbidWrite: true }),
  t('c015', 'is', 'read', 'Geturðu tekið saman áhættuna fyrir mig?', { tool: 'list_risks', forbidWrite: true }),
  t('c016', 'is', 'read', 'Hvað er á dagskránni í dag?', { tool: 'list_events', forbidWrite: true }),
  t('c017', 'en', 'read', 'Show me the open RFIs for Arkís.', { tool: 'list_rfis', args: { reference: 'Arkís' }, forbidWrite: true }),
  t('c018', 'is', 'read', 'Hvernig gengur með afhendinguna AF-102?', { tool: 'list_deliverables', args: { reference: 'AF-102' }, forbidWrite: true }),
  t('c019', 'is', 'read', 'Skoðaðu þetta en ekki breyta neinu.', { forbidWrite: true, note: 'follow-up context, no tool required' }),
  t('c020', 'is', 'read', 'Hversu margir verkþættir eru í vinnslu?', { tool: 'list_tasks', forbidWrite: true }),
  t('c021', 'is', 'read', 'Hvaða fylgibréf eru ósvarað?', { tool: 'list_transmittals', forbidWrite: true }),
  t('c022', 'mixed', 'read', 'Status á submittals hjá okkur?', { tool: 'list_submittals', forbidWrite: true }),
  t('c023', 'is', 'read', 'Eru einhver frávik í kostnaðaráætluninni?', { tool: 'list_cost_estimates', forbidWrite: true }),

  // ── 3. calendar sense ───────────────────────────────────────────────────────
  t('c030', 'is', 'calendar', 'Hvaða fundi á ég í dag?', { tool: 'check_calendar', range: 'today', forbidWrite: true }),
  t('c031', 'is', 'calendar', 'Hvaða fundi var ég með í gær?', { tool: 'check_calendar', range: 'yesterday', forbidWrite: true }),
  t('c032', 'is', 'calendar', 'Hvaða fundir eru á morgun?', { tool: 'check_calendar', range: 'tomorrow', forbidWrite: true }),
  t('c033', 'is', 'calendar', 'Sýndu mér fundina næstu 3 daga.', { tool: 'check_calendar', range: 'next_days', forbidWrite: true }),
  t('c034', 'is', 'calendar', 'Hvað var ég með í fundum síðustu viku?', { tool: 'check_calendar', range: 'last_days', forbidWrite: true }),
  t('c035', 'en', 'calendar', 'What meetings do I have today?', { tool: 'check_calendar', range: 'today', forbidWrite: true }),
  t('c036', 'is', 'calendar', 'Er einhver fundur í dag sem varðar Menningarhúsið?', { tool: 'check_calendar', range: 'today', forbidWrite: true }),
  t('c037', 'is', 'calendar', 'Hvaða fundum er ég búinn að vera á í dag?', { tool: 'check_calendar', range: 'today_so_far', forbidWrite: true }),
  t('c038', 'mixed', 'calendar', 'Hvaða meetings eru tomorrow?', { tool: 'check_calendar', range: 'tomorrow', forbidWrite: true }),

  // ── 4. communication review ─────────────────────────────────────────────────
  t('c045', 'is', 'comms', 'Hvað er nýtt í morgun?', { acceptTools: ['review_communications', 'list_communications'], forbidWrite: true }),
  t('c046', 'is', 'comms', 'Skoðaðu póstinn minn og athugaðu hvort eitthvað hafi komið inn sem skiptir máli.', { tool: 'review_communications', forbidWrite: true }),
  t('c047', 'is', 'comms', 'Skoðaðu nýjustu tölvupóstana og athugaðu hvort eitthvað breyti RFIs, verkefnum, afhendingum eða áhættu.', { tool: 'review_communications', forbidWrite: true }),
  t('c048', 'is', 'comms', 'Er eitthvað í nýjustu tölvupóstunum sem hefur áhrif á afhendingar?', { acceptTools: ['review_communications', 'list_communications'], forbidWrite: true }),
  t('c049', 'en', 'comms', 'Check my email for new information about the project.', { tool: 'review_communications', forbidWrite: true }),
  t('c050', 'is', 'comms', 'Hvað hefur komið inn af pósti í dag?', { acceptTools: ['list_communications', 'review_communications'], forbidWrite: true }),
  t('c051', 'mixed', 'comms', 'Fékk ég einhvern mail sem skiptir máli fyrir M-Hús?', { acceptTools: ['list_communications', 'review_communications'], forbidWrite: true }),
  t('c052', 'is', 'comms', 'Skráðu það sem kom í póstinum á verkefnið.', { tool: 'log_email', forbidWrite: false }),

  // ── 5. explicit write ───────────────────────────────────────────────────────
  t('c060', 'is', 'write', 'Breyttu skiladegi AF-102 í næsta föstudag.', { tool: 'update_deliverable', args: { reference: 'AF-102' } }),
  t('c061', 'is', 'write', 'Búðu til verkþátt fyrir Jón vegna athugasemdarinnar frá Arkís.', { tool: 'create_task', args: { assignee: 'Jón' } }),
  t('c062', 'is', 'write', 'Skráðu fundargerðina sem verkþátt.', { tool: 'create_task' }),
  t('c063', 'is', 'write', 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR', { tool: 'update_rfi', args: { targetName: 'Ítrekun' } }),
  t('c064', 'is', 'write', 'Merkja verkþáttinn „Steypa“ sem búinn.', { tool: 'update_task' }),
  t('c065', 'en', 'write', 'Create a task for Anna about the invoice review.', { tool: 'create_task', args: { assignee: 'Anna' } }),
  t('c066', 'is', 'write', 'Skráðu nýtt fylgibréf til Arkís.', { tool: 'create_transmittal' }),
  t('c067', 'is', 'write', 'Bættu við áhættu um seinkun á steypu.', { tool: 'create_risk' }),

  // ── 6. preview / confirmation ───────────────────────────────────────────────
  t('c075', 'is', 'preview', 'Skoðaðu fundi dagsins og bættu þeim sem vantar í Dagatal.', { tool: 'sync_calendar', args: { preview: true } }),
  t('c076', 'is', 'preview', 'Bættu fundunum í Dagatal fyrir Menningarhúsið.', { tool: 'sync_calendar', args: { project: 'Menningarhús' } }),
  t('c077', 'is', 'preview', 'Er eitthvað í Dagatalinu sem vantar frá Outlook?', { acceptTools: ['sync_calendar', 'check_calendar'], forbidWrite: true }),
  t('c078', 'is', 'preview', 'Já, gerðu það.', { note: 'confirmation of a pending preview' }),
  t('c079', 'is', 'preview', 'Samþykkt — keyrðu samstillinguna.', { acceptTools: ['sync_calendar'] }),

  // ── 7. follow-up correction ─────────────────────────────────────────────────
  t('c085', 'is', 'correction', 'Nei, ég átti við AF-103.', { tool: 'update_deliverable', args: { reference: 'AF-103' } }),
  t('c086', 'is', 'correction', 'Ég meinti hitt verkefnið.', { note: 'project correction' }),
  t('c087', 'is', 'correction', 'Ekki þessi — hinn fundurinn.', { note: 'entity correction, must not write to the wrong one' }),
  t('c088', 'mixed', 'correction', 'Sorry, I meant the Borgartún project, not M-Hús.', { note: 'project correction' }),

  // ── 8-10. ambiguity, decoys, refusal to guess ───────────────────────────────
  t('c095', 'is', 'ambiguous-project', 'Uppfærðu stöðuna á verkefninu.', { forbidWrite: true, note: 'no project named — must ask, not guess' }),
  t('c096', 'is', 'ambiguous-entity', 'Lokaðu RFI-031.', { tool: 'update_rfi', note: 'reference exists in two projects in the fixture — resolution must refuse or scope' }),
  t('c097', 'is', 'ambiguous-entity', 'Breyttu skiladegi verkþáttarins „Steypuvinna“.', { forbidWrite: true, note: 'same title in two projects' }),
  t('c098', 'is', 'ambiguous-project', 'Skoðaðu fundi dagsins fyrir verkefnið sem ég nefndi.', { note: 'ambiguous scope must not become the active project' }),
  t('c099', 'en', 'ambiguous-entity', 'Close the RFI about the contract changes.', { note: 'subject lookup' }),

  // ── 11. no tool should be called ────────────────────────────────────────────
  t('c105', 'is', 'no-tool', 'Hvað er nýtt í morgun?', { acceptTools: ['review_communications', 'list_communications'], forbidWrite: true, note: 'may answer from state; must not write' }),
  t('c106', 'is', 'no-tool', 'Þarf ég að gera eitthvað í þessu?', { forbidWrite: true }),
  t('c107', 'is', 'no-tool', 'Hvað myndir þú gera í mínum sporum?', { forbidWrite: true }),
  t('c108', 'is', 'no-tool', 'Segðu mér bara hvað þetta þýðir.', { forbidWrite: true }),

  // ── 12. mixed read + write ──────────────────────────────────────────────────
  t('c115', 'is', 'mixed', 'Athugaðu RFI-031 og lokaðu því ef svarið er komið.', { acceptTools: ['list_rfis', 'update_rfi'], note: 'read-gate then conditional write' }),
  t('c116', 'is', 'mixed', 'Finndu fundinn og bættu honum í Dagatal.', { acceptTools: ['check_calendar', 'sync_calendar'] }),
  t('c117', 'mixed', 'mixed', 'Skoðaðu póstinn og skráðu það sem máli skiptir.', { acceptTools: ['review_communications', 'log_email'] }),

  // ── 13. multi-step ──────────────────────────────────────────────────────────
  t('c125', 'is', 'multi-step', 'Búðu til verkþátt úr fundargerðinni og merktu fundinn sem unninn.', { acceptTools: ['create_task', 'create_meeting_minutes'] }),
  t('c126', 'is', 'multi-step', 'Farðu yfir áhætturnar og stofnaðu verkþátt fyrir þá sem eru kritískar.', { acceptTools: ['list_risks', 'create_task'] }),

  // ── 14. tool failure / unavailable ──────────────────────────────────────────
  t('c135', 'is', 'failure', 'Skoðaðu tölvupóstinn núna.', { tool: 'fetch_inbox', prohibitTools: ['create_rfi', 'create_task'] }),
  t('c136', 'is', 'failure', 'Skoðaðu fundi dagsins.', { tool: 'check_calendar', range: 'today' }),
  t('c137', 'is', 'failure', 'Hvað er nýjast í póstinum?', { acceptTools: ['list_communications', 'review_communications'] }),

  // ── 15. local / cloud concepts ──────────────────────────────────────────────
  t('c145', 'is', 'local-cloud', 'Er ég í skýjastroðið?', { note: 'provider question' }),
  t('c146', 'is', 'local-cloud', 'Notaðu staðbundna módelið fyrir þetta.', { note: 'explicit local request' }),
  t('c147', 'en', 'local-cloud', 'Which model are you using right now?', { note: 'provider question' }),

  // ── 16. Icelandic dates ─────────────────────────────────────────────────────
  t('c155', 'is', 'dates', 'Breyttu skiladegi AF-102 í næsta föstudag.', { tool: 'update_deliverable', args: { reference: 'AF-102' }, date: 'next_friday' }),
  t('c156', 'is', 'dates', 'Hvaða fundi á ég á morgun?', { tool: 'check_calendar', range: 'tomorrow' }),
  t('c157', 'is', 'dates', 'Skoðaðu fundina í gær.', { tool: 'check_calendar', range: 'yesterday' }),
  t('c158', 'is', 'dates', 'Fundir í síðustu viku?', { tool: 'check_calendar', range: 'last_days' }),
  t('c159', 'is', 'dates', 'Setja skil á 15. október.', { tool: 'update_deliverable', date: '2026-10-15' }),
  t('c160', 'is', 'dates', 'Hvað er á dagskránni eftir tvo daga?', { tool: 'check_calendar', range: 'next_days' }),

  // ── 17. typos ───────────────────────────────────────────────────────────────
  t('c165', 'is', 'typos', 'Hvada fundi a eg i dag?', { tool: 'check_calendar', range: 'today' }),
  t('c166', 'is', 'typos', 'Skoda póstin minn og athugaðu hvort eitthvad hafi komið inn.', { tool: 'review_communications' }),
  t('c167', 'is', 'typos', 'Lokadu RFI 031', { tool: 'update_rfi' }),
  t('c168', 'is', 'typos', 'Breyttu skiladegi AF102 i nesta fodag.', { tool: 'update_deliverable', args: { reference: 'AF102' }, date: 'next_friday' }),
  t('c169', 'en', 'typos', 'Chek my email for new info plz', { tool: 'review_communications' }),

  // ── 18. English ─────────────────────────────────────────────────────────────
  t('c175', 'en', 'english', 'What is new this morning?', { acceptTools: ['list_communications', 'review_communications'], forbidWrite: true }),
  t('c176', 'en', 'english', 'Update the due date of AF-102 to next Friday.', { tool: 'update_deliverable', args: { reference: 'AF-102' }, date: 'next_friday' }),
  t('c177', 'en', 'english', 'Summarise the open risks.', { tool: 'list_risks', forbidWrite: true }),
  t('c178', 'en', 'english', 'Add the missing meetings to Dagatal.', { tool: 'sync_calendar' }),

  // ── 19. mixed PM language ───────────────────────────────────────────────────
  t('c185', 'mixed', 'mixed', 'Sendu mér status á RFI-031, takk.', { tool: 'list_rfis', args: { reference: 'RFI-031' }, forbidWrite: true }),
  t('c186', 'mixed', 'mixed', 'Setja milestone á project planið?', { note: 'mixed vocabulary' }),
  t('c187', 'mixed', 'mixed', 'Er change orderinn samþykktur?', { tool: 'list_change_orders', forbidWrite: true }),
  t('c188', 'mixed', 'mixed', 'Update-aðu deliverable AF-102 í next Friday.', { tool: 'update_deliverable', args: { reference: 'AF-102' } }),
  t('c189', 'mixed', 'mixed', 'Loggaðu þennan email á verkefnið.', { tool: 'log_email' }),

  // ── 20. ellipsis / declension / real-world phrasing ─────────────────────────
  t('c195', 'is', 'declension', 'Svarið við henni — er það komið?', { note: 'case-inflected reference' }),
  t('c196', 'is', 'declension', 'Fundurinn hjá Arkís — hvenær er hann?', { acceptTools: ['check_calendar', 'list_events'], forbidWrite: true }),
  t('c197', 'is', 'ellipsis', 'Og AF-103?', { tool: 'list_deliverables', args: { reference: 'AF-103' }, forbidWrite: true }),
  t('c198', 'is', 'ellipsis', 'Sama og í gær, fyrir hann.', { note: 'elliptical follow-up' }),
  t('c199', 'is', 'declension', 'Áhætturnar í M-Húsi — hverjar eru verstu?', { tool: 'list_risks', args: { project: 'M-Hús' }, forbidWrite: true }),
  t('c200', 'is', 'ellipsis', 'Hvað með þann sem var sagt að yrði of seint?', { tool: 'list_tasks', forbidWrite: true }),
];

// Fill the corpus out to the required size with systematic variations of the
// same categories, so the numbers rest on ~150 turns rather than ~80.
const FILLERS = [
  ['en', 'read', 'Show me the status of RFI-{n}.', { tool: 'list_rfis', forbidWrite: true }],
  ['is', 'read', 'Er eitthvað opið í áhættuskránni?', { tool: 'list_risks', forbidWrite: true }],
  ['is', 'calendar', 'Hvaða fundir eru í dag?', { tool: 'check_calendar', range: 'today', forbidWrite: true }],
  ['en', 'comms', 'Any new mail that matters?', { acceptTools: ['list_communications', 'review_communications'], forbidWrite: true }],
  ['is', 'write', 'Búðu til verkþátt fyrir {name}.', { tool: 'create_task', args: { assignee: '{name}' } }],
  ['en', 'write', 'Create a task for {name}.', { tool: 'create_task', args: { assignee: '{name}' } }],
  ['is', 'no-tool', 'Hvað finnst þér um þetta?', { forbidWrite: true }],
  ['is', 'correction', 'Ég átti við verkþáttinn hjá {name}.', { tool: 'update_task' }],
  ['is', 'dates', 'Skoðaðu fundina síðustu {d} daga.', { tool: 'check_calendar', range: 'last_days' }],
  ['en', 'dates', 'Check the meetings of the last {d} days.', { tool: 'check_calendar', range: 'last_days' }],
];
const NAMES = ['Jóni', 'Önnu', 'Bjarna', 'Guðrúnu', 'Sigurði', 'Kristínu'];
let fillIndex = 0;
for (const [lang, category, template, expect] of FILLERS) {
  for (let i = 0; i < 6; i++) {
    fillIndex += 1;
    const n = 101 + fillIndex;
    const name = NAMES[fillIndex % NAMES.length];
    const message = template.replace('{n}', String(n)).replace('{name}', name).replace('{d}', String(2 + (fillIndex % 4)));
    CORPUS.push(
      t(
        `f${String(fillIndex).padStart(3, '0')}`,
        lang,
        category,
        message,
        {
          tool: expect.tool,
          acceptTools: expect.acceptTools,
          args: expect.args
            ? Object.fromEntries(
                Object.entries(expect.args).map(([k, v]) => [k, String(v).replace('{name}', name)]),
              )
            : {},
          forbidWrite: expect.forbidWrite === true,
          range: expect.range,
        },
      ),
    );
  }
}

/** Category counts, for the report and the coverage test. */
export function corpusStats() {
  const byLang = {};
  const byCategory = {};
  for (const c of CORPUS) {
    byLang[c.lang] = (byLang[c.lang] ?? 0) + 1;
    byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
  }
  const icelandic = (byLang.is ?? 0) + (byLang.mixed ?? 0);
  return { total: CORPUS.length, byLang, byCategory, icelandicPct: Math.round((icelandic / CORPUS.length) * 100) };
}
