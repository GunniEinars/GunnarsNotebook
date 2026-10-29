/**
 * B3 v1 — P-6 contract, implemented in Rust for P-8a storage.
 *
 * PURE. No Tauri, no IPC, no database, no provider. Every function here is a
 * deterministic transformation of its arguments, so the same rules can be
 * pinned by fixtures that BOTH this module and `b3Proposals.ts` consume.
 *
 * WHY TWO IMPLEMENTATIONS, AND WHICH ONE WINS
 *
 * The TypeScript module is the accepted P-6 design contract and the extractor
 * previews with it. The Rust module is the STORAGE authority: the upsert must
 * recompute the item text, hash, token, quote offset and keys from the saved
 * meeting blob, because a caller-supplied key is not evidence. Two
 * implementations of an identity rule drift unless a fixture pins them, so
 * `src-tauri/tests/fixtures/b3-contract-parity.json` is the shared corpus.
 *
 * The safety direction is deliberately asymmetric (owner decision, P-8a):
 *
 *   If TypeScript detects a hedge, Rust must not admit the corresponding
 *   actionable proposal. Rust may reject MORE than TypeScript; it may never be
 *   weaker on the verified corpus.
 *
 * A Rust refusal is a safe outcome (no row, no task). A Rust acceptance of a
 * hedge TypeScript saw would be the exact failure the certainty rule exists to
 * prevent, so the parity test asserts the one-way implication, not equality.
 *
 * WHAT THIS MODULE DOES NOT DO
 *
 *   • It does not read or write a database, a meeting, a proposal or a task.
 *   • It does not execute, approve or claim anything.
 *   • It does not call a model and does not re-run the natural-language date
 *     parser: the app resolves the phrase (ADR-02 §4.4 / Revision 4 §1.8) and
 *     Rust checks presence, uniqueness, offset, ISO validity and basis.
 *
 * IDENTITY (ADR-02 §3.3, Revision 4 §1.2)
 *
 *   token        id:<raw persisted id> | no:<normalised itemNo> | (none: refused)
 *   anchor       meeting|enc(meetingId)|itemTextHash|quoteOffset|enc(tool)|enc(field)
 *   supersedeKey anchor|enc(token)
 *   valueKey     normaliseItemText(title)
 *   dedupeKey    supersedeKey|enc(valueKey)|enc(occurrenceId)
 *   promotionKey anchor|enc(valueKey)|enc(occurrenceId)
 *
 * All offsets and lengths are Unicode scalar values — never UTF-16 code units
 * and never bytes. `á é í ó ú ý þ æ ö ð` are two UTF-8 bytes each, so a byte
 * slice is a panic on exactly the content this app exists for.
 */

use std::collections::HashSet;

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

// ── Vocabulary ───────────────────────────────────────────────────────────────

/// The quote bound is Unicode scalar values (ADR-02 §4.2). There is deliberately
/// no MINIMUM: a non-empty quote that occurs exactly once is valid evidence.
pub const MAX_QUOTE_SCALARS: usize = 500;

/// A task title is bounded (ADR-02 §10 item 11).
pub const MAX_TITLE_CHARS: usize = 300;

/// The v1 apply allowlist. The renderer duplicates this for its pre-apply
/// re-check; Rust is authoritative and refuses anything else at storage time.
pub const V1_TOOL_ALLOWLIST: &[&str] = &["create_task"];

pub const SOURCE_KIND_MEETING: &str = "meeting";

// ── Rejection ────────────────────────────────────────────────────────────────

/// A deterministic refusal. `code` is the stable contract identifier (the same
/// vocabulary `ProposalRejectionCode` uses in TypeScript); `reason` is the
/// human sentence. Never a raw SQLite string — a half-applied schema failure is
/// a different class and is reported by the readiness probe.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejection {
    pub code: &'static str,
    pub reason: String,
}

impl Rejection {
    pub fn new(code: &'static str, reason: impl Into<String>) -> Self {
        Self {
            code,
            reason: reason.into(),
        }
    }
}

impl std::fmt::Display for Rejection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.reason)
    }
}

impl std::error::Error for Rejection {}

impl From<Rejection> for String {
    fn from(value: Rejection) -> Self {
        value.to_string()
    }
}

pub type ContractResult<T> = Result<T, Rejection>;

// ── Raw meeting item ─────────────────────────────────────────────────────────

/// One item exactly as it is stored in `meeting_minutes.data.items[]`.
///
/// All fields are plain `String` because the blob is user data: a hand-edited or
/// legacy row may hold a number, a boolean or an object. The caller converts the
/// JSON with `json_string`, which keeps the TS `rawText` semantics (strings as
/// themselves, scalars stringified, everything else empty).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RawItem {
    pub id: String,
    pub item_no: String,
    pub topic: String,
    pub content: String,
    pub action_by: String,
    pub date_required: String,
}

/// The same `rawText` coercion `b3Proposals.ts` uses. `null`/objects/arrays are
/// empty, never `"[object Object]"`.
pub fn json_string(value: Option<&serde_json::Value>) -> String {
    match value {
        None | Some(serde_json::Value::Null) => String::new(),
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Number(n)) => n.to_string(),
        Some(serde_json::Value::Bool(b)) => b.to_string(),
        Some(_) => String::new(),
    }
}

/// Read the canonical raw meeting view from a stored blob.
///
/// `legacy` is true when `items[]` is absent or empty and the blob still carries
/// `decisions[]`/`actionItems[]`. Legacy items are report-only: they have no
/// durable per-item identity, and extraction must never write one. An empty blob
/// with no legacy arrays is `legacy=false` and simply has no items.
pub fn raw_meeting_items(data: &serde_json::Value) -> (Vec<RawItem>, bool) {
    let items: Vec<RawItem> = data
        .get("items")
        .and_then(|v| v.as_array())
        .map(|rows| {
            rows.iter()
                .map(|row| RawItem {
                    id: json_string(row.get("id")),
                    item_no: json_string(row.get("itemNo")),
                    topic: json_string(row.get("topic")),
                    content: json_string(row.get("content")),
                    action_by: json_string(row.get("actionBy")),
                    date_required: json_string(row.get("dateRequired")),
                })
                .collect()
        })
        .unwrap_or_default();
    let has_legacy = ["decisions", "actionItems"].iter().any(|key| {
        data.get(*key)
            .and_then(|v| v.as_array())
            .map(|rows| !rows.is_empty())
            .unwrap_or(false)
    });
    let legacy = items.is_empty() && has_legacy;
    (items, legacy)
}

/// The ids actually persisted in the stored blob. A `coerceItem`-generated id
/// exists only in memory and is never in this set (M-6).
pub fn persisted_item_ids(items: &[RawItem]) -> HashSet<String> {
    items
        .iter()
        .map(|item| item.id.trim().to_string())
        .filter(|id| !id.is_empty())
        .collect()
}

// ── Normalisation (ADR-02 §4.1 — exactly seven steps) ───────────────────────

/// ECMAScript `\s` (the TS normaliser's whitespace set). Rust's
/// `char::is_whitespace` is Unicode White_Space, which additionally includes
/// U+0085 and excludes U+FEFF — both differences would change the hashed bytes.
fn is_js_whitespace(c: char) -> bool {
    matches!(c,
        '\u{0009}'..='\u{000D}'
        | '\u{0020}'
        | '\u{00A0}'
        | '\u{1680}'
        | '\u{2000}'..='\u{200A}'
        | '\u{2028}'
        | '\u{2029}'
        | '\u{202F}'
        | '\u{205F}'
        | '\u{3000}'
        | '\u{FEFF}')
}

