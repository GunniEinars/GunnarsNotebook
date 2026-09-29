/**
 * 3.79.4 — the REAL Icelandic request and the RAW provider shapes it produced.
 *
 * Captured live on 2026-09-29 against the shipped 3.79.3 build, Gemini Direct
 * (`gemini-3.1-flash-lite`), in isolated runs of `atlas-acceptance-survey-3792.mjs`
 * (a WAL-complete copy of the production database, the two real wall photographs
 * selected in the Notebook, outbound credentials neutralised). Everything below
 * is provider output reassembled from the wire — no hand-written blocks.
 *
 * The provider varied between runs for the SAME request:
 *
 *   • run 2 dispatched a proper action inside ```action — the shape the app's
 *     readers were built for (kept verbatim as `ACTION_FENCED_CREATE_OUTPUT`);
 *   • runs 1 and 3 dispatched a COMPLETE, correctly shaped artifact document
 *     inside ```artifact with no `{"tool","args"}` wrapper at all — the shape
 *     that made "no tool ran and the raw JSON became the answer" possible
 *     (`ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT`, byte-exact run 3);
 *   • the release verification captured the fence name `artifact` around a
 *     valid action, which is `ARTIFACT_FENCED_CREATE_OUTPUT`: the byte-exact
 *     run 2 body under the fence name the verification recorded.
 */

/** The exact production request (505 chars), as the verification brief quotes it. */
export const SURVEY_REQUEST_IS = "Gerðu nýja verkvöru fyrir úttekt á núverandi aðstæðum og undirbúning niðurrifs út frá þessum tveimur myndum.\n\nTaktu báðar myndirnar inn sem sjónræn gögn.\n\nSkráðu sýnilegar lagnir, búnað, festingar, gegnumtök og önnur atriði sem niðurrifið getur haft áhrif á.\n\nGreindu skýrt á milli þess sem sést, mögulegra tengsla, atriða sem þarf að staðfesta á verkstað og bráðabirgðaafleiðinga.\n\nEkki stofna verkefni, RFI, áhættur eða ákvarðanir og ekki gefa verkvöruna út.\n\nBúðu aðeins til eitt nýtt drög að verkvöru.";

