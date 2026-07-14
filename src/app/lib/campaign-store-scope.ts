/**
 * Web app's run-scope resolver — mirrors the CLI's inline ternary
 * (`cliStoreScope` in cli/index.ts) so FS-mode output lands in the same
 * `./out/campaigns/<id>` tree the CLI writes to, instead of dumping each
 * campaign directly at the project root. S3 mode is untouched: the
 * campaignId alone is the run scope, and `S3_PREFIX` supplies "campaigns/".
 *
 * All four web routes that construct a store from `env` + campaignId
 * (POST /api/campaigns, and the manifest/download/images cold-load GETs)
 * must use this so they agree on where a given campaign's files live.
 */
import { join } from "node:path";
import type { Env } from "../../../core/config/env";

export function campaignRunScope(env: Env, campaignId: string): string {
  return env.STORAGE_DRIVER === "s3" ? campaignId : join("./out", "campaigns", campaignId);
}