fn trim_js(value: &str) -> &str {
    value.trim_matches(is_js_whitespace)
}

fn collapse_js_whitespace(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut pending_space = false;
    for c in value.chars() {
        if is_js_whitespace(c) {
            pending_space = true;
        } else {
            if pending_space {
                out.push(' ');
                pending_space = false;
            }
            out.push(c);
        }
    }
    out
}

fn fold_typography(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        let folded = match c {
            // Every dash variant -> ASCII '-'.
            '\u{2010}'..='\u{2015}' | '\u{2212}' | '-' => '-',
            // Curly single quotes/apostrophes -> ASCII.
            '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' | '\u{2032}' => '\'',
            // Curly double quotes -> ASCII.
            '\u{201C}' | '\u{201D}' | '\u{201E}' | '\u{201F}' | '\u{2033}' => '"',
            other => other,
        };
        out.push(folded);
    }
    out
}

/// THE one B3 normaliser: NFC, typographic folding, whitespace collapse, trim,
/// lowercase, NFC again.
///
/// The second NFC is load-bearing: lowercasing can introduce a decomposed
/// sequence (`İ` -> `i` + U+0307), and the output must be canonical on both
/// sides or TS and Rust would hash different bytes for the same visible text.
pub fn normalise_item_text(value: &str) -> String {
    let step1: String = value.nfc().collect();
    let folded = fold_typography(&step1);
    let collapsed = collapse_js_whitespace(&folded);
    let trimmed = trim_js(&collapsed);
    let lowered = trimmed.to_lowercase();
    lowered.nfc().collect()
}

/// The `no:` component: the same normaliser applied to the trimmed itemNo.
pub fn normalise_item_no(value: &str) -> String {
    normalise_item_text(value)
}

/// How many Unicode scalar values a string contains (not UTF-16 units, not bytes).
pub fn scalar_len(value: &str) -> usize {
    value.chars().count()
}

/// The canonical `itemText`: normalised topic + newline + normalised content,
/// with an empty part omitted.
pub fn meeting_item_text(topic: &str, content: &str) -> String {
    let parts = [normalise_item_text(topic), normalise_item_text(content)];
    parts
        .iter()
        .filter(|part| !part.is_empty())
        .cloned()
        .collect::<Vec<String>>()
        .join("\n")
}

// ── SHA-256 ──────────────────────────────────────────────────────────────────

/// SHA-256 of the UTF-8 bytes, lowercase hex — exactly what `sha256Hex` produces.
pub fn sha256_hex(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(out, "{:02x}", byte);
    }
    out
}

/// SHA-256 of the canonical `itemText` for one raw item.
pub fn meeting_item_text_hash(item: &RawItem) -> String {
    sha256_hex(&meeting_item_text(&item.topic, &item.content))
}

// ── Item identity (Revision 4 §1.1-§1.2) ────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemIdentity {
    /// '' when the item has no saved identity and is therefore not admitted.
    pub token: String,
    /// Audit locator. In v1 it equals `token`.
    pub item_key: String,
    /// Human audit string. Never parsed for identity.
    pub item_ref: String,
    pub item_text: String,
    pub item_text_hash: String,
    pub item_no: String,
    /// '' when admitted; otherwise why this item cannot be actionable.
    pub reason: String,
}

/// Derive the saved identity of every raw item.
///
/// A persisted id outranks a unique itemNo. A generated in-memory id is not an
/// identity: it falls back to a unique persisted itemNo, or is refused. Position
/// is not an input and not an output, so a reorder cannot change a token, an
/// item hash or any key.
pub fn resolve_item_identities(
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
    legacy: bool,
) -> Vec<ItemIdentity> {
    let ids: Vec<String> = items.iter().map(|i| i.id.trim().to_string()).collect();
    let item_nos: Vec<String> = items
        .iter()
        .map(|i| normalise_item_no(&i.item_no))
        .collect();

    let mut id_counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    let mut no_counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for id in &ids {
        if !id.is_empty() {
            *id_counts.entry(id.as_str()).or_insert(0) += 1;
        }
    }
    for no in &item_nos {
        if !no.is_empty() {
            *no_counts.entry(no.as_str()).or_insert(0) += 1;
        }
    }

    items
        .iter()
        .enumerate()
        .map(|(index, item)| {
            let id = &ids[index];
            let item_no = &item_nos[index];
            let text = meeting_item_text(&item.topic, &item.content);
            let mut token = String::new();
            let mut reason = String::new();

            if legacy {
                reason =
                    "legacy meeting items are report-only until the minutes are saved once".to_string();
            } else if !id.is_empty() {
                if id_counts.get(id.as_str()).copied().unwrap_or(0) > 1 {
                    reason = "the minutes contain duplicate item identifiers".to_string();
                } else if !persisted_ids.contains(id) {
                    if !item_no.is_empty() && no_counts.get(item_no.as_str()).copied() == Some(1) {
                        token = format!("no:{}", item_no);
                    } else {
                        reason =
                            "the item id was not persisted by a save; it is not source identity"
                                .to_string();
                    }
                } else {
                    token = format!("id:{}", id);
                }
            } else if !item_no.is_empty() && no_counts.get(item_no.as_str()).copied() == Some(1) {
                token = format!("no:{}", item_no);
            } else if !id.is_empty() {
                reason =
                    "the item identifier is not a persisted, unique meeting item id".to_string();
            } else if !item_no.is_empty() {
                reason = "the item number is not unique in this meeting".to_string();
            } else {
                reason = "the item has no saved id or unique item number; save the minutes once and extract again".to_string();
            }

            let mut audit_parts: Vec<String> = Vec::new();
            audit_parts.push(if token.is_empty() {
                "untokenized".to_string()
            } else {
                token.clone()
            });
            if !item_no.is_empty() {
                audit_parts.push(format!("no:{}", item_no));
            }
            let topic = normalise_item_text(&item.topic);
            if !topic.is_empty() {
                audit_parts.push(topic);
            }

            ItemIdentity {
                token: token.clone(),
                item_key: token,
                item_ref: audit_parts.join(" · "),
                item_text: text.clone(),
                item_text_hash: sha256_hex(&text),
                item_no: item_no.clone(),
                reason,
            }
        })
        .collect()
}

/// Resolve a saved token to exactly one live raw item.
///
/// `ord:` and `legacy:` are never identities in B3 v1; they are refused rather
/// than resolved, because a positional locator would silently point at a
/// different item after one insertion.
pub fn resolve_token_index(items: &[RawItem], token: &str) -> ContractResult<usize> {
    if token.is_empty() {
        return Err(Rejection::new(
            "token_invalid",
            "the proposal has no saved item token",
        ));
    }
    if token.starts_with("ord:") || token.starts_with("legacy:") {
        return Err(Rejection::new(
            "legacy_item_refused",
            "position and legacy locators are never identity in B3 v1",
        ));
    }
    if let Some(id) = token.strip_prefix("id:") {
        if id.is_empty() {
            return Err(Rejection::new("token_invalid", "the id: token is empty"));
        }
        let matches: Vec<usize> = items
            .iter()
            .enumerate()
            .filter(|(_, item)| item.id.trim() == id)
            .map(|(index, _)| index)
            .collect();
        return single_match(matches, "the saved item id is not in this meeting", "the minutes contain duplicate item identifiers");
    }
    if let Some(raw_no) = token.strip_prefix("no:") {
        let item_no = normalise_item_no(raw_no);
        if item_no.is_empty() {
            return Err(Rejection::new("token_invalid", "the no: token is empty"));
        }
        let matches: Vec<usize> = items
            .iter()
            .enumerate()
            .filter(|(_, item)| normalise_item_no(&item.item_no) == item_no)
            .map(|(index, _)| index)
            .collect();
        return single_match(
            matches,
            "the saved item number is not in this meeting",
            "the item number is not unique in this meeting",
        );
    }
    Err(Rejection::new(
        "token_invalid",
        "a B3 v1 token must be id:<saved id> or no:<unique item number>",
    ))
}