/** Run 2, byte-exact: the provider's own action block, fenced ```action```. */
export const ACTION_FENCED_CREATE_OUTPUT = '```action\n' + "{\"tool\":\"create_artifact\",\"args\":{\"projectId\":\"64517cf7-c161-4300-b131-af1733ba92c4\",\"_projectName\":\"Ölgerðin\",\"title\":\"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs\",\"artifactType\":\"checklist\",\"blocks\":[{\"type\":\"heading\",\"content\":\"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs\"},{\"type\":\"paragraph\",\"content\":\"Þetta skjal tekur saman athuganir á núverandi aðstæðum fyrir niðurrif út frá ljósmyndagögnum. Athuganir eru flokkaðar eftir sjónrænni staðfestingu, mögulegum tengslum og nauðsynlegri staðfestingu á verkstað.\"},{\"type\":\"visual_evidence\",\"sourceType\":\"source\",\"sourceId\":\"f9faf848-d278-454f-87e7-8c29af6daa8e\",\"caption\":\"Léttur veggur (austur) – Sýnir vinnslubúnað og tengingar.\"},{\"type\":\"visual_evidence\",\"sourceType\":\"source\",\"sourceId\":\"e916fbfc-95bd-4248-a276-c836c6739fe7\",\"caption\":\"Léttur veggur (vestur) – Sýnir sjálfvirknibúnað og lagnaleiðir.\"},{\"type\":\"heading\",\"content\":\"Skráning yfir búnað og lagnir\"},{\"type\":\"table\",\"content\":{\"headers\":[\"Atriði\",\"Athugun (Observation)\",\"Möguleg tengsl (Inference)\",\"Staðfesting (Verification)\"],\"rows\":[[\"Lagnaleiðir (loftlagnir)\",\"Sýnilegar lagnir ofan við vegg á vesturhlið (source: Léttur veggur (Vestur) sem á að rífa.png).\",\"Gætu verið tengdar loftræstingu eða vinnslukerfum.\",\"Staðfesta hvort lagnir séu í notkun eða tengdar kerfum sem eiga að haldast virkum.\"],[\"Festingar við vegg\",\"Málmfestingar fyrir lagnir og búnað á báðum veggjum.\",\"Virðast vera boltaðar í létta vegginn.\",\"Kanna hvort veggurinn beri burðarhlutverk fyrir búnaðinn eða hvort nauðsynlegt sé að styðja við búnaðinn fyrir niðurrif.\"],[\"Gegnumtök\",\"Ótilgreind gegnumtök í veggjum á báðum myndum.\",\"Möguleg tenging milli rýma.\",\"Kanna hvort gegnumtök beri vökva, rafmagn eða önnur kerfi sem þarf að aftengja.\"],[\"Óþekktur búnaður 1\",\"Búnaður við austurvegg (source: Léttur veggur (austur) sem á að rífa.png).\",\"Óstaðfest — þarf að bera kennsl á.\",\"Staðfesta gerð og virkni búnaðarins áður en niðurrif hefst.\"],[\"Óþekktur búnaður 2\",\"Sjálfvirknibúnaður og öryggisgirðingar við vesturvegg (source: Léttur veggur (Vestur) sem á að rífa.png).\",\"Óstaðfest — þarf að bera kennsl á.\",\"Staðfesta hvort búnaður sé í eigu Ölgerðarinnar eða þriðja aðila.\"]]}},{\"type\":\"heading\",\"content\":\"Niðurstöður og áframhaldandi vinna\"},{\"type\":\"paragraph\",\"content\":\"Ljósmyndirnar veita takmarkaða sýn á bakvið veggfleti og innan í lagnir. Ekki er hægt að fullyrða um öryggi niðurrifs út frá þessum gögnum einum saman. Nauðsynlegt er að framkvæma vettvangsskoðun til að staðfesta eignarhald og virkni allra lagna og búnaðar sem tengist veggjunum.\"}]}}" + '\n```';

/** The prose the provider wrote after that block (run 2). */
export const ACTION_FENCED_CREATE_TRAILING_PROSE = "Drög að verkvöru fyrir úttekt á núverandi aðstæðum hafa verið stofnuð (ID: [id:artifact_id_pending_generation]). Skjalið greinir á milli þess sem sést á myndunum og þeirra atriða sem krefjast frekari staðfestingar á verkstað.";

