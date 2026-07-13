import { loadEnvConfig } from "@next/env";
/**
 * The ONLY module that reads `process.env`. Everywhere else asks this file for
 * a strongly-typed `Env` object.
 *
 * WHY one file:
 *   - Env access scattered across the codebase produces divergent defaults
 *     ("was it 30 minutes or 25? which file?"), un-typed strings, and knobs
 *     that no grep finds. One file = one place to defend + change.
 *   - The CLI and the Next.js host both need the same parsed shape. Doing it
 *     twice invites drift.
 *   - Validation at the boundary means a missing/malformed env var fails at
 *     startup with a clear error, not mid-run with a `NaN` or `undefined`.
 *
 * The schema is a superset for the whole project — Phase 0 only exercises the
 * tunables (MANUAL_MINUTES_PER_VARIANT, GEN_CONCURRENCY), but Bedrock/S3/
 * Cognito fields are declared now so later phases don't spawn parallel
 * env-parsing code.
 */
import { z } from "zod";

// ── Named defaults ──────────────────────────────────────────────────────────
// Each default lives next to the field that uses it — no far-away magic
// constants. If you're changing a default, this is the file.

/** Human minutes per manually-produced variant. Baseline for the "time saved"
 *  metric. A stated ASSUMPTION (README calls it out and the UI can show it
 *  live), not measured data. */
export const DEFAULT_MANUAL_MINUTES_PER_VARIANT = 30;

/** p-limit ceiling for parallel per-asset jobs. Honored from Phase 5 onward;
 *  Phase 0 is sequential and ignores this value. 4 balances Bedrock throttle
 *  limits against wall-clock time for a demo-sized brief. */
export const DEFAULT_GEN_CONCURRENCY = 4;

/** If reusing an uploaded hero image would require cropping away more than
 *  this fraction of the input, discard the reuse and generate fresh instead.
 *  Only consulted from Phase 3+ (asset reuse). */
export const DEFAULT_CROP_DISCARD_THRESHOLD = 0.4;

/** CLI writes to local FS; the web app overrides to `s3`. Explicit default
 *  keeps a bare `pnpm cli` run from surprising anyone with a broken S3 path. */
export const DEFAULT_STORAGE_DRIVER = "fs" as const;

// ── Schema ──────────────────────────────────────────────────────────────────

/** Coerce a string-shaped number env var into an actual number; empty or
 *  missing → the named default. Rejects non-finite results. */
const numberWithDefault = (fallback: number) =>
  z.preprocess((v) => (v === undefined || v === "" ? fallback : Number(v)), z.number().finite());

export const EnvSchema = z.object({
  // AWS / Bedrock — populated from Phase 2. Optional in Phase 0.
  AWS_REGION: z.string().optional(),
  /** Override region for S3 only. Falls back to AWS_REGION when unset.
   *  Useful when the S3 bucket lives in a different region than Bedrock
   *  or Cognito resources. */
  S3_REGION: z.string().optional(),
  AWS_PROFILE: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  BEDROCK_IMAGE_MODEL_FINAL: z.string().optional(),
  BEDROCK_IMAGE_MODEL_DRAFT: z.string().optional(),
  BEDROCK_COPY_MODEL: z.string().optional(),

  // Storage
  S3_BUCKET: z.string().optional(),
  S3_PREFIX: z.string().optional(),
  STORAGE_DRIVER: z.enum(["fs", "s3"]).default(DEFAULT_STORAGE_DRIVER),

  // Cognito — web only, Phase 4.
  COGNITO_USER_POOL_ID: z.string().optional(),
  COGNITO_USER_POOL_CLIENT_ID: z.string().optional(),
  COGNITO_REGION: z.string().optional(),

  // Tunables (documented assumptions).
  MANUAL_MINUTES_PER_VARIANT: numberWithDefault(DEFAULT_MANUAL_MINUTES_PER_VARIANT),
  GEN_CONCURRENCY: numberWithDefault(DEFAULT_GEN_CONCURRENCY),
  CROP_DISCARD_THRESHOLD: numberWithDefault(DEFAULT_CROP_DISCARD_THRESHOLD),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Parse and validate the environment. Call once per host at startup (CLI:
 * top of `main()`; web: at module load) and pass the returned object
 * downstream by value. Never re-read `process.env` after this point.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // get root dir from Next.js's env loader (it reads .env* files in the project root)
  const projectDir = process.cwd();
  loadEnvConfig(projectDir);
  console.log(`Loaded .env* from ${projectDir}`);
  return EnvSchema.parse(source);
}
