/**
 * AssetStore — the pipeline's ONLY I/O seam.
 *
 * WHY an interface (not direct fs / aws-sdk calls in the pipeline):
 * the same core has to serve two very different hosts — the CLI (writes
 * to a local folder) and the Next.js web app (writes to S3). Both are
 * handed a store that already knows how to speak to its backend, so
 * `runCampaign` never imports Node's `fs` or the AWS SDK. That's what
 * keeps `/core` framework-free.
 *
 * TWO SCOPES: every store has two independent roots.
 *
 *   1. RUN scope — everything the pipeline PRODUCES. Tiles, manifests,
 *      intermediates. Backed by a filesystem directory for FS, an S3 key
 *      prefix for S3. The `get/put/exists/list` primitives address keys
 *      under this scope; `writeAsset` / `writeRunFile` / `writeIntermediate`
 *      are thin wrappers that compute a canonical key and delegate.
 *
 *   2. INPUT scope — pre-existing assets the pipeline may REUSE as a
 *      product's hero instead of generating one. Backed by a separate
 *      filesystem directory for FS, an S3 key prefix for S3. Read-only
 *      from the pipeline's perspective (writes happen via the web
 *      app's upload flow, or manually for the CLI). Accessed via
 *      `readInput(key)` — returns `null` on absence rather than throwing.
 *
 * WHY the two scopes are in one interface (not two): the pipeline
 * naturally hands one store around; splitting would require two objects
 * to plumb through. Documenting the two roots up front is cheaper than
 * spreading them over two types.
 *
 * WHY the primitives (`get/put/exists/list`) in addition to the wrappers:
 * primitives let future features (Phase 5 per-tile regenerate, dashboard
 * enumeration, run comparison) address arbitrary keys without adding a
 * new interface method for every use. The wrappers exist because the
 * pipeline's writes have canonical key shapes worth naming once so
 * callers can't drift.
 */
import type { TileJob } from "../schema/campaign.schema";

export interface AssetStore {
  // ── RUN SCOPE (outputs) ────────────────────────────────────────────

  /** Fetch bytes at `key` (relative to the run scope). `null` on absence. */
  get(key: string): Promise<Buffer | null>;

  /** Persist bytes at `key`. Returns the addressable location — a path
   *  for FS, an `s3://bucket/key` URI for S3. `contentType` is honored
   *  by backends that carry MIME metadata (S3) and ignored by those
   *  that don't (FS). */
  put(
    key: string,
    bytes: Buffer,
    opts?: { contentType?: string },
  ): Promise<{ location: string }>;

  /** Does `key` exist under the run scope? Cheaper than `get` when we
   *  only need to check presence (skips downloading the bytes on S3). */
  exists(key: string): Promise<boolean>;

  /** List keys under `prefix` (relative to the run scope). Returns keys
   *  relative to the run scope root — the caller can prepend the run
   *  scope to reconstruct full paths if needed. Directory-only entries
   *  are omitted. Absence of the prefix returns `[]`, not an error. */
  list(prefix: string): Promise<string[]>;

  // ── Convenience wrappers over the primitives ────────────────────────

  /** Persist a finished tile (composited PNG) at its canonical key
   *  `<slug(product)>/<ratio>/<locale>.png`. Takes a `TileJob`; the
   *  copy job that produced the strings on the tile has no ratio and
   *  cannot address a per-ratio file. */
  writeAsset(job: TileJob, bytes: Buffer): Promise<{ location: string }>;

  /** Persist a run-level file (`manifest.json`, `stats.json`) at the
   *  run scope root. */
  writeRunFile(name: string, contents: string): Promise<{ location: string }>;

  /** Persist a diagnostic intermediate (raw hero, pre-composite crops).
   *  `subpath` is a forward-slash-relative key within the run scope
   *  (e.g. `_hero/<product-slug>/hero.png`). */
  writeIntermediate(subpath: string, bytes: Buffer): Promise<{ location: string }>;

  // ── INPUT SCOPE (uploads / reuse) ───────────────────────────────────

  /** Look up an uploaded input asset by relative key. Returns `null` on
   *  absence — the pipeline treats absence as "generate a new hero
   *  image", not an error. Used by `tryReuseHero`. */
  readInput(inputKey: string): Promise<Buffer | null>;
}
