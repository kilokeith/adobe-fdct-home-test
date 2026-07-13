/**
 * Claude Haiku 4.5 copy provider via Bedrock Converse API.
 *
 * PROMPT DESIGN: the copy a creative team actually reads is what gets judged, so
 * the prompt is engineered, not casual. It (1) pins the role, (2) hard-constrains
 * output to STRICT JSON so parsing is deterministic, (3) injects brand voice +
 * prohibited words, (4) enforces character limits so copy fits the overlay, and
 * (5) demands the target language natively (not translated-sounding).
 *
 * ASSISTANT PREFILL: Haiku 4.5's markdown reflex wraps JSON responses in
 * ```json ... ``` fences even when told not to. We disarm that by prefilling
 * the assistant turn with a raw `{"headline":` — the model MUST continue from
 * open-brace, so it physically cannot emit a code fence. Standard Anthropic
 * recipe for strict-JSON. The pipeline still uses a defensive `{...}` extractor
 * as a belt-and-braces fallback for any future model that ignores the prefill.
 *
 * ROBUSTNESS: low temperature for consistency; defensive JSON parse with ONE
 * retry; on repeated failure the asset is marked regenerable, never crashes the run.
 *
 * PRICING: cost is computed from the Converse response's `usage` block
 * (inputTokens + outputTokens × per-million-token rates from core/config/
 * pricing.ts), not a flat per-call estimate. This makes the `stats.json`
 * cost column reflect actual token spend — a two-word headline costs less
 * than a padded one, and the numbers move honestly with prompt changes.
 */
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { CopyProvider, CopyGenRequest, CopyGenResult } from "./copy-provider";
import { priceHaikuCallUsd } from "../config/pricing";

const LOCALE_NAMES = { en: "English", es: "Spanish", ja: "Japanese", fr: "French" } as const;

const SYSTEM_PROMPT = `You are a senior brand copywriter producing social ad copy for a global consumer brand. You write tight, platform-native copy that fits strict character limits and matches a defined brand voice. You never use prohibited words. You output ONLY valid JSON — no preamble, no markdown, no code fences, no backticks.`;

/** The exact string we prefill the assistant turn with. Claude's next tokens
 *  are constrained to continue this — it cannot emit ```` ```json ```` because
 *  it's already inside the JSON object. Chosen carefully:
 *   - starts with `{` so the model must complete a JSON object;
 *   - includes `"headline":` so the model must produce the headline field
 *     next (canonical ordering, matches our output schema).
 *  The trailing space matters: Claude's tokenizer sometimes emits a leading
 *  space after `":`; prefilling with it avoids a double-space in the value. */
const ASSISTANT_PREFILL = '{"headline": "';

function buildUserPrompt(req: CopyGenRequest): string {
  const lang = LOCALE_NAMES[req.locale];
  return `Write social ad copy in ${lang} (write natively in ${lang}, not a translation of English).

Product: ${req.productName}
Product details: ${req.productDescription}
Core campaign message to honor: "${req.campaignMessage}"
Target market: ${req.targetRegion}
Target audience: ${req.targetAudience}

Brand voice: ${req.brandVoice.tone}
Never use these words: ${[...req.brandVoice.avoid, ...req.prohibitedWords].join(", ") || "(none)"}

Constraints:
- "headline": max 40 characters, punchy, reflects the core message
- "cta": max 20 characters, action-oriented
- Culturally appropriate for ${req.targetRegion}; do not translate literally
- No emojis. No hashtags. No quotation marks inside the values.

Output EXACTLY this JSON shape and nothing else:
{"headline": "...", "cta": "..."}`;
}

/** Pull the first {...} block and parse it. Belt-and-braces fallback: if
 *  the prefill somehow doesn't hold (future model change, unusual input),
 *  this still salvages a valid parse from surrounding markdown/text. */
function parseCopy(text: string): { headline: string; cta: string } {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON object in copy response");
  const obj = JSON.parse(match[0]);
  if (typeof obj.headline !== "string" || typeof obj.cta !== "string") {
    throw new Error("Copy JSON missing headline/cta");
  }
  return { headline: obj.headline.trim(), cta: obj.cta.trim() };
}

export class ClaudeCopyProvider implements CopyProvider {
  name: string;
  constructor(
    private client: BedrockRuntimeClient,
    private modelId: string, // from env; may be a us. inference-profile ID
  ) {
    this.name = `claude(${modelId})`;
  }

  async isAvailable() {
    try {
      return !!(await this.client.config.credentials());
    } catch {
      return false;
    }
  }

  async generate(req: CopyGenRequest): Promise<CopyGenResult> {
    const started = Date.now();

    const run = async () => {
      const res = await this.client.send(
        new ConverseCommand({
          modelId: this.modelId,
          system: [{ text: SYSTEM_PROMPT }],
          messages: [
            { role: "user", content: [{ text: buildUserPrompt(req) }] },
            // Prefilled assistant turn — the model continues from here.
            { role: "assistant", content: [{ text: ASSISTANT_PREFILL }] },
          ],
          // maxTokens: 200 is a model-call output cap (headline + cta is a
          // ~20-word JSON object) — a safety ceiling against a runaway
          // generation, not a business/env-configurable setting.
          inferenceConfig: { temperature: 0.4, maxTokens: 200 },
        }),
      );
      const modelText = res.output?.message?.content?.[0]?.text ?? "";
      // Reunite prefill with continuation — Claude returns only what it
      // GENERATED, not the prefilled prefix. Prepending recreates the
      // full JSON string the parser expects.
      const fullText = ASSISTANT_PREFILL + modelText;
      const parsed = parseCopy(fullText);
      // Cost from actual token usage, not a flat estimate.
      const usage = res.usage;
      const inputTokens = usage?.inputTokens ?? 0;
      const outputTokens = usage?.outputTokens ?? 0;
      return { parsed, inputTokens, outputTokens };
    };

    // ONE retry. Content-filter or malformed-JSON on identical retry is
    // rare (temperature 0.4 with prefill), but transient network / rate
    // errors are cheap to retry once. If both attempts fail, throw — the
    // pipeline marks this tile regenerable and the run continues.
    let attempt;
    try {
      attempt = await run();
    } catch {
      attempt = await run();
    }

    return {
      headline: attempt.parsed.headline,
      cta: attempt.parsed.cta,
      locale: req.locale,
      model: this.modelId,
      costUsd: priceHaikuCallUsd(attempt.inputTokens, attempt.outputTokens),
      latencyMs: Date.now() - started,
    };
  }
}