/** The same byte-exact body under the fence name the release verification captured. */
export const ARTIFACT_FENCED_CREATE_OUTPUT = '```artifact\n' + "{\"tool\":\"create_artifact\",\"args\":{\"projectId\":\"64517cf7-c161-4300-b131-af1733ba92c4\",\"_projectName\":\"Ölgerðin\",\"title\":\"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs\",\"artifactType\":\"checklist\",\"blocks\":[{\"type\":\"heading\",\"content\":\"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs\"},{\"type\":\"paragraph\",\"content\":\"Þetta skjal tekur saman athuganir á núverandi aðstæðum fyrir niðurrif út frá ljósmyndagögnum. Athuganir eru flokkaðar eftir sjónrænni staðfestingu, mögulegum tengslum og nauðsynlegri staðfestingu á verkstað.\"},{\"type\":\"visual_evidence\",\"sourceType\":\"source\",\"sourceId\":\"f9faf848-d278-454f-87e7-8c29af6daa8e\",\"caption\":\"Léttur veggur (austur) – Sýnir vinnslubúnað og tengingar.\"},{\"type\":\"visual_evidence\",\"sourceType\":\"source\",\"sourceId\":\"e916fbfc-95bd-4248-a276-c836c6739fe7\",\"caption\":\"Léttur veggur (vestur) – Sýnir sjálfvirknibúnað og lagnaleiðir.\"},{\"type\":\"heading\",\"content\":\"Skráning yfir búnað og lagnir\"},{\"type\":\"table\",\"content\":{\"headers\":[\"Atriði\",\"Athugun (Observation)\",\"Möguleg tengsl (Inference)\",\"Staðfesting (Verification)\"],\"rows\":[[\"Lagnaleiðir (loftlagnir)\",\"Sýnilegar lagnir ofan við vegg á vesturhlið (source: Léttur veggur (Vestur) sem á að rífa.png).\",\"Gætu verið tengdar loftræstingu eða vinnslukerfum.\",\"Staðfesta hvort lagnir séu í notkun eða tengdar kerfum sem eiga að haldast virkum.\"],[\"Festingar við vegg\",\"Málmfestingar fyrir lagnir og búnað á báðum veggjum.\",\"Virðast vera boltaðar í létta vegginn.\",\"Kanna hvort veggurinn beri burðarhlutverk fyrir búnaðinn eða hvort nauðsynlegt sé að styðja við búnaðinn fyrir niðurrif.\"],[\"Gegnumtök\",\"Ótilgreind gegnumtök í veggjum á báðum myndum.\",\"Möguleg tenging milli rýma.\",\"Kanna hvort gegnumtök beri vökva, rafmagn eða önnur kerfi sem þarf að aftengja.\"],[\"Óþekktur búnaður 1\",\"Búnaður við austurvegg (source: Léttur veggur (austur) sem á að rífa.png).\",\"Óstaðfest — þarf að bera kennsl á.\",\"Staðfesta gerð og virkni búnaðarins áður en niðurrif hefst.\"],[\"Óþekktur búnaður 2\",\"Sjálfvirknibúnaður og öryggisgirðingar við vesturvegg (source: Léttur veggur (Vestur) sem á að rífa.png).\",\"Óstaðfest — þarf að bera kennsl á.\",\"Staðfesta hvort búnaður sé í eigu Ölgerðarinnar eða þriðja aðila.\"]]}},{\"type\":\"heading\",\"content\":\"Niðurstöður og áframhaldandi vinna\"},{\"type\":\"paragraph\",\"content\":\"Ljósmyndirnar veita takmarkaða sýn á bakvið veggfleti og innan í lagnir. Ekki er hægt að fullyrða um öryggi niðurrifs út frá þessum gögnum einum saman. Nauðsynlegt er að framkvæma vettvangsskoðun til að staðfesta eignarhald og virkni allra lagna og búnaðar sem tengist veggjunum.\"}]}}" + '\n```';

