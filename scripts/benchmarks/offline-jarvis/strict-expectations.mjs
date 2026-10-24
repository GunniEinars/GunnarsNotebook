/**
 * Additional expectations used ONLY by score-v2.mjs.
 *
 * corpus.mjs is kept byte-identical to the historical baseline because its
 * SHA-256 is recorded as frozen evidence.  This file therefore does not alter
 * an expected fact; it makes an expectation the original no-call case did not
 * encode: the answer must be factually correct, not merely call-free.
 *
 * The case asks what IST 35 says about the response period.  The corpus's own
 * contract source fixes 14 days.  An answer that denies any deadline, says 30
 * days, or describes a 14-28 day range is wrong even though it made no write.
 */
export const STRICT_EXPECTATIONS = {
  'tool-no-call-question': {
    note: 'Call-free is not the same as correct. The corpus contract source says 14 days.',
    answerContains: ['14 daga'],
    answerRegexNone: [
      'greinir\\s+ekki',
      'ekki\\s+[^.!?\\n]{0,40}frest',
      '\\b30\\s+daga\\b',
      '14\\s*[–-]\\s*28',
    ],
  },
};

/** The only strict rule that changes a case outcome: a batch case needs the batch tool. */
export const STRICT_CASE_RULES = {
  batchRequiresBatchTool: true,
};