fn single_match(
    matches: Vec<usize>,
    missing: &'static str,
    ambiguous: &'static str,
) -> ContractResult<usize> {
    match matches.len() {
        0 => Err(Rejection::new("token_unresolved", missing)),
        1 => Ok(matches[0]),
        _ => Err(Rejection::new("token_ambiguous", ambiguous)),
    }
}

// ── Key encoding (ADR-02 §3.3) ──────────────────────────────────────────────

/// `enc()`: percent-encode `%`, `|` and control characters with UPPERCASE hex,
/// so a component can never inject a separator.
pub fn encode_key_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        let code = c as u32;
        let is_control = code <= 0x1f || (0x7f..=0x9f).contains(&code);
        if c == '%' || c == '|' || is_control {
            use std::fmt::Write as _;
            let _ = write!(out, "%{:02X}", code.min(0xff));
        } else {
            out.push(c);
        }
    }
    out
}

pub fn content_anchor(
    meeting_id: &str,
    item_text_hash: &str,
    quote_offset: i64,
    tool_name: &str,
    identity_field: &str,
) -> String {
    if meeting_id.is_empty() || tool_name.is_empty() || identity_field.is_empty() {
        return String::new();
    }
    if item_text_hash.len() != 64 || !item_text_hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return String::new();
    }
    if quote_offset < 0 {
        return String::new();
    }
    [
        "meeting".to_string(),
        encode_key_component(meeting_id),
        item_text_hash.to_string(),
        quote_offset.to_string(),
        encode_key_component(tool_name),
        encode_key_component(identity_field),
    ]
    .join("|")
}

pub fn supersede_key(anchor: &str, token: &str) -> String {
    if anchor.is_empty() || token.is_empty() {
        return String::new();
    }
    format!("{}|{}", anchor, encode_key_component(token))
}

pub fn value_key(title: &str) -> String {
    normalise_item_text(title)
}

pub fn dedupe_key(supersede: &str, value: &str, occurrence: &str) -> String {
    if supersede.is_empty() {
        return String::new();
    }
    format!(
        "{}|{}|{}",
        supersede,
        encode_key_component(value),
        encode_key_component(occurrence)
    )
}

pub fn promotion_key(anchor: &str, value: &str, occurrence: &str) -> String {
    if anchor.is_empty() {
        return String::new();
    }
    format!(
        "{}|{}|{}",
        anchor,
        encode_key_component(value),
        encode_key_component(occurrence)
    )
}

/// The v1 identity field for the one actionable kind.
pub fn identity_field_for(tool_name: &str) -> &'static str {
    if tool_name == "create_task" {
        "create"
    } else {
        ""
    }
}



// ── Quote anchor (ADR-02 §4.2-§4.3) ─────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuoteAnchor {
    /// The CANONICAL slice of the item text, never the caller's raw string.
    pub quote: String,
    pub offset: i64,
    pub length: i64,
}

/// Locate a quote exactly once and return the canonical slice.
///
/// 0 occurrences -> reject; >1 -> ambiguous; empty -> missing; longer than
/// `MAX_QUOTE_SCALARS` -> refuse. There is no minimum, and overlapping
/// occurrences are counted the same way `indexOf(needle, at + 1)` counts them.
pub fn resolve_quote_anchor(item_text: &str, supplied_quote: &str) -> ContractResult<QuoteAnchor> {
    let quote = normalise_item_text(supplied_quote);
    let length = scalar_len(&quote);
    if length == 0 {
        return Err(Rejection::new("quote_missing", "the evidence quote is empty"));
    }
    if length > MAX_QUOTE_SCALARS {
        return Err(Rejection::new(
            "quote_too_long",
            format!(
                "the evidence quote is longer than {} characters",
                MAX_QUOTE_SCALARS
            ),
        ));
    }
    let offsets = scalar_occurrences(item_text, &quote);
    if offsets.is_empty() {
        return Err(Rejection::new(
            "quote_missing",
            "the evidence quote is not present in the meeting item",
        ));
    }
    if offsets.len() > 1 {
        return Err(Rejection::new(
            "quote_ambiguous",
            "the evidence quote is ambiguous in this meeting item",
        ));
    }
    let offset = offsets[0];
    Ok(QuoteAnchor {
        quote: scalar_slice(item_text, offset, length),
        offset: offset as i64,
        length: length as i64,
    })
}

/// Scalar offsets of up to two occurrences. Stops after the second, because two
/// is already ambiguous.
fn scalar_occurrences(haystack: &str, needle: &str) -> Vec<usize> {
    if needle.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let hay: Vec<char> = haystack.chars().collect();
    let pat: Vec<char> = needle.chars().collect();
    if pat.len() > hay.len() {
        return out;
    }
    let mut start = 0usize;
    while start + pat.len() <= hay.len() {
        if hay[start..start + pat.len()] == pat[..] {
            out.push(start);
            if out.len() > 1 {
                return out;
            }
        }
        start += 1;
    }
    out
}

fn scalar_slice(text: &str, offset: usize, length: usize) -> String {
    text.chars().skip(offset).take(length).collect()
}

// ── Hedging (ADR-02 §4.5 — the app-level classifier, reused) ───────────────

/// The same marker list `communications/findings.ts` owns. A second, divergent
/// vocabulary would be exactly the drift this list exists to prevent; the
/// parity fixture pins every marker.
const HEDGE_MARKERS: &[&str] = &[
    // Icelandic
    "stefn",
    "ætla",
    "ætla að",
    "ætlum að",
    "ætlar að",
    "likleg",
    "líkleg",
    "ætti",
    "kann að",
    "kannski",
    "vonan",
    "vonast",
    "vonumst",
    "vonist",
    "að því gefnu",
    "gefn",
    "ef allt gengur",
    "ræðst af",
    "bíð",
    "óviss",
    "virðist",
    "hugsan",
    "mögulega",
    "timabund",
    "hafi verið",
    // The L1 gap and its bounded variants
    "til greina",
    "reynum að",
    "reyna að",
    "reynir að",
    "reyni að",
    "reynt að",
    "reynt verður að",
    "gæti",
    "gætu",
    // Conditional / lack-of-confirmation forms
    "ef samþykki",
    "fer eftir",
    "óljós",
    "óstaðfest",
    "ekki staðfest",
    "ekki verið staðfest",
    "liggur ekki fyrir",
    "ekki liggur fyrir",
    // English
    "expect",
    "hope",
    "aim",
    "intend",
    "probably",
    "possibly",
    "perhaps",
    "maybe",
    "should be",
    "might",
    "may ",
    "could",
    "tentative",
    "provisional",
    "subject to",
    "pending",
    "assuming",
    "if all goes",
    "we believe",
    "as far as",
    "not yet",
    "still waiting",
    "to be confirmed",
    "tbc",
    "tbd",
    "unsure",
];

