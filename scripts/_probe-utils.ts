/**
 * Shared helpers for the `scripts/aws-probe-*` diagnostic tools.
 *
 * These probes exist to answer three questions before Phase 2 wires real
 * providers into the pipeline:
 *   1. Are my AWS credentials picked up by the SDK's default provider chain?
 *   2. Are the exact model IDs / bucket names / pool IDs in my .env valid?
 *   3. Is the response shape from each service what my provider code expects?
 *
 * The probes shell out to the same SDK code paths the pipeline will use, so
 * "the probe works" ⇒ "the pipeline should work" (modulo prompt content).
 *
 * WHY a helper module: the probes share (a) env-key assertion (fail fast when
 * a required var is missing/placeholder), (b) elapsed-time reporting so we
 * can eyeball latency, and (c) uniform PASS/FAIL formatting. Repeating those
 * across five scripts would make small differences look meaningful.
 */
import { loadEnv, type Env } from "../core/config/env";

/** Load env once and hand back the typed object. Same code the CLI uses —
 *  probe and production read identical parsed shapes. */
export function loadProbeEnv(): Env {
  return loadEnv();
}

/**
 * Assert that a specific env key is set to a real value (not empty, not the
 * `.env.example` placeholder containing `...`). Throws a targeted message
 * so a human running the probe knows exactly which key to fix.
 */
export function envRequire<K extends keyof Env>(env: Env, key: K): NonNullable<Env[K]> {
  const value = env[key];
  if (value === undefined || value === null || value === "") {
    throw new Error(`missing required env var: ${String(key)}`);
  }
  if (typeof value === "string" && value.includes("...")) {
    throw new Error(
      `env var ${String(key)} still contains the .env.example placeholder ('...'). Replace with a real value.`,
    );
  }
  return value as NonNullable<Env[K]>;
}

/** Time an async op; return `{ result, ms }`. Doesn't swallow errors. */
export async function timed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const t0 = Date.now();
  const result = await fn();
  return { result, ms: Date.now() - t0 };
}

/** PASS row: green checkmark + label + optional detail. Uses ANSI so it's
 *  readable in a terminal without extra deps; the escape codes are stripped
 *  by anything that doesn't handle them. */
export function pass(label: string, detail?: string) {
  console.log(`  \x1b[32m✔\x1b[0m ${label}${detail ? `  \x1b[2m${detail}\x1b[0m` : ""}`);
}

/** FAIL row: red X + label + error message. Never throws — caller decides
 *  whether one failure sinks the probe or just gets noted. */
export function fail(label: string, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  console.log(`  \x1b[31m✖\x1b[0m ${label}  \x1b[31m${msg}\x1b[0m`);
}

/** Section header for grouped output. */
export function section(title: string) {
  console.log(`\n\x1b[1m▶ ${title}\x1b[0m`);
}

/** Print elapsed with a right-aligned "Nms" formatting. */
export function ms(n: number): string {
  return `${n}ms`;
}