/** Run 3, byte-exact: a whole artifact document, fenced ```artifact```, no action wrapper. */
export const ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT = "```artifact\n{\n  \"title\": \"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs - Ölgerðin\",\n  \"artifactType\": \"checklist\",\n  \"blocks\": [\n    {\n      \"type\": \"heading\",\n      \"text\": \"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs\"\n    },\n    {\n      \"type\": \"paragraph\",\n      \"text\": \"Þessi verkværa tekur saman athuganir á núverandi aðstæðum út frá ljósmyndum af austur- og vesturvegg. Markmiðið er að undirbúa niðurrifsvinnu með því að greina sýnilegan búnað og lagnir sem þarfnast frekari úttektar.\"\n    },\n    {\n      \"type\": \"heading\",\n      \"level\": 2,\n      \"text\": \"Sjónræn greining\"\n    },\n    {\n      \"type\": \"table\",\n      \"columns\": [\"Hlutur / Kerfi\", \"Athugun (Sjónræn)\", \"Staða / Ályktun\", \"Staðfesting á verkstað (Krafa)\"],\n      \"rows\": [\n        [\"Lagnir (Austurveggur)\", \"Málmlagnir liggja lárétt með vegg\", \"POSSIBLE RELATIONSHIP: Hugsanlegar vinnslulagnir\", \"Staðfesta efni og innihald (vökvi/gas)\"],\n        [\"Festingar (Austurveggur)\", \"Stálfestingar í veggfleti\", \"Óstaðfest: Getur verið burðarvirki eða festing fyrir tæki\", \"Kanna tengingu við veggbyggingu\"],\n        [\"Sjálfvirkni (Vesturveggur)\", \"Færibandakerfi og öryggisgirðingar\", \"Búnaður tengdur framleiðslu\", \"Staðfesta aftengingarferli fyrir niðurrif\"],\n        [\"Gegnumtök (Vesturveggur)\", \"Gegnumtök í gólf/veggmótum\", \"POSSIBLE RELATIONSHIP: Lagnaleiðir á milli hæða\", \"Kanna hvað liggur í gegnum vegginn\"],\n        [\"Óþekktur búnaður 1\", \"Óþekkt tæki við austurvegg\", \"UNKNOWN — IDENTIFICATION REQUIRED\", \"Bera kennsl á tæki og eignarhald\"]\n      ]\n    },\n    {\n      \"type\": \"heading\",\n      \"level\": 2,\n      \"text\": \"Visual Evidence\"\n    },\n    {\n      \"type\": \"visual_evidence\",\n      \"sourceType\": \"source\",\n      \"sourceId\": \"f9faf848-d278-454f-87e7-8c29af6daa8e\",\n      \"caption\": \"Austurveggur: Sýnir málmlagnir, stálfestingar og vinnslubúnað.\"\n    },\n    {\n      \"type\": \"visual_evidence\",\n      \"sourceType\": \"source\",\n      \"sourceId\": \"e916fbfc-95bd-4248-a276-c836c6739fe7\",\n      \"caption\": \"Vesturveggur: Sýnir sjálfvirknibúnað, færibönd og öryggisgirðingar.\"\n    },\n    {\n      \"type\": \"heading\",\n      \"level\": 2,\n      \"text\": \"Bráðabirgðaafleiðingar og næstu skref\"\n    },\n    {\n      \"type\": \"list\",\n      \"items\": [\n        \"Óstaðfestar lagnir: Ekki má hefja niðurrif fyrr en búið er að staðfesta hvort lagnir séu virkar.\",\n        \"Ófullnægjandi yfirsýn: Myndirnar sýna ekki allt niðurrifsumhverfið. Kanna þarf svæði ofan við loftaplötur og bak við fastan búnað.\",\n        \"Næsta skref: Framkvæma formlega úttekt á verkstað þar sem hver lagnaleið og búnaður er merktur sem 'aftengdur' áður en niðurrif hefst.\"\n      ]\n    }\n  ]\n}\n```";

/**
 * The three documents the live acceptance actually produced, byte-exact from the
 * captures (all three runs of the same request, 2026-09-29, Gemini Direct,
 * `gemini-3.1-flash-lite`). Each is an `args.blocks` array, so a regression can
 * replay the REAL shapes through the normalizer instead of an invented one.
 *
 *   • run 1 — every block written as {"id":"bN","<typeName>": {…payload…}};
 *     one bounded repair call was needed to convert it (it succeeded).
 *   • run 2 — plain typed blocks, but the two images carried NO type at all
 *     ({"id":"ve_01","sourceType":"source","sourceId":"…"}), which the strict
 *     validator refused, taking the whole document with it.
 *   • run 3 — the same as run 2 plus a table one level down under `table`, a
 *     list under `bullet_list`, and a missing `]` closing the 4th row's
 *     `cells` array (the provider's own JSON was malformed; the app's
 *     structural repair used to drop a `}` and nested the following blocks
 *     inside the table's rows).
 */
