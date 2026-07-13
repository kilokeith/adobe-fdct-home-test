/**
 * Filesystem-backed AssetStore for the CLI.
 *
 * Two scopes (see `asset-store.ts` header):
 *   - Run scope  = `outDir`      (e.g. `./out`)
 *   - Input scope = `assetsDir`  (e.g. `./examples/assets`)
 *
 * Layout under the run scope:
 *   `<outDir>/<product-slug>/<ratio>/<locale>.png`  — finished tiles
 *   `<outDir>/_hero/<subpath>`                       — diagnostic intermediates
 *   `<outDir>/manifest.json`, `<outDir>/stats.json`  — run-level files
 *
 * This is the EXACT tree the assignment specifies for deliverables; the
 * `_hero/` sidecar is a diagnostic addition that makes "did the crop
 * work?" a Finder click, not a manifest hunt.
 *
 * WHY slugging product names: `AquaBurst Sparkling Water` becomes
 * `aquaburst-sparkling-water`. Spaces and case make paths fragile across
 * shells and OSes, and hurt sortability. Slug is Unicode-aware so
 * non-ASCII product names still yield readable directories.
 *
 * LIMITATION: two products that slug to the same string would collide. Not
 * a risk on the sample brief; if it becomes one, we'd append a short hash —
 * noted, not solved.
 */
import { mkdir, writeFile, readFile, readdir, stat } from "node:fs/promises";
import { join, dirname } from "node:path";
import type { AssetStore } from "./asset-store";
import type { TileJob } from "../schema/campaign.schema";

/** Lowercase + collapse non-letter/number runs to `-`; trim edge dashes. */
export function slug(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

export class FsStore implements AssetStore {
  constructor(
    private readonly outDir: string,
    private readonly assetsDir: string,
  ) {}

  // ── Primitives on the RUN scope ─────────────────────────────────────

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(join(this.outDir, key));
    } catch {
      return null; // ENOENT et al. → absence, not an error
    }
  }

  async put(key: string, bytes: Buffer): Promise<{ location: string }> {
    // `contentType` is a no-op on FS — MIME lives in the file extension.
    const path = join(this.outDir, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    return { location: path };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(join(this.outDir, key));
      return true;
    } catch {
      return false;
    }
  }

  async list(prefix: string): Promise<string[]> {
    const base = join(this.outDir, prefix);
    try {
      // Recursive listing under prefix. `readdir(dir, { recursive: true })`
      // returns paths RELATIVE to `dir` in Node 18.17+. We then prepend
      // the caller's prefix so the returned keys are relative to the run
      // scope root, matching S3's semantics.
      const relative = await readdir(base, { recursive: true });
      const withStat = await Promise.all(
        relative.map(async (r) => {
          const p = join(base, r);
          try {
            const s = await stat(p);
            return s.isFile() ? r : null;
          } catch {
            return null;
          }
        }),
      );
      const files = withStat.filter((r): r is string => r !== null);
      const norm = (s: string) => s.split(/[\\/]/).join("/"); // normalize sep
      return files.map((f) =>
        `${prefix ? norm(prefix).replace(/\/+$/, "") + "/" : ""}${norm(f)}`,
      );
    } catch {
      return [];
    }
  }

  // ── Convenience wrappers ────────────────────────────────────────────

  async writeAsset(job: TileJob, bytes: Buffer) {
    return this.put(`${slug(job.product)}/${job.ratio}/${job.locale}.png`, bytes);
  }

  async writeRunFile(name: string, contents: string) {
    return this.put(name, Buffer.from(contents, "utf8"));
  }

  async writeIntermediate(subpath: string, bytes: Buffer) {
    return this.put(subpath, bytes);
  }

  // ── INPUT scope ─────────────────────────────────────────────────────

  async readInput(inputKey: string): Promise<Buffer | null> {
    try {
      return await readFile(join(this.assetsDir, inputKey));
    } catch {
      return null;
    }
  }
}
