/**
 * Bedrock pricing constants — the numbers that make `stats.json` claims
 * defensible.
 *
 * WHY here (not inlined in providers): the provider's job is to make the API
 * call and report what it cost. The COST NUMBERS themselves are business
 * facts that change independently of code — AWS updates pricing, we get an
 * enterprise discount, we switch to provisioned throughput. This file is
 * the one place a reviewer looks to answer "where did `$0.065` come from?"
 * and where a maintainer edits when pricing shifts.
 *
 * ALL VALUES ARE DOCUMENTED ESTIMATES. Read them as "our best public-list
 * approximation," not billed truth — actual Bedrock invoices vary by region,
 * commitment, and time. The stats layer treats them the same way: as inputs
 * to a "cost per variant" figure that the README labels an estimate.
 *
 * Sources (verify before big claims):
 *   - Bedrock pricing page: https://aws.amazon.com/bedrock/pricing/
 *   - Anthropic Bedrock listing: same page, "Anthropic" tab
 *   - Stability listing: same page, "Stability AI" tab
 */

// ── Image (Stability) ───────────────────────────────────────────────────────
// Per-image flat-rate pricing — Stability charges per generation on Bedrock,
// not per token. Sizes are ratio-native; there's no size multiplier at our
// three supported aspect ratios.

/** Stability SD3.5 Large — final tier, higher quality, higher cost. */
export const PRICE_PER_IMAGE_SD3_5_LARGE_USD = 0.065;

/** Stable Image Core — draft tier, ~half the cost, still on-brand-usable. */
export const PRICE_PER_IMAGE_STABLE_IMAGE_CORE_USD = 0.03;

// ── Copy (Claude Haiku 4.5 via Converse) ────────────────────────────────────
// Anthropic bills separately for input and output tokens; output tokens
// cost ~5× input tokens for Haiku 4.5 (typical Claude ratio). We compute
// per-call cost from `response.usage.inputTokens` + `outputTokens` so a
// small headline (~30 output tokens) and a padded one (~90 output tokens)
// price honestly.

/** USD per 1M INPUT tokens for Claude Haiku 4.5 on Bedrock. */
export const PRICE_PER_MILLION_INPUT_TOKENS_HAIKU_USD = 1.0;

/** USD per 1M OUTPUT tokens for Claude Haiku 4.5 on Bedrock. */
export const PRICE_PER_MILLION_OUTPUT_TOKENS_HAIKU_USD = 5.0;

/**
 * Compute cost of one Claude call from Converse's `usage` block. Kept as a
 * pure function so the copy provider stays "call API + return result" and
 * the arithmetic is unit-testable in isolation.
 */
export function priceHaikuCallUsd(inputTokens: number, outputTokens: number): number {
  const inputCost = (inputTokens / 1_000_000) * PRICE_PER_MILLION_INPUT_TOKENS_HAIKU_USD;
  const outputCost = (outputTokens / 1_000_000) * PRICE_PER_MILLION_OUTPUT_TOKENS_HAIKU_USD;
  // Six decimals: preserves sub-cent precision for the ~$0.0003 per-call
  // range without leaking floating-point noise into the manifest.
  return +(inputCost + outputCost).toFixed(6);
}