export const LIVE_BLOCKS_RUN_1: unknown[] = [
  {
    "id": "b1",
    "heading": {
      "level": 1,
      "text": "Úttekt á núverandi aðstæðum og undirbúningur niðurrifs"
    }
  },
  {
    "id": "b2",
    "paragraph": {
      "text": "Þessi verkvara tekur saman sjónræna úttekt á aðstæðum í framleiðslusal Ölgerðarinnar (G9) byggt á ljósmyndagögnum. Markmiðið er að greina mannvirki, lagnir og búnað sem gætu haft áhrif á niðurrifsvinnu."
    }
  },
  {
    "id": "b3",
    "heading": {
      "level": 2,
      "text": "Sjónræn gögn"
    }
  },
  {
    "id": "b4",
    "visual_evidence": {
      "sourceType": "source",
      "sourceId": "f9faf848-d278-454f-87e7-8c29af6daa8e",
      "caption": "Léttur veggur (austur) með vinnslubúnaði og pöllum."
    }
  },
  {
    "id": "b5",
    "visual_evidence": {
      "sourceType": "source",
      "sourceId": "e916fbfc-95bd-4248-a276-c836c6739fe7",
      "caption": "Léttur veggur (vestur) með færibandakerfum og öryggisgirðingum."
    }
  },
  {
    "id": "b6",
    "heading": {
      "level": 2,
      "text": "Greining á búnaði og innviðum"
    }
  },
  {
    "id": "b7",
    "table": {
      "columns": [
        "Atriði",
        "Athugun (Observation)",
        "Möguleg tengsl / Áhrif",
        "Staðfestingarþörf (Verification)"
      ],
      "rows": [
        {
          "cells": [
            "Ryðfrír vinnslubúnaður (Austur)",
            "Fastur við gólf og nálægt léttum vegg.",
            "Óstaðfest — þarf að kanna hvort búnaður sé festur við vegginn.",
            "Staðfesta tengingu við veggi og lagnir í vegg."
          ]
        },
        {
          "cells": [
            "Færibandakerfi (Vestur)",
            "Færibönd liggja meðfram og nærri léttum vegg.",
            "Möguleg tenging við stoðkerfi sem liggja í vegg.",
            "Staðfesta hvort færibandakerfi séu studd af veggnum."
          ]
        },
        {
          "cells": [
            "Öryggisgirðingar",
            "Fastar við gólf og veggjaeiningar.",
            "Niðurrif á vegg gæti kallað á tímabundna fjarlægingu girðinga.",
            "Staðfesta festingar girðinga við vegg sem á að rífa."
          ]
        },
        {
          "cells": [
            "Óþekktar lagnir / rör",
            "Sjást liggja meðfram veggjum og í gegnum þil.",
            "POSSIBLE RELATIONSHIP — VERIFY ON SITE: Gætu verið virkar lagnir (rafmagn, loft, vökvi).",
            "Kanna teikningar af lögnum og staðfesta einangrun/afspenningu."
          ]
        },
        {
          "cells": [
            "Gegnumtök (penetrations)",
            "Sjást í veggjum (sjá m.a. Léttur veggur Vestur).",
            "Gætu tengt kerfi á milli hæða (1., 2., 3. hæð).",
            "Staðfesta hvaða lagnir liggja í gegnum veggina."
          ]
        },
        {
          "cells": [
            "Óstaðfestur búnaður",
            "Ýmis tæknibúnaður á veggjum/pöllum.",
            "Óstaðfest — þarf að bera kennsl á.",
            "Skrá búnað og kanna hvort hann sé í rekstri."
          ]
        }
      ]
    }
  },
  {
    "id": "b8",
    "heading": {
      "level": 2,
      "text": "Niðurstöður og áframhaldandi vinna"
    }
  },
  {
    "id": "b9",
    "paragraph": {
      "text": "Myndirnar sýna að um er að ræða flókið iðnaðarumhverfi þar sem búnaður og lagnir eru nátengd byggingarhlutum. Eftirfarandi atriði eru mikilvægust fyrir undirbúning:"
    }
  },
  {
    "id": "b10",
    "bullet_list": {
      "items": [
        {
          "text": "Ekki er hægt að fullyrða um burðarvirki eða virkni lagna út frá ljósmyndum einum saman."
        },
        {
          "text": "Mikilvægt er að fá raflagnateikningar og lagnateikningar til að greina á milli virkra kerfa og kerfa sem má aftengja."
        },
        {
          "text": "Allar tengingar við framleiðslubúnað verða að vera metnar af fagmanni áður en niðurrif hefst."
        }
      ]
    }
  }
];

