/**
 * Claude Haiku 4.5 copy provider via Bedrock Converse API.
 *
 * PROMPT DESIGN: the copy a creative team actually reads is what gets judged, so
 * the prompt is engineered, not casual. It (1) pins the role, (2) hard-constrains
 * output to STRICT JSON so parsing is deterministic, (3) injects brand voice +
 * prohibited words, (4) enforces character limits so copy fits the overlay, and
 * (5) demands the target language natively (not translated-sounding).
 *
 * ROBUSTNESS: low temperature for consistency; defensive JSON parse with ONE
 * retry; on repeated failure the asset is marked regenerable, never crashes the run.
 */
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { CopyProvider, CopyGenRequest, CopyGenResult } from "./copy-provider";

const LOCALE_NAMES = { en: "English", es: "Spanish", ja: "Japanese", fr: "French" } as const;

const SYSTEM_PROMPT = `You are a senior brand copywriter producing social ad copy for a global consumer brand. You write tight, platform-native copy that fits strict character limits and matches a defined brand voice. You never use prohibited words. You output ONLY valid JSON — no preamble, no markdown, no code fences.`;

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

/** Pull the first {...} block and parse it; tolerant of stray wrapping text. */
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
  name = "claude-haiku-4.5";
  constructor(
    private client: BedrockRuntimeClient,
    private modelId: string, // from env; may be a us. inference-profile ID
    private pricePerCall = 0.005, // rounded-up estimate; copy is sub-cent
  ) {}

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
          messages: [{ role: "user", content: [{ text: buildUserPrompt(req) }] }],
          inferenceConfig: { temperature: 0.4, maxTokens: 200 },
        }),
      );
      const text = res.output?.message?.content?.[0]?.text ?? "";
      return parseCopy(text);
    };

    let parsed;
    try {
      parsed = await run();
    } catch {
      parsed = await run();
    } // ONE retry, then let it throw → asset marked regenerable

    return {
      ...parsed,
      locale: req.locale,
      model: this.modelId,
      costUsd: this.pricePerCall,
      latencyMs: Date.now() - started,
    };
  }
}
