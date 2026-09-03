# Gunnars Notebook — User Guide

**Version 2.8.0 — Last Updated 2026-05-16**

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [The Atlas AI Assistant](#2-the-Atlas-ai-assistant)
3. [Setting Up a Large Project](#3-setting-up-a-large-project)
4. [Feeding Data to Atlas](#4-feeding-data-to-Atlas)
5. [Making Atlas Actually Manage the Project](#5-making-Atlas-actually-manage-the-project)
6. [Automations — Playbooks and Rules](#6-automations--playbooks-and-rules)
7. [Registers — RFI, Submittal, Risk, Transmittal](#7-registers--rfi-submittal-risk-transmittal)
8. [Daily Workflow](#8-daily-workflow)
9. [Chat Prompting Reference](#9-chat-prompting-reference)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. System Overview

Gunnars Notebook is a fully offline, AI-powered project management system built for construction and engineering project managers. Everything runs on your machine — no cloud subscription, no data leaving your network.

### What it does

| Module | What it manages | AI capability |
| --- | --- | --- |
| **Projects** | Portfolio of projects with health scores | Observes, scores, prioritises automatically |
| **Tasks** | Kanban with priorities and due dates | Creates, updates, flags overdue |
| **RFI Register** | Requests for Information | Tracks open/overdue, creates follow-ups |
| **Submittal Register** | Shop drawings, samples for review | Tracks review status, flags delays |
| **Risk Register** | Likelihood × impact matrix | Flags critical risks, creates tasks |
| **Transmittal Register** | Outgoing document packages | Tracks sent/pending |
| **Change Orders** | Scope and cost changes | Logs and tracks status |
| **Finance Tracker** | Earned value, budget vs actual | Detects overruns, alerts |
| **Calendar** | Events and deadlines | Extracts dates from documents |
| **Notebook / Knowledge Base** | Uploaded PDFs, Word docs, images | Semantic search, Q&A, summarisation |
| **Meeting Intelligence** | Meeting notes analysis | Extracts action items, creates tasks |
| **CatchUp** | Quick capture of emails/notes | Extracts tasks, RFIs, risks, events |

### Architecture

```
Your Documents & Data
        │
        ▼
 Knowledge Base (RAG)          ← upload PDFs, contracts, drawings
        │
        ▼
 Atlas (Autonomous Agent)     ← runs every 60 seconds
        │
   ┌────┴────┐
   │ Observe │  reads all projects: tasks, RFIs, risks, finance, submittals
   │  Plan   │  AI decides what action is most valuable
   │ Execute │  creates tasks / notes / RFIs / risks automatically
   │ Report  │  logs everything to Activity feed
   └─────────┘
        │
        ▼
 Playbooks & Rules             ← scheduled + conditional automations
        │
        ▼
 Presence-Aware Delivery       ← chat bubble at your desk, a Windows toast when
                                  nearby, Telegram when away — see §2
```

---

## 2. The Atlas AI Assistant

Atlas is not a chatbot. It is an autonomous background agent that reads your project data every 60 seconds, decides what the highest-value action is, and takes it — without you asking.

### Two modes

**Chat mode** (Atlas chat panel): You talk to Atlas directly. It executes actions immediately — creates tasks, logs RFIs, updates statuses, searches your knowledge base. Think of it as a PM admin that does the typing for you.

**Autonomous mode** (background, always on): Atlas runs on its own loop. It observes all your projects, scores urgency, and acts on the most urgent item each cycle. You see every action in the **Activity** feed.

### Urgency scoring

Atlas assigns each project an urgency score every cycle:

| Signal | Points |
| --- | --- |
| Each overdue task | +3 |
| Each stalled task (no update 7+ days) | +2 |
| Each overdue RFI | +4 |
| Critical risk (score ≥ 15) | +6 |
| High risk (score ≥ 9) | +2 |
| Each overdue submittal | +3 |
| Budget overrun > 15% | +4 |
| No project brief | +2 |

Projects are processed in urgency order. If urgency > 9, Atlas takes 2 actions that cycle. If urgency > 12, it takes 3.

### Approval gates

Some actions require your approval before executing (by default): creating RFIs, change orders, risks with high scores. These always appear in the **AutonomousAgentPanel** on the Dashboard, and — depending on your presence setting — also as an approve/reject card right inside the Atlas chat window (when you're at your desk) or a ✅/❌ Telegram message (when you're away). Approving from any of the three resolves the same request. Enable **Autopilot** on a project to skip approval gates for that project.

### Asking questions

When Atlas is uncertain about a significant action, it outputs a YES/NO question instead of acting. These appear in the **Atlas Asks** section on the Dashboard, and Atlas also says so in whichever channel your presence setting picks (see **Your presence**, below) — a chat message at your desk, a Windows notification if you're nearby but not looking at the app, or a Telegram push if you're away. Reply YES or NO (in chat or on Telegram) and Atlas acts on the next cycle.

### Your presence

Atlas decides where to talk to you — not just Telegram — based on **Settings → AI → Your presence** (or the quick-toggle pill in the header): **Auto** (the default — derived from whether the app window is focused and whether you've touched the mouse/keyboard recently), **At desk** (always chat, never Telegram or a toast), or **Away** (Telegram only, no on-screen popups — useful before you step into a meeting, since a toast landing on a shared screen would be a real problem). Forcing **Away** automatically reverts to **Auto** the next time you move the mouse or type, so it can't stay stuck away after one meeting.

Routine actions (a task created, an RFI updated) get a short one-line note in chat when you're at your desk — Atlas narrating its own work, not just logging it silently. Real findings that need your attention still read like a normal message, wherever they land.

---

## 3. Setting Up a Large Project

The quality of Atlas's decisions depends directly on how much structured data you give it. A project with a brief, a populated task list, an RFI register, and uploaded documents will be managed far better than an empty project shell.

### Step 1 — Create the project

Go to **Projects → New Project**. Fill in:
- Name, type (Construction, Engineering, etc.)
- Phase (Design, Procurement, Construction, Closeout)
- Start and end dates
- A meaningful description — Atlas reads this when planning

### Step 2 — Write the project brief

Open the project → **Brief** tab → click **Generate Brief** or type it manually. The brief is the single most important context document Atlas has. It should include:

- Scope summary (what is being built, where)
- Current phase and what is happening right now
- Key parties: client, contractor, subcontractors, consultants
- Known risks or constraints
- Open issues that need attention

Atlas injects the brief into every planning cycle for that project. Without it, Atlas has no context to work from and its actions will be generic.

### Step 3 — Create a Knowledge Base

Go to **Notebook → New Knowledge Base**. Name it after the project (e.g. "Kópavogur School — Documents"). Link it to the project.

Upload everything you have:
- Contracts (PDF)
- Drawings (PDF — OCR will extract text from title blocks and notes)
- Specifications
- Previous meeting minutes
- RFI logs from previous system
- Correspondence

### Step 4 — Seed the registers

Populate from your existing records:

**Tasks** — at minimum, add the current sprint's tasks with due dates. Atlas cannot flag overdue tasks it does not know exist.

**RFI Register** — import open RFIs. Even a quick entry (subject + date sent + response due) is enough for Atlas to track them.

**Risk Register** — add known risks with likelihood and impact. Atlas will monitor critical risks (score ≥ 15) and flag them every cycle.

**Finance Tracker** — enter budget allocated per work package. Even a top-level total is enough to enable budget overrun detection.

### Step 5 — Enable Atlas

Go to **Dashboard → Atlas panel → Enable**. The first observation cycle runs within 60 seconds. Check the **Activity** feed to confirm it is picking up the project.

---

## 4. Feeding Data to Atlas

Atlas can only act on data that exists in the system. The more you feed it, the better it manages. Here is the priority order for data input:

### Highest impact: Meeting notes via CatchUp

**CatchUp** is the fastest data entry point. Paste the full text of a meeting email, WhatsApp thread, site instruction, or progress report. CatchUp extracts:
- Tasks with owners and due dates
- RFIs that need to be logged
- Risks that were mentioned
- Calendar events
- Key decisions as notes

You can also paste or drag images (site photos, whiteboard shots) — the vision model describes them and includes the description in the extraction.

**Workflow after every site meeting:**
1. Open **CatchUp**
2. Paste the meeting minutes or your notes
3. Review what was extracted
4. Click **Apply** — tasks, events, and notes are created instantly

### High impact: Uploading contract documents

Uploaded documents go into the Knowledge Base and become searchable. When you ask Atlas a question in chat, it searches these documents for relevant context before answering.

Upload order of priority:
1. Main contract (scope, obligations, deadlines)
2. Programme / schedule
3. Specification sections relevant to current phase
4. Previous RFI log (if transferring from another system)
5. Meeting minutes chronologically

**Naming tip:** use `YYYY-MM-DD_type_description.pdf` — the date prefix lets Atlas understand recency when answering questions like "what was decided last month?".

### Medium impact: Manual register entries

When you receive an RFI, log it the moment it arrives — do not batch. Each entry gives Atlas a data point it can monitor. A 30-second log now saves a missed deadline later.

Same for submittals: log them when submitted, set the required review date. Atlas will start flagging the overdue ones automatically.

### Low impact but useful: Project description and status updates

Update the project **Phase** and **Description** whenever the project moves to a new stage. Atlas uses these in its planning prompt.

---

## 5. Making Atlas Actually Manage the Project

This is the section most people skip and then wonder why the AI "isn't doing anything useful". Atlas needs configuration, not just data.

### Rule 1 — Keep tasks current and dated

Atlas's urgency score is driven by overdue and stalled tasks. If your task list has no due dates, Atlas sees zero urgency and takes no action. Every task should have:
- A realistic due date
- A status that reflects reality (move it to In Progress when you start it)

Stalled detection triggers after 7 days with no update. If a task genuinely takes 3 weeks, break it into weekly sub-tasks so Atlas can see progress.

### Rule 2 — Use the RFI register, not email tracking

Every RFI should be in the register with a **Response Due** date. Atlas monitors `daysOverdue` on each RFI and flags them in its planning context. If you track RFIs only in email, Atlas is blind to them.

### Rule 3 — Set up workflow rules for your patterns

Go to **Automations → Workflow Rules → New Rule**. Create rules for the failure modes you know happen on your projects:

| You know this happens | Create this rule |
| --- | --- |
| Subcontractor ignores RFIs past 14 days | RFI overdue 14d → Create follow-up task |
| Finance team submits over-budget | Budget overrun 15% → Send Telegram alert |
| Critical risks get forgotten | Risk critical → Send Telegram alert |
| Submittal reviews stall for weeks | Submittal overdue 7d → Create chase task |

Rules run every observation cycle with a 24-hour cooldown per project. They create the follow-up tasks so you do not have to remember.

### Rule 4 — Enable the right playbooks

Go to **Automations → Registered Playbooks**. Enable:
- **Overdue Chase** — flags overdue tasks and suggests follow-ups
- **RFI Workflow** — processes new RFIs for response routing
- **Weekly Digest** — Monday morning briefing pushed to Telegram
- **Project Health Check** — weekly health score and risk summary

Leave **Meeting Minutes** enabled — it fires whenever you run Meeting Intelligence and auto-creates action items.

### Rule 5 — Use autopilot on low-risk projects

For internal projects or phases where you trust Atlas completely, enable **Autopilot** on the project (Project → header toggle). Atlas will take actions without waiting for approval, making it genuinely autonomous on that project.

Keep approval gates on client-facing projects where an incorrect RFI or risk entry would be embarrassing.

### Rule 6 — Set up Telegram (for when you're away from the desk)

Atlas talks to you in the app itself now — a chat message when you're at your desk, a Windows
toast when you're nearby but not looking at the window (see **Your presence**, above). Telegram
is specifically the channel for when you're **away**:
- A daily digest every morning before you open the app, if you're not already at your desk
- Critical events pushed immediately (budget overrun, critical risk detected) when you're off site
- Atlas can ask you YES/NO questions when you are on site and you can respond from your phone
- The answer is queued — Atlas acts on it within the next 60-second cycle

Set **Settings → AI → Your presence** to **Away** before you step out, or leave it on **Auto** and
let Atlas work it out from whether the app window is focused. Either way, this is what makes it a
real PM assistant that reaches you wherever you actually are, rather than a dashboard you have to
remember to check.

### Rule 7 — Use chat for complex one-off tasks

The autonomous agent is best at repetitive monitoring. Use **chat** for tasks that require judgement or cross-document reasoning:

- "Based on the contract documents, what are our notice obligations for this delay?"
- "Summarise all RFIs from spec section 15 — is there a pattern?"
- "Draft a site instruction for the concrete mix change we discussed"
- "What tasks are blocking the steel erection milestone?"

Atlas will search the knowledge base, reason across the data, and give you a specific answer — not a generic one.

---

## 6. Automations — Playbooks and Rules

### Playbooks

Playbooks are multi-step automation workflows that run on a schedule, on an event, or when a threshold is crossed. They are pre-built and cannot be edited, but can be enabled/disabled and triggered manually.

| Playbook | Trigger | What it does |
| --- | --- | --- |
| Weekly Digest | Every Monday 07:00 | Summarises last week + this week's focus, pushes to Telegram |
| Overdue Chase | Threshold: overdue > 2 | Creates follow-up tasks for overdue items |
| RFI Workflow | Event: rfi:created | Routes new RFI for response, sets reminder |
| Submittal Chase | Threshold: overdue submittals | Creates review chase tasks |
| Project Health Check | Weekly | Scores project health, pushes summary |
| Meeting Minutes | Event: meeting analysed | Extracts action items, creates tasks |
| Doc Scaffold | Event: project:created | Creates standard task structure for new project |

### Workflow Rules

Rules are simpler and user-defined. Each rule is: **When [condition] Then [action]**.

**Conditions:**
- Task overdue by ≥ X days
- RFI unanswered ≥ X days
- Budget overrun > X%
- Submittal overdue for review
- Critical risk detected

**Actions:**
- Create a follow-up task
- Create a risk item
- Create a status note
- Send Telegram alert

Rules have a 24-hour cooldown per project — they will not spam you. Use the **Suggested Rules** section in Automations to add construction-standard templates in one click.

---

## 7. Registers — RFI, Submittal, Risk, Transmittal

### RFI Register

Fields: Subject, Spec section, Priority, Status (Draft/Open/Answered/Closed), Date Sent, Response Due, Answered Date, Assignee.

- Log every RFI the day it is sent
- Set a realistic Response Due date (check your contract — typical 7–14 days)
- Atlas flags RFIs where `daysOverdue > 0` in every observation cycle
- Export to CSV for sending to client or contractor

### Submittal Register

Fields: Title, Type (Shop Drawing/Sample/Product Data), Spec section, Status, Submitted Date, Required Review Date, Returned Date, Revision.

- Log submittals when you send them
- Set Required Review Date per contract (typically 14–21 days)
- Atlas flags overdue reviews automatically

### Risk Register

Fields: Title, Description, Likelihood (1–5), Impact (1–5), Score (auto), Status, Owner.

- Score = Likelihood × Impact (1–25)
- Critical = score ≥ 15 (red)
- High = score ≥ 9 (amber)
- Atlas flags critical risks every cycle and can send Telegram alerts

### Transmittal Register

Transmittals are stored as notes with structured metadata. Each transmittal has a drawing register (drawing number, title, revision, copies).

- Use for outgoing document packages to client or contractor
- Print cover sheet directly from the register
- CSV export for your records

### Change Orders

Fields: Title, Description, Amount, Status (Pending/Approved/Rejected), Date Submitted, Date Decided.

- Track all scope and cost changes
- Atlas can create change order entries from chat: "Log a change order for the additional earthworks, estimated €45,000"

---

## 8. Daily Workflow

### Morning (5 minutes)

1. **Telegram digest arrives** — read Atlas's summary of yesterday's actions and today's top priorities
2. Open app → **Dashboard** — check the Atlas Briefing Card and health scores
3. Scan the **Activity** feed for any actions Atlas took overnight
4. Approve or reject any pending approval requests

### During the day

- When an RFI arrives: log it in the RFI Register immediately (30 seconds)
- After a site visit or meeting: paste notes into **CatchUp**
- When you spot a risk: tell Atlas in chat — "Log a risk: the piling contractor is behind schedule, likelihood 4, impact 4"
- When a submittal is sent: log it with the required review date

### End of day (2 minutes)

- Check the **Activity** feed — what did Atlas do today?
- Update any tasks that moved forward
- If something important happened that is not captured, tell Atlas in chat

---

## 9. Chat Prompting Reference

### Creating records

```
"Log an RFI about the concrete mix design for spec section 03300, 
 response required in 14 days, priority high"

"Create a risk: the steel delivery is delayed 3 weeks, 
 likelihood 4, impact 5"

"Add a change order: scope increase for additional drainage works, 
 amount €28,500, status pending"

"Create tasks for all action items from today's progress meeting: 
 [paste meeting text]"
```

### Querying your data

```
"What RFIs are currently overdue and by how many days?"

"Which tasks are blocking the structural completion milestone?"

"What risks are rated critical on the Kópavogur School project?"

"Search the contract for our obligations on design changes"

"Based on the meeting minutes, who is responsible for the 
 drainage design submission?"
```

### Analysis and reporting

```
"Summarise the current project status for a client update"

"What were the top 5 issues raised in the last 3 months of meeting minutes?"

"Is our current spending on track? Compare budget to actuals."

"What should I focus on this week across all projects?"

"Draft a weekly progress report for the Kópavogur project"
```

### Bulk creation from documents

```
"Extract all action items from these meeting minutes and create tasks: 
 [paste full minutes]"

"From this RFI log [paste], create RFI entries for all items 
 that are still open"

"Based on the programme, create calendar events for all 
 milestone dates"
```

---

## 10. Troubleshooting

### Atlas is not taking any actions

Check in order:
1. **Atlas enabled?** Dashboard → Atlas panel → toggle should be ON
2. **Projects have tasks with due dates?** Atlas urgency is zero on projects with no overdue/stalled items
3. **All projects have a brief?** Missing brief reduces urgency and limits planning quality
4. **Local AI running?** Settings → AI Status → the local model indicator should be green
5. **Activity feed** — if Atlas is running, every cycle (even "no action") is logged. If the feed is empty, Atlas is not initialising.

### Atlas creates tasks but they are too generic

This means it has low context. Fix it by:
- Writing a proper project brief (see Section 3, Step 2)
- Uploading relevant documents to the Knowledge Base
- Making sure RFI and risk registers have real entries

### Chat responses are slow

First response after startup is always slow (model load: 30–60s). Subsequent responses should be 2–5 seconds. If consistently slow, check Ollama is not competing with other GPU/CPU workloads.

### Chat does not create the record I asked for

Atlas executes actions via tool calls. If a creation silently fails:
1. Check the exact project name matches — Atlas looks up the project by name (partial match is supported but exact is better)
2. Use cloud mode for complex multi-step requests — local models have smaller context windows

### Workflow rule is not triggering

- Rule must be **enabled** (toggle ON in Automations → Rules)
- Condition must be met — check the actual data (e.g. RFI actually overdue by more than the threshold days)
- 24-hour cooldown per project — if it triggered today, it will not trigger again until tomorrow
- Check the Activity feed to see if the rule logged an action