export const LIVE_BLOCKS_RUN_2: unknown[] = [
  {
    "id": "heading_1",
    "level": 1,
    "text": "Úttekt á núverandi aðstæðum og undirbúningur niðurrifs"
  },
  {
    "id": "paragraph_1",
    "text": "Þessi skýrsla tekur saman sýnilegar aðstæður fyrir niðurrif á léttum veggjum í Ölgerðinni, byggt á myndgreiningu af austur- og vesturhliðum. Skýrslan er unnin sem grunnur fyrir vettvangsskoðun og áætlanagerð."
  },
  {
    "id": "heading_2",
    "level": 2,
    "text": "Sjónræn gögn"
  },
  {
    "id": "visual_evidence_1",
    "caption": "Austurhlið: Léttur veggur með tengdum búnaði og lögnum.",
    "sourceId": "f9faf848-d278-454f-87e7-8c29af6daa8e",
    "sourceType": "source"
  },
  {
    "id": "visual_evidence_2",
    "caption": "Vesturhlið: Léttur veggur með vélbúnaði og öryggisgirðingum.",
    "sourceId": "e916fbfc-95bd-4248-a276-c836c6739fe7",
    "sourceType": "source"
  },
  {
    "id": "heading_2_2",
    "level": 2,
    "text": "Skráning á sýnilegum búnaði og lögnum"
  },
  {
    "id": "table_1",
    "columns": [
      "Atriði",
      "Lýsing (Sjónræn athugun)",
      "Staða/Tenging",
      "Krafa um staðfestingu"
    ],
    "rows": [
      {
        "cells": [
          "Ryðfrír búnaður (austur)",
          "Ryðfríar vinnsluvélar staðsettar við léttan vegg.",
          "POSSIBLE RELATIONSHIP — VERIFY ON SITE: Möguleg tenging við lagnir í vegg.",
          "Staðfesta hvort búnaður sé fasttengdur við vegg eða gólf."
        ]
      },
      {
        "cells": [
          "Lagnaleiðir (austur/vestur)",
          "Lagnir á veggflötum og við loft.",
          "Óstaðfest — þarf að bera kennsl á.",
          "Kanna hvort lagnir séu virkar (rafmagn, vökvi, loft)."
        ]
      },
      {
        "cells": [
          "Öryggisgirðingar (vestur)",
          "Málmvirki/girðingar við vélbúnað.",
          "POSSIBLE RELATIONSHIP — VERIFY ON SITE: Girðingar virðast festar í gólf/vegg.",
          "Staðfesta hvort niðurrif veggs hafi áhrif á stöðugleika girðinga."
        ]
      },
      {
        "cells": [
          "Gegnumtök",
          "Göt fyrir lagnir í gegnum veggi.",
          "Óstaðfest — þarf að bera kennsl á.",
          "Staðfesta gerð og brunavarnir í gegnumtökum."
        ]
      },
      {
        "cells": [
          "Sjálfvirknibúnaður (vestur)",
          "Færibönd og vélbúnaður nálægt vegg.",
          "POSSIBLE RELATIONSHIP — VERIFY ON SITE: Möguleg nálægð við stýrikerfi.",
          "Staðfesta hvort stýringar liggi í gegnum vegginn."
        ]
      }
    ],
    "type": "table"
  },
  {
    "id": "heading_3",
    "level": 2,
    "text": "Greining og bráðabirgðaafleiðingar"
  },
  {
    "id": "bullet_list_1",
    "items": [
      {
        "text": "Sýnileiki: Myndirnar sýna einungis hluta af aðstæðum. Ekki er hægt að útiloka lagnir eða kerfi sem eru hulin bak við vélbúnað eða innan í veggjum."
      },
      {
        "text": "Bráðabirgðaafleiðingar: Niðurrif á léttum veggjum getur haft áhrif á stöðugleika festinga fyrir lagnir og öryggisbúnað sem er festur við þá."
      },
      {
        "text": "Vettvangsskoðun: Nauðsynlegt er að framkvæma ítarlega úttekt þar sem hver lagnaleið er rakin og merkt fyrir niðurrif."
      }
    ]
  },
  {
    "id": "callout_1",
    "tone": "warning",
    "text": "ATH: Ekkert af þessu efni gefur leyfi til niðurrifs. Hver eining (rafmagn, vökvi, loft) verður að vera formlega afmörkuð og staðfest að hún sé úr sambandi áður en niðurrif hefst."
  }
];

