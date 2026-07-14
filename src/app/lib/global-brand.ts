/**
 * Global (default) brand guidelines — the S3-backed template new campaigns
 * inherit a snapshot FROM. Web-app-only concern: the CLI has no "global on
 * S3" notion, it just gets `--brand <path>` directly, so this lives here
 * rather than in `/core` (which stays framework-free and only ever receives
 * `BrandGuidelines` as a plain input — see `RunContext.brand`).
 *
 * STORAGE KEY: reuses the SAME `AssetStore` abstraction every campaign uses,
 * via a RESERVED pseudo-campaign-ID scope: `makeStore(env, { runScope:
 * "brand", ... })` resolves to `${S3_PREFIX}brand/guidelines.json` (S3) or
 * `./brand/guidelines.json` (FS dev fallback) — the exact same key shape
 * `campaigns/<campaignId>/manifest.json` uses, just with "brand" standing in
 * for a campaignId. This avoids adding a new AssetStore interface method for
 * one call site. Safe: real campaign IDs are either CLI timestamps
 * (`run-<ms>`) or `crypto.randomUUID()` — "brand" can never collide with one.
 *
 * FALLBACK: if nothing has been saved to S3 yet (fresh clone, or S3 disabled
 * via STORAGE_DRIVER=fs), reads the bundled `examples/brand-guidelines.json`
 * — the same file the CLI defaults `--brand` to — so a fresh install has a
 * working global template before anyone visits `/brand` to save one for real.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BrandGuidelinesSchema, type BrandGuidelines } from "../../../core/schema/brand-guidelines.schema";
import { makeStore } from "../../../core/storage/factory";
import type { Env } from "../../../core/config/env";

const GLOBAL_SCOPE = "brand";
const GLOBAL_KEY = "guidelines.json";
const BUNDLED_DEFAULT_PATH = path.join("examples", "brand-guidelines.json");

function globalStore(env: Env) {
  return makeStore(env, { runScope: GLOBAL_SCOPE, assetsScope: "./examples/assets" }).store;
}

export interface GlobalBrandResult {
  brand: BrandGuidelines;
  /** `true` when this came from the bundled example file because nothing has
   *  been explicitly saved to S3 yet — the UI uses this to say so, since
   *  it's not really "the" global template until someone saves one. */
  isBundledDefault: boolean;
}

/** Load the global guidelines: S3 first, bundled default on a miss. Throws
 *  only if BOTH are unavailable/invalid — a genuinely broken install. */
export async function loadGlobalBrandGuidelines(env: Env): Promise<GlobalBrandResult> {
  const bytes = await globalStore(env).get(GLOBAL_KEY);
  if (bytes) {
    return { brand: BrandGuidelinesSchema.parse(JSON.parse(bytes.toString("utf-8"))), isBundledDefault: false };
  }
  const raw = await readFile(path.join(process.cwd(), BUNDLED_DEFAULT_PATH), "utf-8");
  return { brand: BrandGuidelinesSchema.parse(JSON.parse(raw)), isBundledDefault: true };
}

/** Explicit save — the only way global guidelines end up on S3. Validates
 *  before writing so a malformed edit can't corrupt the template every
 *  future campaign inherits from. */
export async function saveGlobalBrandGuidelines(env: Env, brand: BrandGuidelines): Promise<void> {
  const validated = BrandGuidelinesSchema.parse(brand);
  await globalStore(env).writeRunFile(GLOBAL_KEY, JSON.stringify(validated, null, 2));
}
