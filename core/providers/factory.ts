/**
 * Provider factory — the ONE place that decides "fakes or real".
 *
 * SELECTION RULE: return real Bedrock providers if AWS_REGION AND all three
 * model IDs (final image, copy) are set to non-placeholder values. Otherwise
 * fall back to fakes so a fresh clone / CI / offline dev keeps working
 * without ever touching Bedrock. The rule is boolean over ENV PRESENCE, not
 * over a live credential check — a live check would need to be async and
 * ripple through call sites. Credentials that are unset or wrong surface as
 * a clear error at the FIRST real call, not silently.
 *
 * WHY env-driven and centralized: both the CLI and the Next.js app pick
 * providers here, so the two hosts cannot drift onto different concrete
 * providers by accident. A test suite forcing fakes just leaves the model
 * IDs unset in its env — no code branch to reason about.
 *
 * Model IDs come from env — never hardcoded. Same rule as `env.ts`: one
 * boundary reads config; everyone else consumes a typed object.
 */
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import type { ImageProvider } from "./image-provider";
import type { CopyProvider } from "./copy-provider";
import type { Env } from "../config/env";
import { FakeImageProvider, FakeCopyProvider } from "./fakes";
import { StabilityImageProvider } from "./stability-image";
import { ClaudeCopyProvider } from "./claude-copy";

export interface ProviderPair {
  image: ImageProvider;
  copy: CopyProvider;
  /** For CLI/logging: which mode was chosen. Not used by the pipeline. */
  mode: "real" | "fake";
}

/** Values in `.env.example` are placeholders containing `...`. Treat those
 *  as "not really set" so a half-configured .env still lands on the fake
 *  fallback instead of trying to hit a nonsense model ID. */
function isRealValue(v: string | undefined): v is string {
  return v !== undefined && v !== "" && !v.includes("...");
}

/**
 * Returns the provider pair to use for this run. See the file header for
 * selection semantics.
 */
export function makeProviders(env: Env): ProviderPair {
  const canUseReal =
    isRealValue(env.AWS_REGION) &&
    isRealValue(env.BEDROCK_IMAGE_MODEL_FINAL) &&
    isRealValue(env.BEDROCK_COPY_MODEL);

  if (!canUseReal) {
    return {
      image: new FakeImageProvider(),
      copy: new FakeCopyProvider(),
      mode: "fake",
    };
  }

  // Single client shared by both providers — same region, same credential
  // chain, one AWS identity end-to-end (per the spec's auth note).
  const client = new BedrockRuntimeClient({ region: env.AWS_REGION });

  return {
    image: new StabilityImageProvider(
      client,
      env.BEDROCK_IMAGE_MODEL_FINAL!,
      // Draft is optional — if unset or placeholder, the provider silently
      // falls back to the final model when `tier: "draft"` is requested.
      isRealValue(env.BEDROCK_IMAGE_MODEL_DRAFT) ? env.BEDROCK_IMAGE_MODEL_DRAFT : undefined,
    ),
    copy: new ClaudeCopyProvider(client, env.BEDROCK_COPY_MODEL!),
    mode: "real",
  };
}
