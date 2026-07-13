/**
 * Store factory — the ONE place that decides fs vs. s3.
 *
 * WHY here (and centralized): both the CLI and the Next.js host construct
 * a store at run start. If each did the driver check independently, the
 * two would drift. This factory reads `env.STORAGE_DRIVER` once and
 * returns the right backend, wired with the caller's per-run scope
 * (outDir / runPrefix) and input scope (assetsDir / assetsPrefix).
 *
 * SCOPE STRINGS (the `opts` argument) mean different things per backend:
 *   - FS: filesystem paths (`./out`, `./examples/assets`).
 *   - S3: key prefixes appended to `S3_PREFIX` for global scoping.
 * The CLI passes its `--out` and `--assets` values through; whether they
 * mean "path" or "key" is decided here based on driver.
 *
 * FAIL FAST: if `STORAGE_DRIVER=s3` and `S3_BUCKET` is unset (or still
 * a placeholder), throw a specific error at construction rather than
 * failing mid-run on the first put. Same discipline as `env.ts`.
 */
import { S3Client } from "@aws-sdk/client-s3";
import type { AssetStore } from "./asset-store";
import type { Env } from "../config/env";
import { FsStore } from "./fs-store";
import { S3Store } from "./s3-store";

export interface StoreScope {
  /** Where this run's outputs go. Path for FS, key prefix for S3. */
  runScope: string;
  /** Where input assets live. Path for FS, key prefix for S3. */
  assetsScope: string;
}

export interface StorePair {
  store: AssetStore;
  /** For CLI/logging: which mode was chosen. Not used by the pipeline. */
  mode: "fs" | "s3";
  /** Human-readable summary — bucket + prefix for S3, out dir for FS. */
  describe: string;
}

/** Trim leading `./`, trailing `/`, and empty segments so a filesystem
 *  path can be used as a clean S3 key prefix. Adds the trailing `/` so
 *  concatenation with subpaths produces valid keys. */
function pathToPrefix(p: string): string {
  const trimmed = p
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  return trimmed ? `${trimmed}/` : "";
}

/** Placeholder-aware presence check — same convention as env.ts. */
function isReal(v: string | undefined): v is string {
  return !!v && !v.includes("...");
}

export function makeStore(env: Env, scope: StoreScope): StorePair {
  if (env.STORAGE_DRIVER === "s3") {
    if (!isReal(env.S3_BUCKET)) {
      throw new Error(
        "STORAGE_DRIVER=s3 requires S3_BUCKET to be set (and not the .env.example placeholder).",
      );
    }
    const region = env.S3_REGION ?? env.AWS_REGION;
    // followRegionRedirects: if the bucket lives in a different region than
    // AWS_REGION, the SDK will follow the 301 redirect automatically instead
    // of surfacing "addressing endpoint" errors.
    const client = new S3Client({ region, followRegionRedirects: true });
    // Global prefix (S3_PREFIX) + per-run prefix (from scope) + trailing slash.
    // Both the run scope and the assets scope live under the same global
    // prefix so a single bucket cleanly holds multiple environments (dev,
    // staging) via different S3_PREFIX values.
    const globalPrefix = pathToPrefix(env.S3_PREFIX ?? "");
    const runPrefix = `${globalPrefix}${pathToPrefix(scope.runScope)}`;
    const assetsPrefix = `${globalPrefix}${pathToPrefix(scope.assetsScope)}`;
    return {
      store: new S3Store(env.S3_BUCKET!, runPrefix, assetsPrefix, client),
      mode: "s3",
      describe: `s3://${env.S3_BUCKET}/${runPrefix} (inputs: s3://${env.S3_BUCKET}/${assetsPrefix})`,
    };
  }

  return {
    store: new FsStore(scope.runScope, scope.assetsScope),
    mode: "fs",
    describe: `fs ${scope.runScope} (inputs: ${scope.assetsScope})`,
  };
}