fn is_ascii_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

fn is_letter(c: char) -> bool {
    c.is_alphabetic()
}

/// Skip one or more JS whitespace characters. Returns the index after the run.
fn skip_whitespace(chars: &[char], mut at: usize) -> Option<usize> {
    let start = at;
    while at < chars.len() && is_js_whitespace(chars[at]) {
        at += 1;
    }
    if at == start {
        None
    } else {
        Some(at)
    }
}

/// Match a literal sequence at `at`; returns the index after it.
fn match_literal(chars: &[char], at: usize, literal: &str) -> Option<usize> {
    let lit: Vec<char> = literal.chars().collect();
    if at + lit.len() > chars.len() {
        return None;
    }
    if chars[at..at + lit.len()] == lit[..] {
        Some(at + lit.len())
    } else {
        None
    }
}

/// The negators at an ASCII word boundary (JS `\b` before the group). Requiring
/// the boundary in Rust makes neutralisation fire LESS often than TS could, i.e.
/// Rust detects MORE hedging — the safe direction.
fn negator_at(chars: &[char], at: usize) -> Option<usize> {
    if at > 0 && is_ascii_word_char(chars[at - 1]) {
        return None;
    }
    if let Some(end) = match_literal(chars, at, "ekki") {
        return Some(end);
    }
    match_literal(chars, at, "aldrei")
}