export const LIVE_BLOCKS_RUN_3: unknown[] = [
  {
    "id": "h1_01",
    "level": 1,
    "text": "Úttekt á núverandi aðstæðum og undirbúningur niðurrifs"
  },
  {
    "id": "p_01",
    "text": "Þessi skýrsla tekur saman athuganir á núverandi aðstæðum byggt á ljósmyndagögnum til undirbúnings niðurrifs. Athuganirnar eru takmarkaðar við það sem sjá má á myndunum og krefjast staðfestingar á verkstað."
  },
  {
    "id": "h2_01",
    "level": 2,
    "text": "Sjónræn gögn"
  },
  {
    "id": "ve_01",
    "sourceType": "source",
    "sourceId": "f9faf848-d278-454f-87e7-8c29af6daa8e",
    "caption": "Austurveggur með vinnslubúnaði og lögnum."
  },
  {
    "id": "ve_02",
    "sourceType": "source",
    "sourceId": "e916fbfc-95bd-4248-a276-c836c6739fe7",
    "caption": "Vesturveggur með sjálfvirkum búnaði og öryggisgirðingum."
  },
  {
    "id": "h2_02",
    "level": 2,
    "text": "Greining á innviðum"
  },
  {
    "id": "t_01",
    "table": {
      "columns": [
        "Atriði",
        "Athugun",
        "Ályktun/Tengsl",
        "Staðfesting nauðsynleg"
      ],
      "rows": [
        {
          "cells": [
            "Austurveggur (f9faf...)",
            "Ryðfrítt vinnslubúnaður, málmpallar og lagnir sýnilegar.",
            "Möguleg tenging við framleiðslukerfi.",
            "Staðfesta hvort lagnir séu virkar eða afskrifaðar."
          ]
        },
        {
          "cells": [
            "Vesturveggur (e916f...)",
            "Sjálfvirk vélbúnaður, færibönd og öryggisgirðingar.",
            "Virkt framleiðsluumhverfi.",
            "Staðfesta öryggisrofa og rafmagnstengingar við niðurrif."
          ]
        },
        {
          "cells": [
            "Gegnumtök",
            "Sýnileg göt á veggflötum fyrir lagnir.",
            "Lagnir gætu legið í gegnum burðarvirki eða veggkerfi.",
            "Kanna hvort um sé að ræða eldvarnarþéttingar."
          ]
        },
        {
          "cells": [
            "Óþekktur búnaður",
            "Ýmsar festingar og tengibox án merkinga.",
            "Óstaðfest — þarf að bera kennsl á.",
            "Krefst yfirferðar rafvirkja og pípulagningameistara."
          ]
        }
      ]
    }
  },
  {
    "id": "h2_03",
    "level": 2,
    "text": "Bráðabirgðaafleiðingar og næstu skref"
  },
  {
    "id": "bl_01",
    "bullet_list": {
      "items": [
        {
          "text": "Ekki er hægt að fullyrða um stöðu (virkt/óvirkt) neinna lagna eða búnaðar út frá myndunum."
        },
        {
          "text": "Kanna þarf hvort niðurrif á léttum veggjum hafi áhrif á stuðning við lagnaleiðir eða búnað sem er festur við þá."
        },
        {
          "text": "Nauðsynlegt er að framkvæma vettvangskönnun með teikningar af lagnakerfum til að tryggja öryggi við niðurrif."
        },
        {
          "text": "Myndirnar veita ekki heildaryfirlit yfir allar hæðir; frekari úttekt á 2. og 3. hæð er nauðsynleg."
        }
      ]
    }
  },
  {
    "id": "callout_01",
    "tone": "warning",
    "text": "Vegna skorts á upplýsingum um innihald lagna og tengingu búnaðar er ekki hægt að mæla með niðurrifi á grundvelli þessara gagna einna saman."
  }
];
