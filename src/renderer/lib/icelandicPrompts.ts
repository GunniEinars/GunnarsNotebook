/**
 * Icelandic Prompt Library
 * 
 * All prompts for AI processing in Icelandic
 * Optimized for qwen2.5 models
 */

export const PROMPTS = {
    // ============================================================================
    // MEETING NOTE PROCESSING
    // ============================================================================

    /**
     * Meeting note summary - Icelandic
     * Summarizes a meeting note into concise, actionable format
     */
    MEETING_SUMMARY_IS: `Þú ert aðstoðarmaður sem býr til hnitmiðtar samantektir á íslensku.
Samankaðu eftirfarandi fundargerð og búðu til stutta,skipulagda samantekt.

Format - use this structure:
**Meginatriði:** (2-3 setningar um helstu málefni)
**Ákvarðanir:** (listi af ákvörðunum ef nokkrar)
**Aðgerðir:** (hver, hvað, hvenær)
**Næstu skref:** (1-2 setningar)

FUNDAGERÐ:
{meeting_content}

SAMANTEKT:`,

    /**
     * Extract decisions from meeting - Icelandic
     * Identifies all decisions made in the meeting
     */
    EXTRACT_DECISIONS_IS: `Þú ert aðstoðarmaður sem dregur út ákvarðanir úr fundargerðum á íslensku.
Skráðu allar ákvarðanir sem voru teknar á fundinum.

Fangi eftirfarandi atriði fyrir hverja ákvörðun:
- Ákvörðun (íslenska)
- Dagsetning (ef tekin)
- Hver tók ákvörðunina (ef vitað)
- Af hverju (ef gefið)

FUNDAGERÐ:
{meeting_content}

ÁKVÖRDANIR:`,

    /**
     * Extract action items from meeting - Icelandic
     * Identifies all action items with owners and dates
     */
    EXTRACT_ACTIONS_IS: `Þú ert aðstoðarmaður sem dregur út aðgerðir úr fundargerðum á íslensku.
Skráðu allar aðgerðir sem voru ákveðnar á fundinum.

Fyrir hverja aðgerð:
- Hver á að gera þetta?
- Hvað á að gera?
- Hvenær á að vera búið?
- Er þetta nýtt eða fylgja upp á?

FUNDAGERÐ:
{meeting_content}

AÐGERÐIR:`,

    /**
     * Meeting diff - Icelandic  
     * Compares two meetings to find changes
     */
    MEETING_DIFF_IS: `Þú ert aðstoðarmaður sem ber saman tvær fundargerðir á íslensku.
Finndu hvað er nýtt, breytt eða fjarlægt milli fundanna.

FYRRI FUNDUR:
{previous_meeting}

NÝR FUNDUR:
{current_meeting}

BREYTINGAR:
- Ný atriði á nýja fundinum:
- Breytingar á gömlu atriðum:
- Fjarlægð atriði:`,

    /**
     * Meeting context for next meeting - Icelandic
     * Creates context summary for next meeting
     */
    NEXT_MEETING_CONTEXT_IS: `Þú ert aðstoðarmaður sem býr til samhengisupplýsingar fyrir næsta fund á íslensku.
Byggðu á fundargerðum og aðgerðum að undanförnu.

SAMANTEKTIR ÚR FUNDUM:
{summaries}

AÐGERÐIR Í VINNSLU:
{actions}

VIÐVÆRANDI ATRIÐI:
{open_items}

SAMHENGI FYRIR NÆSTA FUND:`,

    /**
     * Project brief update - Icelandic
     * Updates the living project brief document
     */
    PROJECT_BRIEF_UPDATE_IS: `Þú ert aðstoðarmaður sem uppfærir verkefnalýsingu á íslensku.
Byggðu á nýjustu upplýsingum og uppfærðu verkefnalýsinguna.

NÚVERANDI VERKEFNALÝSING:
{current_brief}

NÝ UPPLÝSINGAR FRÁ FUNDUM/SKRÁUM:
{new_information}

UPPFÆRT VERKEFNALÝSING:`,

    // ============================================================================
    // TASK PROCESSING
    // ============================================================================

    /**
     * Task priority analysis - Icelandic
     * Analyzes and prioritizes tasks
     */
    TASK_PRIORITY_IS: `Þú ert aðstoðarmaður sem raðar verkefnum eftir forgangi á íslensku.
Metaðu forgangi hverrar aðgerðar.

VIÐBÓTAR UPPLÝSINGAR:
- Mikilvægi (1-5)
- Brýnni (já/nei)
- Tímaáætlun

AÐGERÐIR:
{actions}

RAÐAÐ LISTI:`,

    // ============================================================================
    // PROJECT STATUS
    // ============================================================================

    /**
     * Weekly status report - Icelandic
     * Generates weekly project status
     */
    WEEKLY_STATUS_IS: `Þú ert aðstoðarmaður sem býr til vikulega stöðuskýrslu á íslensku.
Dragðu saman stöðu verkefnisins síðustu viku.

VERKEFNI: {project_name}
VIÐSPURDUR: {week_range}

STÖÐUSKYRSLA:`,

    // ============================================================================
    // ROUTER PROMPTS (Short - for 1.5b model)
    // ============================================================================

    /**
     * Simple classification - Icelandic
     * Quick classification of input type
     */
    ROUTE_CLASSIFY_IS: `Flokkaðu eftirfarandi texta (aðeins eitt orð):
- fundargerð (meeting note)
- verkefni (task/item)
- ákvörðun (decision)
- skjal (document)
- almennt (general)

TEXTI: {input_text}

FLOKKUR:`,

    // ============================================================================
    // EXTRACTION PROMPTS
    // ============================================================================

    /**
     * Extract risks from text - Icelandic
     */
    EXTRACT_RISKS_IS: `Finndu og skráðu áhættuþætti í eftirfarandi texta á íslensku.

Fyrir hvern áhættuþátt:
- Lýsing
- Alvara (há/mið/lág)
- Mótvægisaðgerðir
- Ábyrgðarmaður

TEXTI:
{content}

ÁHÆTTUÞÆTTIR:`,

    /**
     * Extract stakeholders - Icelandic
     */
    EXTRACT_STAKEHOLDERS_IS: `Finndu og skráðu hagsmunaaðila í texta á íslensku.

TEXTI:
{content}

HAGSMUNAAÐILAR:`,
};

