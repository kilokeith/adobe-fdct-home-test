/**
 * Provider factory — the ONE place that decides "fakes or real".
 *
 * WHY env-driven and centralized: both the CLI and the Next.js app pick their
 * providers here, so the two hosts cannot drift onto different concrete
 * providers by accident. In Phase 0 the answer is always "fakes", so the whole
 * pipeline exercises end-to-end with zero Bedrock calls and zero AWS creds
 * required. Phase 2 will add a branch that constructs the real Stability +
 * Claude providers when their model IDs are present in the environment.
 *
 * TRADEOFF: a factory is more indirection than `new FakeImageProvider()` at
 * the call site. Worth it — swapping providers becomes a config change, not a
 * code change, and tests/CI can force fakes with a single env var.
 */
import type { ImageProvider } from "./image-provider";
import type { CopyProvider } from "./copy-provider";
import type { Env } from "../config/env";
import { FakeImageProvider, FakeCopyProvider } from "./fakes";

export interface ProviderPair {
  image: ImageProvider;
  copy: CopyProvider;
}

/**
 * Returns the provider pair to use for this run.
 *
 * Phase 0 contract: always the fakes. `env` is a typed `Env` (see
 * core/config/env.ts) — never `process.env` directly. Phase 2 will branch on
 * `env.BEDROCK_IMAGE_MODEL_FINAL` / `env.AWS_REGION` here, keeping the
 * signature stable so call sites in CLI and web don't ripple.
 */
export function makeProviders(env: Env): ProviderPair {
  // Phase 2 will branch on env here. Explicit reference silences unused-var
  // warnings and documents that this argument is real, not vestigial.
  void env;
  return {
    image: new FakeImageProvider(),
    copy: new FakeCopyProvider(),
  };
}