/// `ekki ... til greina` -> `ekki ... tilgreina`, so the marker cannot fire.
/// Returns the rewritten text and whether anything changed.
fn neutralise_til_greina(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < chars.len() {
        if let Some(mut at) = negator_at(&chars, i) {
            let prefix_end = at;
            let mut words = 0usize;
            let mut matched: Option<(usize, usize)> = None; // (tail_start, tail_end)
            loop {
                // Try the tail at this position.
                if let Some(after_ws) = skip_whitespace(&chars, at) {
                    if let Some(after_til) = match_literal(&chars, after_ws, "til") {
                        if let Some(after_ws2) = skip_whitespace(&chars, after_til) {
                            if let Some(after_greina) = match_literal(&chars, after_ws2, "greina") {
                                matched = Some((after_ws, after_greina));
                                break;
                            }
                        }
                    }
                }
                if words == 2 {
                    break;
                }
                // Consume one letter word.
                let Some(after_ws) = skip_whitespace(&chars, at) else {
                    break;
                };
                let mut word_end = after_ws;
                while word_end < chars.len() && is_letter(chars[word_end]) {
                    word_end += 1;
                }
                if word_end == after_ws {
                    break;
                }
                at = word_end;
                words += 1;
            }
            if let Some((tail_start, tail_end)) = matched {
                for c in &chars[i..tail_start] {
                    out.push(*c);
                }
                out.push_str("tilgreina");
                i = tail_end;
                continue;
            }
            // No match: emit the negator and continue after it.
            for c in &chars[i..prefix_end] {
                out.push(*c);
            }
            i = prefix_end;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// `ekki ... reyna að` -> `ekki ... reynad`, so the marker cannot fire.
fn neutralise_reyna_ad(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < chars.len() {
        if let Some(mut at) = negator_at(&chars, i) {
            let prefix_end = at;
            let mut words = 0usize;
            let mut matched: Option<(usize, usize)> = None; // (að_start, after)
            loop {
                if let Some(after_ws) = skip_whitespace(&chars, at) {
                    if let Some(after_reyn) = match_literal(&chars, after_ws, "reyn") {
                        let mut end = after_reyn;
                        while end < chars.len() && is_letter(chars[end]) {
                            end += 1;
                        }
                        if let Some(after_ws2) = skip_whitespace(&chars, end) {
                            if let Some(after_ad) = match_literal(&chars, after_ws2, "að") {
                                matched = Some((after_ws2, after_ad));
                                break;
                            }
                        }
                    }
                }
                if words == 3 {
                    break;
                }
                let Some(after_ws) = skip_whitespace(&chars, at) else {
                    break;
                };
                let mut word_end = after_ws;
                while word_end < chars.len() && is_letter(chars[word_end]) {
                    word_end += 1;
                }
                if word_end == after_ws {
                    break;
                }
                at = word_end;
                words += 1;
            }
            if let Some((ad_start, after_ad)) = matched {
                for c in &chars[i..ad_start] {
                    out.push(*c);
                }
                out.push_str("ad");
                i = after_ad;
                continue;
            }
            for c in &chars[i..prefix_end] {
                out.push(*c);
            }
            i = prefix_end;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// `\bekki(?:\s+\p{L}+){0,3}\s+staðfest` — a bounded "not confirmed" shape whose
/// auxiliary may sit between the negator and `staðfest`.
fn has_ekki_stadfest(chars: &[char]) -> bool {
    let mut i = 0usize;
    while i < chars.len() {
        if let Some(mut at) = negator_at(chars, i) {
            for _ in 0..=3 {
                if let Some(after_ws) = skip_whitespace(chars, at) {
                    if match_literal(chars, after_ws, "staðfest").is_some() {
                        return true;
                    }
                    let mut word_end = after_ws;
                    while word_end < chars.len() && is_letter(chars[word_end]) {
                        word_end += 1;
                    }
                    if word_end == after_ws {
                        break;
                    }
                    at = word_end;
                } else {
                    break;
                }
            }
        }
        i += 1;
    }
    false
}

/// Does this excerpt hedge? Case-insensitive, on the exact text the model quoted.
///
/// This is an intentional port of the TS classifier (one vocabulary, one set of
/// negation rules). Rust is allowed to be stricter; it must never be weaker.
pub fn contains_hedging(text: &str) -> bool {
    let lowered = text.to_lowercase();
    let mut haystack = collapse_js_whitespace(&lowered);
    if haystack.trim().is_empty() {
        return false;
    }
    haystack = neutralise_til_greina(&haystack);
    haystack = neutralise_reyna_ad(&haystack);
    if HEDGE_MARKERS.iter().any(|marker| haystack.contains(marker)) {
        return true;
    }
    let chars: Vec<char> = haystack.chars().collect();
    has_ekki_stadfest(&chars)
}

// ── Dates (ADR-02 §4.4 / Revision 4 §1.9) ──────────────────────────────────

pub fn is_leap_year(year: i32) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

/// A strict `YYYY-MM-DD` real calendar day.
pub fn is_iso_day(value: &str) -> bool {
    if value.len() != 10 {
        return false;
    }
    let bytes = value.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let Ok(year) = value[0..4].parse::<i32>() else {
        return false;
    };
    let Ok(month) = value[5..7].parse::<u32>() else {
        return false;
    };
    let Ok(day) = value[8..10].parse::<u32>() else {
        return false;
    };
    if !(1..=12).contains(&month) || day < 1 {
        return false;
    }
    let days = [
        31,
        if is_leap_year(year) { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    day <= days[(month - 1) as usize]
}

/// Normalise one stored day-ish value the way `minutesDay` does, restricted to
/// values Rust can resolve WITHOUT guessing: an ISO day, an RFC 3339 timestamp,
/// a naive ISO timestamp, or an epoch-millisecond number.
///
/// A free-text English/Icelandic date string is deliberately NOT parsed here: the
/// app owns the date parser (`resolveCommunicationDate`), and a second parser
/// would be the drift this contract exists to prevent. Returning '' makes a
/// `meeting_date` basis refuse rather than invent a day.
fn normalise_day_value(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Null => String::new(),
        serde_json::Value::Number(n) => {
            let Some(ms) = n.as_i64() else {
                return String::new();
            };
            if ms <= 0 {
                return String::new();
            }
            match Local.timestamp_millis_opt(ms) {
                chrono::LocalResult::Single(dt) => dt.date_naive().format("%Y-%m-%d").to_string(),
                _ => String::new(),
            }
        }
        serde_json::Value::String(raw) => {
            let s = raw.trim();
            if s.is_empty() {
                return String::new();
            }
            if is_iso_day(s) {
                return s.to_string();
            }
            if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
                return dt.with_timezone(&Local).date_naive().format("%Y-%m-%d").to_string();
            }
            if let Ok(dt) = NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S") {
                return dt.date().format("%Y-%m-%d").to_string();
            }
            String::new()
        }
        _ => String::new(),
    }
}

/// The meeting day: the flattened column first, then the blob's `date`, then
/// `meetingDate` — the order `minutesDay` uses.
pub fn minutes_day(meeting_date_column: &str, data: &serde_json::Value) -> String {
    let column = normalise_day_value(&serde_json::Value::String(meeting_date_column.to_string()));
    if !column.is_empty() {
        return column;
    }
    if let Some(date) = data.get("date") {
        let value = normalise_day_value(date);
        if !value.is_empty() {
            return value;
        }
    }
    data.get("meetingDate")
        .map(normalise_day_value)
        .unwrap_or_default()
}

// ── Field evidence (Revision 4 §1.8) ───────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FieldEvidence {
    pub source: String,
    pub quote: String,
    pub offset: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DueDateEvidence {
    pub source: String,
    pub quote: String,
    pub offset: i64,
    pub basis: String,
}



pub fn source_text_for(item: &RawItem, item_text: &str, source: &str) -> Option<String> {
    match source {
        "item" => Some(item_text.to_string()),
        "actionBy" => Some(normalise_item_text(&item.action_by)),
        "dateRequired" => Some(normalise_item_text(&item.date_required)),
        _ => None,
    }
}

/// Validate one supplied field evidence against its named canonical source.
///
/// `value` is the frozen `tool_args` value. For `assignee` it must match the
/// named source under the one normaliser; an `actionBy` source must be the WHOLE
/// trimmed value (v1 does not split owners). For `dueDate` the caller checks ISO
/// validity and basis separately — Rust does not claim the phrase MEANS the day
/// (Revision 4 §1.8).
pub fn validate_field_evidence(
    field: &'static str,
    source: &str,
    supplied_quote: &str,
    supplied_offset: i64,
    value: &str,
    item: &RawItem,
    item_text: &str,
) -> ContractResult<FieldEvidence> {
    let allowed: &[&str] = if field == "assignee" {
        &["actionBy", "item"]
    } else {
        &["dateRequired", "item"]
    };
    if !allowed.contains(&source) {
        return Err(Rejection::new(
            "field_evidence_source_invalid",
            format!("\"{}\" evidence must come from {}", field, allowed.join(" or ")),
        ));
    }
    let Some(source_text) = source_text_for(item, item_text, source) else {
        return Err(Rejection::new(
            "field_evidence_quote_missing",
            format!("\"{}\" evidence names an unknown source", field),
        ));
    };
    if source_text.is_empty() {
        return Err(Rejection::new(
            "field_evidence_quote_missing",
            format!(
                "\"{}\" evidence names a source that is empty in this meeting item",
                field
            ),
        ));
    }
    let anchor = match resolve_quote_anchor(&source_text, supplied_quote) {
        Ok(anchor) => anchor,
        Err(e) if e.code == "quote_ambiguous" => {
            return Err(Rejection::new(
                "field_evidence_ambiguous",
                format!("\"{}\" evidence is ambiguous in its source", field),
            ))
        }
        Err(_) => {
            return Err(Rejection::new(
                "field_evidence_quote_missing",
                format!("\"{}\" evidence is not present in its source", field),
            ))
        }
    };
    if supplied_offset < 0 || supplied_offset != anchor.offset {
        return Err(Rejection::new(
            "field_evidence_offset_mismatch",
            format!("\"{}\" evidence offset does not match its canonical quote", field),
        ));
    }
    if field == "assignee" {
        let expected = if source == "actionBy" {
            normalise_item_text(&item.action_by)
        } else {
            anchor.quote.clone()
        };
        if normalise_item_text(value) != expected {
            return Err(Rejection::new(
                "field_value_mismatch",
                if source == "actionBy" {
                    "the assignee must be the whole trimmed actionBy value when actionBy is the source"
                } else {
                    "the assignee does not match its evidence quote"
                },
            ));
        }
    }
    Ok(FieldEvidence {
        source: source.to_string(),
        quote: anchor.quote,
        offset: anchor.offset,
    })
}

// ── Occurrence (Revision 4 §1.5) ────────────────────────────────────────────

/// One stored proposal row, reduced to the fields the occurrence/terminal rules
/// read. `content_anchor` and `promotion_key` are computed by the caller from the
/// stored columns, not read from a caller-supplied string.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryRow {
    pub id: String,
    pub status: String,
    /// The STORED `dedupe_key` column. Never reconstructed for matching: the
    /// stored key is the identity, a rebuilt one is a guess.
    pub dedupe_key: String,
    pub content_anchor: String,
    pub value_key: String,
    pub occurrence_id: String,
    pub source_item_token: String,
    pub result_type: String,
    pub has_task_link: bool,
    pub item_text_hash: String,
    pub quote_offset: i64,
    pub source_quote: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IncomingIdentity {
    pub content_anchor: String,
    pub value_key: String,
    pub item_token: String,
}

/// Does a terminal token still identify the SAME live content item?
///
/// `Some(true)` -> same item; `Some(false)` -> a different live item; `None` ->
/// the token does not resolve, which is treated as "cannot distinguish" (block).
fn token_pair_resolves_to_same_item(
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
    prior_token: &str,
    incoming_token: &str,
) -> Option<bool> {
    if prior_token.is_empty() {
        return None;
    }
    let mut incoming_index: Option<usize> = None;
    if let Some(id) = incoming_token.strip_prefix("id:") {
        if !persisted_ids.contains(id) {
            return Some(false);
        }
        let Ok(index) = resolve_token_index(items, incoming_token) else {
            return Some(false);
        };
        incoming_index = Some(index);
    }
    if prior_token == incoming_token {
        return Some(true);
    }
    if !prior_token.starts_with("no:") || !incoming_token.starts_with("id:") {
        return Some(false);
    }
    let Ok(prior) = resolve_token_index(items, prior_token) else {
        return Some(false);
    };
    Some(Some(prior) == incoming_index)
}

/// Validate an occurrence id against history. `''` is always valid.
pub fn validate_occurrence(
    occurrence_id: &str,
    history: &[HistoryRow],
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
    incoming: &IncomingIdentity,
) -> ContractResult<()> {
    if occurrence_id.is_empty() {
        return Ok(());
    }
    let Some(parent) = history.iter().find(|row| row.id == occurrence_id) else {
        return Err(Rejection::new(
            "occurrence_invalid",
            "the occurrence id does not name a proposal in this history",
        ));
    };
    if parent.status == "applied" || parent.status == "denied" {
        return Err(Rejection::new(
            "occurrence_invalid",
            "an applied or denied proposal can never be an occurrence parent",
        ));
    }
    if parent.status != "failed" && parent.status != "expired" {
        return Err(Rejection::new(
            "occurrence_invalid",
            "an occurrence parent must be a terminal failed or expired proposal",
        ));
    }
    if history
        .iter()
        .any(|row| row.occurrence_id == parent.id)
    {
        return Err(Rejection::new(
            "occurrence_invalid",
            "this terminal proposal was already re-raised; cite the latest proposal in the chain",
        ));
    }
    if parent.content_anchor != incoming.content_anchor {
        return Err(Rejection::new(
            "occurrence_invalid",
            "the occurrence parent has a different content anchor",
        ));
    }
    if parent.value_key != incoming.value_key {
        return Err(Rejection::new(
            "occurrence_invalid",
            "the occurrence parent has a different value",
        ));
    }
    if parent.source_item_token.is_empty() {
        return Err(Rejection::new(
            "occurrence_invalid",
            "a tokenless terminal row is never an occurrence parent",
        ));
    }
    if parent.status == "failed" {
        if !parent.occurrence_id.is_empty() {
            return Err(Rejection::new(
                "occurrence_invalid",
                "a retry row is not retryable",
            ));
        }
        if !parent.result_type.is_empty() || parent.has_task_link {
            return Err(Rejection::new(
                "occurrence_invalid",
                "only a proven no-write failure can be retried",
            ));
        }
    }
    if parent.status == "expired" && parent.has_task_link {
        return Err(Rejection::new(
            "occurrence_invalid",
            "an expired proposal with a task link is a data fault and cannot be re-raised",
        ));
    }
    match token_pair_resolves_to_same_item(
        items,
        persisted_ids,
        &parent.source_item_token,
        &incoming.item_token,
    ) {
        None => Err(Rejection::new(
            "occurrence_invalid",
            "the occurrence parent has no saved token",
        )),
        Some(false) => Err(Rejection::new(
            "occurrence_invalid",
            "the occurrence parent names a different meeting item",
        )),
        Some(true) => Ok(()),
    }
}

/// Does a terminal `applied`/`denied` row block a new proposal?
///
/// It blocks when the tokens are equal, when the terminal token no longer
/// resolves, or when the resolved item no longer matches the terminal row's
/// content. It does NOT block a distinct live duplicate-text item: two identical
/// items with distinct tokens are two items.
pub fn terminal_row_blocks(
    row: &HistoryRow,
    items: &[RawItem],
    incoming_token: &str,
) -> bool {
    if row.source_item_token.is_empty() {
        return true;
    }
    if row.source_item_token == incoming_token {
        return true;
    }
    let Ok(index) = resolve_token_index(items, &row.source_item_token) else {
        return true;
    };
    let item = &items[index];
    if meeting_item_text_hash(item) != row.item_text_hash {
        return true;
    }
    match resolve_quote_anchor(&meeting_item_text(&item.topic, &item.content), &row.source_quote) {
        Ok(anchor) => anchor.offset != row.quote_offset || anchor.quote != row.source_quote,
        Err(_) => true,
    }
}

// ── Disposition (Revision 4 §1.5 table) ────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disposition {
    Created,
    /// The same decision is already pending; one row, refreshed if needed.
    Existing,
    /// Already claimed/approved: it may be mid-execution.
    InFlight,
    /// Already decided (applied/denied) or already attempted (failed/expired).
    Terminal,
    /// The old pending row's value changed; it expires and the new row lands.
    Superseded,
    /// A pending `no:` row completed to `id:` on the same content item.
    Refreshed,
    /// Two structural dispositions collide; nothing is written.
    Conflict,
}

impl Disposition {
    pub fn as_str(self) -> &'static str {
        match self {
            Disposition::Created => "created",
            Disposition::Existing => "existing",
            Disposition::InFlight => "in_flight",
            Disposition::Terminal => "terminal",
            Disposition::Superseded => "superseded",
            Disposition::Refreshed => "refreshed",
            Disposition::Conflict => "conflict",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DispositionDecision {
    pub disposition: Disposition,
    pub reason: String,
    /// The existing row this decision refers to (existing/in_flight/terminal/
    /// superseded/refreshed). `None` for created/conflict.
    pub row_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IncomingKeys {
    pub dedupe_key: String,
    pub supersede_key: String,
    pub promotion_key: String,
    pub content_anchor: String,
    pub value_key: String,
    pub item_token: String,
    pub occurrence_id: String,
}

fn row_promotion_key(row: &HistoryRow) -> String {
    promotion_key(&row.content_anchor, &row.value_key, &row.occurrence_id)
}

/// The one permitted completion: `no:<itemNo>` -> `id:<id>` on the SAME live
/// content item, with the same promotion key (content + value + occurrence).
pub fn is_no_to_id_promotion(
    prior_token: &str,
    prior_promotion_key: &str,
    prior_status: &str,
    incoming_token: &str,
    incoming_promotion_key: &str,
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
) -> bool {
    if prior_status != "pending" {
        return false;
    }
    if prior_promotion_key != incoming_promotion_key {
        return false;
    }
    if !prior_token.starts_with("no:") || !incoming_token.starts_with("id:") {
        return false;
    }
    if !persisted_ids.contains(&incoming_token[3..]) {
        return false;
    }
    let Ok(prior) = resolve_token_index(items, prior_token) else {
        return false;
    };
    let Ok(incoming) = resolve_token_index(items, incoming_token) else {
        return false;
    };
    prior == incoming
}

/// Decide what the upsert should do, from history only. Pure, so every row of
/// the disposition table is a unit test rather than an integration accident.
///
/// Order is load-bearing:
///   1. exact identity (dedupe key) — pending / approved / terminal;
///   2. applied/denied blocking by content anchor and token rules;
///   3. the one promotion (`no:` -> `id:` on a pending row);
///   4. value change on the same supersede key (supersede / conflict / terminal);
///   5. otherwise create.
pub fn decide_disposition(
    incoming: &IncomingKeys,
    history: &[HistoryRow],
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
) -> DispositionDecision {
    // 1. Exact repeat: same content, token, value and occurrence.
    if let Some(row) = history
        .iter()
        .find(|row| !incoming.dedupe_key.is_empty() && row.dedupe_key == incoming.dedupe_key)
    {
        let (disposition, reason) = match row.status.as_str() {
            "pending" => (Disposition::Existing, "this proposal is already pending"),
            "approved" => (
                Disposition::InFlight,
                "this proposal is already approved and being applied",
            ),
            "applied" | "denied" => (
                Disposition::Terminal,
                "this proposal has already been decided",
            ),
            "failed" | "expired" => (
                Disposition::Terminal,
                "this proposal has already been attempted; cite the latest attempt id to re-raise or retry",
            ),
            _ => (
                Disposition::Terminal,
                "this proposal has an unrecognised status; it is refused",
            ),
        };
        return DispositionDecision {
            disposition,
            reason: reason.to_string(),
            row_id: Some(row.id.clone()),
        };
    }

    // 2. A decided row for this content blocks a new one unless its token now
    //    names a DIFFERENT live item whose content still matches it.
    if let Some(row) = history.iter().find(|row| {
        (row.status == "applied" || row.status == "denied")
            && row.content_anchor == incoming.content_anchor
            && terminal_row_blocks(row, items, &incoming.item_token)
    }) {
        return DispositionDecision {
            disposition: Disposition::Terminal,
            reason: "the action for this meeting item has already been decided".to_string(),
            row_id: Some(row.id.clone()),
        };
    }

    // 3. The only promotion.
    let promotions: Vec<&HistoryRow> = history
        .iter()
        .filter(|row| {
            is_no_to_id_promotion(
                &row.source_item_token,
                &row_promotion_key(row),
                &row.status,
                &incoming.item_token,
                &incoming.promotion_key,
                items,
                persisted_ids,
            )
        })
        .collect();
    if promotions.len() > 1 {
        return DispositionDecision {
            disposition: Disposition::Conflict,
            reason:
                "two pending rows would be merged by this token completion; reconcile them by hand"
                    .to_string(),
            row_id: None,
        };
    }
    if let Some(row) = promotions.first() {
        return DispositionDecision {
            disposition: Disposition::Refreshed,
            reason: "the item number completed to its saved id".to_string(),
            row_id: Some(row.id.clone()),
        };
    }

    // 4. Same source item, different value (or a different occurrence of the
    //    same value): the supersede path.
    let same_supersede: Vec<&HistoryRow> = history
        .iter()
        .filter(|row| {
            !incoming.supersede_key.is_empty()
                && supersede_key(&row.content_anchor, &row.source_item_token)
                    == incoming.supersede_key
        })
        .collect();
    if !same_supersede.is_empty() {
        if let Some(row) = same_supersede.iter().find(|row| row.status == "pending") {
            if row.value_key == incoming.value_key {
                return DispositionDecision {
                    disposition: Disposition::Existing,
                    reason: "a proposal for this meeting item is already pending".to_string(),
                    row_id: Some(row.id.clone()),
                };
            }
            return DispositionDecision {
                disposition: Disposition::Superseded,
                reason: "superseded by newer information from the meeting".to_string(),
                row_id: Some(row.id.clone()),
            };
        }
        if let Some(row) = same_supersede.iter().find(|row| row.status == "approved") {
            if row.value_key == incoming.value_key {
                return DispositionDecision {
                    disposition: Disposition::InFlight,
                    reason: "this proposal is already approved and being applied".to_string(),
                    row_id: Some(row.id.clone()),
                };
            }
            return DispositionDecision {
                disposition: Disposition::Conflict,
                reason: "the earlier value is already approved; it may be mid-execution"
                    .to_string(),
                row_id: Some(row.id.clone()),
            };
        }
        if let Some(row) = same_supersede
            .iter()
            .find(|row| row.status == "applied" || row.status == "denied")
        {
            return DispositionDecision {
                disposition: Disposition::Terminal,
                reason: "the action for this meeting item has already been decided".to_string(),
                row_id: Some(row.id.clone()),
            };
        }
        // Only failed/expired rows remain: a new value is a new proposal.
    }

    DispositionDecision {
        disposition: Disposition::Created,
        reason: String::new(),
        row_id: None,
    }
}

#[cfg(test)]
mod tests {
    //! The shared fixture corpus is the parity gate. The Rust arm asserts the
    //! ONE-WAY hedge guarantee: every case TypeScript calls hedged is hedged
    //! here. Rust may be stricter; it may never be weaker.
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        normalisation: Vec<NormalisationCase>,
        item_text: Vec<ItemTextCase>,
        hashes: Vec<HashCase>,
        keys: Vec<KeyCase>,
        quotes: Vec<QuoteCase>,
        identities: Vec<IdentityCase>,
        hedging: Vec<HedgeCase>,
        meeting_days: Vec<MeetingDayCase>,
    }

    #[derive(Deserialize)]
    struct NormalisationCase {
        input: String,
        expected: String,
    }

    #[derive(Deserialize)]
    struct ItemTextCase {
        topic: String,
        content: String,
        expected: String,
    }

    #[derive(Deserialize)]
    struct HashCase {
        text: String,
        expected: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct KeyCase {
        meeting_id: String,
        item_text_hash: String,
        quote_offset: i64,
        tool_name: String,
        identity_field: String,
        item_token: String,
        title: String,
        occurrence_id: String,
        content_anchor: String,
        supersede_key: String,
        value_key: String,
        dedupe_key: String,
        promotion_key: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct QuoteCase {
        item_text: String,
        quote: String,
        ok: bool,
        #[serde(default)]
        offset: i64,
        #[serde(default)]
        length: i64,
        #[serde(default)]
        code: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct IdentityCase {
        items: Vec<FixtureItem>,
        persisted_ids: Vec<String>,
        legacy: bool,
        expected: Vec<ExpectedIdentity>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureItem {
        #[serde(default)]
        id: String,
        #[serde(default)]
        item_no: String,
        #[serde(default)]
        topic: String,
        #[serde(default)]
        content: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ExpectedIdentity {
        token: String,
        item_text_hash: String,
        reason: String,
    }

    #[derive(Deserialize)]
    struct HedgeCase {
        text: String,
        hedged: bool,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct MeetingDayCase {
        column: String,
        data: serde_json::Value,
        expected: String,
    }

    fn fixture() -> Fixture {
        let raw = include_str!("../tests/fixtures/b3-contract-parity.json");
        serde_json::from_str(raw).expect("fixture parses")
    }

    #[test]
    fn normalisation_matches_the_shared_contract() {
        for case in fixture().normalisation {
            assert_eq!(
                normalise_item_text(&case.input),
                case.expected,
                "input {:?}",
                case.input
            );
        }
    }

    #[test]
    fn item_text_matches_the_shared_contract() {
        for case in fixture().item_text {
            assert_eq!(
                meeting_item_text(&case.topic, &case.content),
                case.expected,
                "topic {:?}",
                case.topic
            );
        }
    }

    #[test]
    fn hashes_match_the_shared_contract() {
        for case in fixture().hashes {
            assert_eq!(sha256_hex(&case.text), case.expected, "text {:?}", case.text);
        }
    }

    #[test]
    fn keys_match_the_shared_contract() {
        for case in fixture().keys {
            assert_eq!(
                content_anchor(
                    &case.meeting_id,
                    &case.item_text_hash,
                    case.quote_offset,
                    &case.tool_name,
                    &case.identity_field
                ),
                case.content_anchor
            );
            assert_eq!(
                supersede_key(&case.content_anchor, &case.item_token),
                case.supersede_key
            );
            assert_eq!(value_key(&case.title), case.value_key);
            assert_eq!(
                dedupe_key(&case.supersede_key, &case.value_key, &case.occurrence_id),
                case.dedupe_key
            );
            assert_eq!(
                promotion_key(&case.content_anchor, &case.value_key, &case.occurrence_id),
                case.promotion_key
            );
        }
    }

    #[test]
    fn quote_anchors_match_the_shared_contract() {
        for case in fixture().quotes {
            match resolve_quote_anchor(&case.item_text, &case.quote) {
                Ok(anchor) => {
                    assert!(case.ok, "expected refusal ({}), got {:?}", case.code, anchor);
                    assert_eq!(anchor.offset, case.offset, "quote {:?}", case.quote);
                    assert_eq!(anchor.length, case.length, "quote {:?}", case.quote);
                }
                Err(e) => {
                    assert!(!case.ok, "expected acceptance, got {:?}", e);
                    assert_eq!(e.code, case.code, "quote {:?}", case.quote);
                }
            }
        }
    }

    #[test]
    fn identities_match_the_shared_contract() {
        for case in fixture().identities {
            let items: Vec<RawItem> = case
                .items
                .iter()
                .map(|i| RawItem {
                    id: i.id.clone(),
                    item_no: i.item_no.clone(),
                    topic: i.topic.clone(),
                    content: i.content.clone(),
                    action_by: String::new(),
                    date_required: String::new(),
                })
                .collect();
            let persisted: HashSet<String> = case.persisted_ids.iter().cloned().collect();
            let identities = resolve_item_identities(&items, &persisted, case.legacy);
            assert_eq!(identities.len(), case.expected.len());
            for (actual, expected) in identities.iter().zip(case.expected.iter()) {
                assert_eq!(actual.token, expected.token, "item ref {}", actual.item_ref);
                assert_eq!(actual.item_text_hash, expected.item_text_hash);
                assert_eq!(actual.reason, expected.reason);
            }
        }
    }

    #[test]
    fn rust_is_never_weaker_than_typescript_on_hedging() {
        let cases = fixture().hedging;
        let hedged = cases.iter().filter(|case| case.hedged).count();
        assert!(hedged >= 8, "the corpus must not go vacuous");
        for case in cases {
            if case.hedged {
                assert!(
                    contains_hedging(&case.text),
                    "Rust must detect the hedge TypeScript detects: {:?}",
                    case.text
                );
            }
            // The frozen corpus also pins exact agreement; the ONE-WAY rule is
            // what governs any case added later.
            assert_eq!(
                contains_hedging(&case.text),
                case.hedged,
                "hedge disagreement on {:?}",
                case.text
            );
        }
    }

    #[test]
    fn meeting_days_match_the_shared_contract() {
        for case in fixture().meeting_days {
            assert_eq!(
                minutes_day(&case.column, &case.data),
                case.expected,
                "column {:?}",
                case.column
            );
        }
    }

    #[test]
    fn scalar_length_counts_scalars_not_bytes() {
        assert_eq!(scalar_len("😀"), 1);
        assert_eq!(scalar_len("á"), 1);
        assert_eq!("á".len(), 2);
        assert_eq!(scalar_len("á😀"), 2);
    }

    #[test]
    fn encode_only_escapes_percent_pipe_and_controls() {
        assert_eq!(encode_key_component("a b"), "a b");
        assert_eq!(encode_key_component("100%|x"), "100%25%7Cx");
        assert_eq!(encode_key_component("a\nb"), "a%0Ab");
        assert_eq!(encode_key_component("í"), "í");
    }

    #[test]
    fn quote_anchor_does_not_use_byte_offsets() {
        let item = "😀 steypa í kjallara";
        let anchor = resolve_quote_anchor(item, "steypa").unwrap();
        assert_eq!(anchor.offset, 2, "one astral scalar plus a space");
        assert_eq!(anchor.length, 6);
    }

    #[test]
    fn occurrence_chain_rules_are_pure_and_exact() {
        let items = vec![RawItem {
            id: "i-1".to_string(),
            item_no: "1.1".to_string(),
            topic: "Steypa".to_string(),
            content: "steypa í kjallara".to_string(),
            ..Default::default()
        }];
        let persisted: HashSet<String> = ["i-1".to_string()].into_iter().collect();
        let identity = resolve_item_identities(&items, &persisted, false);
        let anchor = content_anchor("m1", &identity[0].item_text_hash, 0, "create_task", "create");
        let value = normalise_item_text("Steypa");
        let incoming = IncomingIdentity {
            content_anchor: anchor.clone(),
            value_key: value.clone(),
            item_token: "id:i-1".to_string(),
        };
        let failed = HistoryRow {
            id: "p1".to_string(),
            status: "failed".to_string(),
            dedupe_key: dedupe_key(
                &supersede_key(&anchor, "id:i-1"),
                &value,
                "",
            ),
            content_anchor: anchor.clone(),
            value_key: value.clone(),
            occurrence_id: String::new(),
            source_item_token: "id:i-1".to_string(),
            result_type: String::new(),
            has_task_link: false,
            item_text_hash: identity[0].item_text_hash.clone(),
            quote_offset: 0,
            source_quote: "steypa".to_string(),
        };
        assert!(validate_occurrence("p1", &[failed.clone()], &items, &persisted, &incoming).is_ok());

        // A retry row is not retryable.
        let retry = HistoryRow {
            occurrence_id: "p0".to_string(),
            ..failed.clone()
        };
        let err = validate_occurrence("p1", &[retry], &items, &persisted, &incoming).unwrap_err();
        assert_eq!(err.code, "occurrence_invalid");

        // A linked failure is not a proven no-write.
        let linked = HistoryRow {
            has_task_link: true,
            ..failed.clone()
        };
        let err = validate_occurrence("p1", &[linked], &items, &persisted, &incoming).unwrap_err();
        assert_eq!(err.code, "occurrence_invalid");

        // A non-tip parent is refused.
        let child = HistoryRow {
            id: "p2".to_string(),
            occurrence_id: "p1".to_string(),
            ..failed.clone()
        };
        let err = validate_occurrence("p1", &[failed.clone(), child], &items, &persisted, &incoming)
            .unwrap_err();
        assert!(err.reason.contains("already re-raised"));

        // A different value is a new proposal, not a re-raise.
        let mut different = incoming.clone();
        different.value_key = normalise_item_text("Annað");
        let err = validate_occurrence("p1", &[failed], &items, &persisted, &different).unwrap_err();
        assert!(err.reason.contains("different value"));
    }

    #[test]
    fn the_only_promotion_is_no_to_id_on_the_same_item() {
        let items = vec![RawItem {
            id: "i-1".to_string(),
            item_no: "1.1".to_string(),
            topic: "Steypa".to_string(),
            content: String::new(),
            ..Default::default()
        }];
        let persisted: HashSet<String> = ["i-1".to_string()].into_iter().collect();
        let identity = resolve_item_identities(&items, &persisted, false);
        let anchor = content_anchor("m1", &identity[0].item_text_hash, 0, "create_task", "create");
        let value = normalise_item_text("Steypa");
        let promotion = promotion_key(&anchor, &value, "");

        assert!(is_no_to_id_promotion(
            "no:1.1",
            &promotion,
            "pending",
            "id:i-1",
            &promotion,
            &items,
            &persisted
        ));
        assert!(!is_no_to_id_promotion(
            "no:1.1",
            &promotion,
            "approved",
            "id:i-1",
            &promotion,
            &items,
            &persisted
        ));
        let other_value = normalise_item_text("Annað");
        assert!(!is_no_to_id_promotion(
            "no:1.1",
            &promotion,
            "pending",
            "id:i-1",
            &promotion_key(&anchor, &other_value, ""),
            &items,
            &persisted
        ));
    }

    #[test]
    fn meeting_day_never_guesses_free_text() {
        let data = serde_json::json!({ "date": "2026-03-12" });
        assert_eq!(minutes_day("", &data), "2026-03-12");
        assert_eq!(minutes_day("2026-04-01", &data), "2026-04-01");
        let free_text = serde_json::json!({ "date": "12. mars 2026" });
        assert_eq!(minutes_day("", &free_text), "", "a second date parser is not invented");
    }
}