/**
 * Get meeting note template in Icelandic
 */
export function getMeetingNoteTemplate(): string {
    return `# Fundargerð

**Dagsetning:** 
**Þátttakendur:** 

---

## Efnisatriði

- 

---

## Helstu atriði



---

## Ákvarðanir

| Ákvörðun | Hver | Dags. |
|----------|------|-------|
|          |      |       |

---

## Aðgerðir

| Aðgerð | Ábyrgð | Dagsetning | Status |
|---------|--------|------------|-------|
|         |        |            | ⬜ |

---

## Næsti fundur

- Efni:
- Dags:
`;
}

/**
 * Get project brief template in Icelandic
 */
export function getProjectBriefTemplate(projectName: string): string {
    return `# Verkefnalýsing: ${projectName}

## Yfirlit

**Staða:** 
**Byrjað:** 
**Lokadagur:** 

---

## Markmið

1. 

---

## Mikilvæg atriði

- 

---

## Ákvarðanir

| Dags. | Ákvörðun | Af hverju |
|-------|----------|-----------|
|       |          |           |

---

## Áhættuþættir

| Áhættu | Alvara | Mótvægi |
|---------|--------|---------|
|         |        |         |

---

## Hagsmunaaðilar

- 

---

## Fate / Framfarir

| Dagsetning | Hvað var gert | Næst |
|-----------|---------------|------|
|           |               |      |

---

## Aðgerðir í vinnslu

- [ ] 

---

## Næstu skref

- [ ] 
`;
}

/**
 * Get decision log template in Icelandic
 */
export function getDecisionLogTemplate(): string {
    return `# Ákvarðanir

## Teknar ákvarðanir

| # | Dagsetning | Ákvörðun | Hver | Af hverju | Status |
|---|------------|----------|------|-----------|--------|
| 1 |            |          |      |           | ✅    |

---

## Óafgreiddar spurningar

| Spurning | Hver á svarið | Dags. |
|---------|---------------|-------|
|         |               |       |
`;
}



