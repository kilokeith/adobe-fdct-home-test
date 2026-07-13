/**
 * Stability image provider — SD3.5 Large (`final`) + Stable Image Core (`draft`)
 * behind the same `ImageProvider` interface the pipeline consumes.
 *
 * Two Bedrock model IDs, one class: the caller picks tier via `req.tier`.
 * Both models share the SAME modern request/response shape, so tier
 * selection is a one-line difference.
 *
 * PIPELINE USAGE (Phase 2 architecture): the pipeline calls this provider
 * ONCE per product with `ratio: "9:16"` — one large tall hero which
 * `core/pipeline/crop.ts` then derives the other two ratios from. This
 * provider still accepts any ratio via the interface; the choice to only
 * ask for 9:16 lives in `run-campaign.ts`.
 *
 * WHY the MODERN body shape (`prompt` + `aspect_ratio`) and NOT the legacy
 * SDXL `text_prompts: [{ text, weight }]` shape: the SD3 series was designed
 * with a cleaner shape from day one. Sending SDXL-shaped bodies to SD3.5
 * Large produces silent misbehavior — the model still generates something,
 * but ignores half your parameters. The spec calls this out; this class
 * enforces it by construction (there's no code path to emit the legacy shape).
 *
 * CONTENT-FILTER HANDLING: `finish_reasons[i] === null` ⇒ success; anything
 * else (e.g. "Filter reason: prompt") ⇒ content-filtered. Filtered results
 * throw a `ContentFilteredError` — a distinct class so the pipeline can flag
 * the ONE tile as regenerable without treating it like a crash. Same-prompt
 * retry is pointless; the same input gets filtered the same way.
 */
import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import type { ImageProvider, ImageGenRequest, ImageGenResult } from "./image-provider";
import {
  PRICE_PER_IMAGE_SD3_5_LARGE_USD,
  PRICE_PER_IMAGE_STABLE_IMAGE_CORE_USD,
} from "../config/pricing";

/** Thrown when Stability's content filter rejects the prompt or output image.
 *  Carries the exact `finish_reason` string so a UI can show "why". */
export class ContentFilteredError extends Error {
  readonly finishReason: string;
  constructor(finishReason: string) {
    super(`Stability content filter: ${finishReason}`);
    this.name = "ContentFilteredError";
    this.finishReason = finishReason;
  }
}

/** The parsed body shape Stability returns for the SD3 series. Declared as
 *  a type (not a runtime schema) because a full zod parse per call would be
 *  wasted work — we already trust AWS's response shape; the only field we
 *  MUST guard is `finish_reasons` (the filter signal). */
interface StabilityResponse {
  images?: string[]; // base64-encoded PNGs, one per generation
  seeds?: number[];
  finish_reasons?: (string | null)[]; // null = success; non-null = filtered
}

export class StabilityImageProvider implements ImageProvider {
  readonly name: string;

  constructor(
    private readonly client: BedrockRuntimeClient,
    private readonly modelIdFinal: string,
    /** Optional — some environments don't enable Stable Image Core.
     *  Requests with `tier: "draft"` fall back to the final model with a
     *  console warning if this isn't set. */
    private readonly modelIdDraft: string | undefined,
    private readonly priceFinalUsd = PRICE_PER_IMAGE_SD3_5_LARGE_USD,
    private readonly priceDraftUsd = PRICE_PER_IMAGE_STABLE_IMAGE_CORE_USD,
  ) {
    // Show BOTH model IDs in the provider name so stats/manifest make it
    // obvious which model actually ran per call (see `model` on the result).
    this.name = `stability(final=${modelIdFinal}${modelIdDraft ? `, draft=${modelIdDraft}` : ""})`;
  }

  async isAvailable(): Promise<boolean> {
    try {
      // The SDK's credential provider is lazy; resolving it here is the
      // canonical "do I have valid creds" probe. Failure ⇒ fall back to fake.
      return !!(await this.client.config.credentials());
    } catch {
      return false;
    }
  }

  async generate(req: ImageGenRequest): Promise<ImageGenResult> {
    const useDraft = req.tier === "draft" && !!this.modelIdDraft;
    const modelId = useDraft ? this.modelIdDraft! : this.modelIdFinal;
    const priceUsd = useDraft ? this.priceDraftUsd : this.priceFinalUsd;

    // Build the request body. Only include optional fields when they have a
    // value — Stability's schema tolerates omissions but not `undefined`s
    // serialized as `null` in some edge cases. `seed: 0` is a FIXED seed to
    // Stability (NOT "random per call" — that was wrong in a prior version
    // of this comment). We rely on that determinism: `req.seed` is unset by
    // default, so every hero generation for the same prompt reproduces the
    // same image — deliberate, for reproducible demos. A caller that wants
    // a genuinely different image for the same prompt (e.g. the web app's
    // hero Regenerate button, see `run-campaign.ts::generateHero`'s
    // `seedOverride` param) must pass an explicit, different `req.seed`.
    const body: Record<string, unknown> = {
      prompt: req.prompt,
      mode: "text-to-image",
      aspect_ratio: req.ratio,
      output_format: "png",
      seed: req.seed ?? 0,
    };
    if (req.negativePrompt) body.negative_prompt = req.negativePrompt;

    const started = Date.now();
    const res = await this.client.send(
      new InvokeModelCommand({
        modelId,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify(body),
      }),
    );
    const latencyMs = Date.now() - started;

    // Decode → parse → validate. Any of these can throw; the pipeline's
    // per-tile try/catch will surface as a soft error on this ONE tile.
    const decoded = JSON.parse(new TextDecoder().decode(res.body)) as StabilityResponse;

    const finish = decoded.finish_reasons?.[0];
    if (finish !== null && finish !== undefined) {
      // Spec-defined content-filter signal. Distinct error class so the
      // pipeline can attach a regenerable flag rather than treat like a crash.
      throw new ContentFilteredError(finish);
    }

    const b64 = decoded.images?.[0];
    if (!b64) {
      throw new Error(
        `Stability response missing images[0] — keys: ${Object.keys(decoded).join(",") || "(none)"}`,
      );
    }

    return {
      image: Buffer.from(b64, "base64"),
      model: modelId,
      costUsd: priceUsd,
      latencyMs,
      seed: decoded.seeds?.[0],
    };
  }
}
