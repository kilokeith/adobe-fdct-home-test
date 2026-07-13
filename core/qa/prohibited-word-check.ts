/**
 * Prohibited-word scan on generated copy.
 *
 * WHY at the pipeline layer (not inside the copy provider): single-
 * responsibility — the provider's job is "call Claude, parse JSON, return
 * strings". Whether those strings violate a brand's do-not-say list is a
 * PIPELINE quality concern that must survive changes to the provider
 * (different model, different prompt, different vendor). Keeping the check
 * out here means swapping providers doesn't lose the guard.
 *
 * ADVISORY, NOT BLOCKING: matched words are surfaced as a QA flag on the
 * tile so a human reviewer can regenerate. Auto-retry inside the provider
 * would burn tokens on the exact same input and mask a prompt problem
 * we'd want to fix upstream instead.
 *
 * MATCH DISCIPLINE: whole-word, case-insensitive, Unicode-aware. Substring
 * matching would false-positive on "sunlimited" containing "unlimited"; a
 * strict `\bword\b` regex per prohibited term is the right precision.
 */

export interface ProhibitedWordFlag {
  /** Which prohibited words appeared, in the order they were found (deduped). */
  matches: string[];
  /** Whether any match fired. Cheaper than `flag.matches.length > 0` at call sites. */
  found: boolean;
}

/** Escape regex metacharacters so a prohibited word like `guarantee.` or
 *  `100%` is matched literally, not interpreted as a pattern. */
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Scan a piece of copy (headline + CTA, concatenated by the caller) against
 * the brand's prohibited-word list. Uses Unicode-aware word boundaries so
 * accented characters aren't chopped in half.
 */
export function checkProhibitedWords(
  copy: { headline: string; cta: string },
  prohibited: string[],
): ProhibitedWordFlag {
  if (prohibited.length === 0) {
    return { matches: [], found: false };
  }

  const haystack = `${copy.headline} ${copy.cta}`;
  const found = new Set<string>();

  for (const word of prohibited) {
    if (!word) continue;
    // `\b` is ASCII-only in JS regex; the `u` flag + Unicode property
    // classes give us proper word boundaries across scripts. `i` = case-
    // insensitive. Whole-word match prevents "sunlimited" false-positive
    // on "unlimited".
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegex(word)}(?![\\p{L}\\p{N}])`,
      "iu",
    );
    if (pattern.test(haystack)) {
      found.add(word);
    }
  }

  return { matches: [...found], found: found.size > 0 };
}
