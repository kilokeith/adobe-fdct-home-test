import { describe, it, expect } from "vitest";
import { checkProhibitedWords } from "../../core/qa/prohibited-word-check";

describe("checkProhibitedWords", () => {
  it("returns no match and skips regex work when the prohibited list is empty", () => {
    const flag = checkProhibitedWords({ headline: "Unlimited power", cta: "Shop now" }, []);
    expect(flag).toEqual({ matches: [], found: false });
  });

  it("matches whole words case-insensitively", () => {
    const flag = checkProhibitedWords(
      { headline: "The UNLIMITED summer sale", cta: "Buy now" },
      ["unlimited"],
    );
    expect(flag.found).toBe(true);
    expect(flag.matches).toEqual(["unlimited"]);
  });

  it("does not false-positive on a prohibited word as a substring of a larger word", () => {
    // "sunlimited" contains "unlimited" as a substring but is a different word.
    const flag = checkProhibitedWords(
      { headline: "Feel sunlimited joy", cta: "Shop now" },
      ["unlimited"],
    );
    expect(flag.found).toBe(false);
    expect(flag.matches).toEqual([]);
  });

  it("matches at the start and end of the haystack (no adjacent word boundary)", () => {
    const flag = checkProhibitedWords({ headline: "guaranteed", cta: "cheap" }, [
      "guaranteed",
      "cheap",
    ]);
    expect(flag.found).toBe(true);
    expect(flag.matches.sort()).toEqual(["cheap", "guaranteed"]);
  });

  it("respects Unicode word boundaries for accented characters", () => {
    // "café" should match standalone, but not as a substring of "cafetería".
    const standalone = checkProhibitedWords(
      { headline: "Free café today", cta: "Shop now" },
      ["café"],
    );
    expect(standalone.found).toBe(true);

    const substring = checkProhibitedWords(
      { headline: "Visit our cafetería", cta: "Shop now" },
      ["café"],
    );
    expect(substring.found).toBe(false);
  });

  it("dedupes repeated matches of the same word", () => {
    const flag = checkProhibitedWords(
      { headline: "cheap and cheap again", cta: "so cheap" },
      ["cheap"],
    );
    expect(flag.matches).toEqual(["cheap"]);
  });

  it("ignores empty-string entries in the prohibited list", () => {
    const flag = checkProhibitedWords({ headline: "Nothing bad here", cta: "Shop now" }, [""]);
    expect(flag.found).toBe(false);
  });

  it("escapes regex metacharacters in prohibited words instead of treating them as a pattern", () => {
    // "." is a regex metacharacter (matches any char); a naive `new RegExp(word)`
    // would let "guarantee." match "guaranteeX". escapeRegex must prevent that.
    const literalMatch = checkProhibitedWords(
      { headline: "Our guarantee.", cta: "Shop now" },
      ["guarantee."],
    );
    expect(literalMatch.found).toBe(true);

    const wouldFalseMatchIfUnescaped = checkProhibitedWords(
      { headline: "guaranteeX is not the word", cta: "Shop now" },
      ["guarantee."],
    );
    expect(wouldFalseMatchIfUnescaped.found).toBe(false);
  });
});
