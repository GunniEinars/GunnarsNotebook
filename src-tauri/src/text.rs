//! Character-safe string helpers.
//!
//! This app's content is Icelandic. In UTF-8 every one of `á é í ó ú ý þ æ ö ð`
//! is **two bytes**, so a slice taken at a fixed *byte* offset lands mid-character
//! roughly as often as not and panics with
//! `byte index N is not a char boundary`.
//!
//! That is not a theoretical edge case here — it was live on eight paths,
//! including two that every inbound message and every model reply passed
//! through:
//!
//!   * `&text[..60]`  — a preview of every Telegram message received
//!   * `&raw_response[..200]` — a preview of every model reply on the endpoint
//!     the Telegram bot chats through
//!   * `&plain_text[..2000]` / `[..300]` — note embedding input and preview, so
//!     long Icelandic notes stopped being indexed for RAG
//!   * `&result.text[..300]` / `&doc.content[..200]` — notebook document search
//!     previews, which are Icelandic by definition
//!
//! The blast radius is wider than one failed request: a panic while a
//! `std::sync::Mutex` guard is held **poisons that mutex**, and every later
//! `.lock().unwrap()` on it panics too. One bad character could take out the
//! database handle for the rest of the session.
//!
//! Use these helpers for every preview, log line, title and budget cut taken on
//! text that came from a user, a document or a model. Cutting at a `find()` or
//! `char_indices()` offset is already safe and does not need them.

/// Truncate to at most `max_chars` **characters**, never splitting one.
///
/// Returns the whole string when it is already short enough. O(max_chars) —
/// it stops walking as soon as it has counted far enough.
pub fn truncate_chars(s: &str, max_chars: usize) -> &str {
    match s.char_indices().nth(max_chars) {
        Some((idx, _)) => &s[..idx],
        None => s,
    }
}

/// Truncate to at most `max_chars` characters, appending `…` when anything was
/// cut. The ellipsis is not counted against the budget.
pub fn truncate_ellipsis(s: &str, max_chars: usize) -> String {
    match s.char_indices().nth(max_chars) {
        Some((idx, _)) => format!("{}…", &s[..idx]),
        None => s.to_string(),
    }
}

/// Uppercase the first character, whatever its byte length.
///
/// The previous form was `t.get_mut(0..1).map(str::make_ascii_uppercase)`, which
/// returns `None` when the first character is multi-byte — so exactly the
/// Icelandic titles that needed capitalising (`Áætlun`, `Þakvinna`, `Öryggi`)
/// were the ones silently skipped.
pub fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real Icelandic prose. Every one of these panicked the old byte slices.
    const IS_TEXT: &str =
        "Þakvinna á Menningarhúsinu í Skagafirði tefst vegna þess að svör við \
         fyrirspurn RFI-004 hafa ekki borist frá ráðgjafa. Áætluð töf er þrjár \
         vikur og kostnaðaráhrif eru ómetin.";

    #[test]
    fn truncates_without_splitting_a_character() {
        // Walk every cut point that would have been a byte offset before.
        for n in 0..IS_TEXT.chars().count() + 5 {
            let out = truncate_chars(IS_TEXT, n);
            assert!(IS_TEXT.starts_with(out));
            assert!(out.chars().count() <= n);
        }
    }

    #[test]
    fn returns_whole_string_when_short_enough() {
        assert_eq!(truncate_chars("Áætlun", 50), "Áætlun");
        assert_eq!(truncate_chars("", 10), "");
    }

    #[test]
    fn cuts_exactly_at_the_character_budget() {
        // 'Þ' 'a' 'k' — three characters, four bytes. A byte cut at 3 panics.
        assert_eq!(truncate_chars("Þakvinna", 3), "Þak");
        assert_eq!(truncate_chars("Þakvinna", 1), "Þ");
    }

    #[test]
    fn ellipsis_only_when_something_was_cut() {
        assert_eq!(truncate_ellipsis("Áætlun", 50), "Áætlun");
        assert_eq!(truncate_ellipsis("Þakvinna", 3), "Þak…");
    }

    /// The specific offsets that were live in the tree.
    #[test]
    fn the_offsets_that_were_panicking() {
        for n in [16usize, 60, 80, 200, 300, 500, 2000] {
            let _ = truncate_chars(IS_TEXT, n);
            let _ = truncate_ellipsis(IS_TEXT, n);
        }
    }

    /// The guard against this test going vacuous: assert the form that was in
    /// the tree really does panic on the same input. If Rust ever made a bare
    /// byte slice safe, this fails and tells us the helpers are now optional.
    #[test]
    fn the_old_byte_slice_really_did_panic() {
        let mut panicked = 0;
        for n in [60usize, 80, 200, 300] {
            let hit = std::panic::catch_unwind(|| {
                // Exactly what api_server.rs / telegram_bot.rs / entities.rs did.
                let _ = &IS_TEXT[..n];
            })
            .is_err();
            if hit {
                panicked += 1;
            }
            // The replacement must survive every one of them.
            let _ = truncate_chars(IS_TEXT, n);
        }
        assert!(
            panicked > 0,
            "no byte offset split a character — the fixture is no longer Icelandic enough to prove anything"
        );
    }

    #[test]
    fn capitalizes_a_multibyte_first_letter() {
        assert_eq!(capitalize_first("áætlun"), "Áætlun");
        assert_eq!(capitalize_first("þakvinna"), "Þakvinna");
        assert_eq!(capitalize_first("öryggi"), "Öryggi");
        assert_eq!(capitalize_first("steypa"), "Steypa");
        assert_eq!(capitalize_first(""), "");
    }
}
