/**
 * Filesystem-backed AssetStore for the CLI.
 *
 * Layout: `<outDir>/<product-slug>/<ratio>/<locale>.png` (+ manifest.json,
 * stats.json). This is the EXACT tree the assignment specifies — the CLI
 * proves the folder contract before any web or S3 code exists.
 *
 * WHY slugging product names: `AquaBurst Sparkling Water` becomes
 * `aquaburst-sparkling-water`. Spaces and case make paths fragile across shells
 * and OSes, and hurt sortability. Slug is Unicode-aware (letters/numbers) so
 * non-ASCII product names still yield readable directories.
 *
 * LIMITATION: two products that slug to the same string would collide. Not a
 * risk on the sample brief; if it ever were, we'd append a short hash — noted,
 * not solved, in Phase 0.
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import type { AssetStore } from "./asset-store";
import type { AssetJob } from "../schema/campaign.schema";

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

  async writeAsset(job: AssetJob, bytes: Buffer) {
    // Only the composited image lands as a file; copy strings live in manifest.json.
    if (job.assetType !== "image") {
      throw new Error(`FsStore.writeAsset expects assetType='image', got '${job.assetType}'`);
    }
    const path = join(this.outDir, slug(job.product), job.ratio, `${job.locale}.png`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    return { location: path };
  }

  async writeRunFile(name: string, contents: string) {
    const path = join(this.outDir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
    return { location: path };
  }

  async readInputAsset(hint: string) {
    try {
      return await readFile(join(this.assetsDir, hint));
    } catch {
      return null; // absence isn't an error — the pipeline falls back to generation
    }
  }
}
