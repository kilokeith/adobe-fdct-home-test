/**
 * Hero-reuse lookup.
 *
 * WHY a dedicated module (not inline in `run-campaign.ts` or in the
 * store): the LOOKUP POLICY — "try assetHint first, then fall back to
 * slugified product name with common extensions" — is a pipeline concern,
 * not a storage backend concern. Both `FsStore` and `S3Store` know how
 * to serve bytes by key; only the pipeline decides which keys to ask for.
 * Keeping the policy here means the two stores stay simple and the reuse
 * behavior is one file to defend.
 *
 * WHY multiple extensions: the assignment says "reuse when available",
 * and creative teams don't always know the file extension of the asset
 * they dropped in the bucket. Trying `.png/.jpg/.jpeg/.webp` in a fixed
 * order gives predictable behavior without forcing the user to spell it.
 *
 * TRADEOFF: extension search adds up to 4 lookups per product on a miss.
 * That's 4 `HeadObject`-equivalent calls on S3 per unmatched product —
 * negligible for our brief size, worth watching if a run has hundreds
 * of products.
 */
import type { AssetStore } from "../storage/asset-store";
import { slug } from "../storage/fs-store";

/** Filename extensions checked when falling back from `assetHint` to the
 *  slugified product name. Order matters: PNG first (lossless, matches
 *  our compositor output), then JPEG variants, then WebP. */
const INPUT_EXTENSION_FALLBACKS = ["png", "jpg", "jpeg", "webp"] as const;

export interface ReusableProduct {
  name: string;
  assetHint?: string | null;
}

/**
 * Try to load a pre-existing hero image for `product`. Returns the bytes
 * on success, `null` on miss. Non-throwing — a miss is the normal case
 * that triggers hero generation upstream.
 */
export async function tryReuseHero(
  product: ReusableProduct,
  store: AssetStore,
): Promise<Buffer | null> {
  // 1. Explicit assetHint from the brief wins — the user told us exactly
  //    which file to use for this product.
  if (product.assetHint) {
    const bytes = await store.readInput(product.assetHint);
    if (bytes) return bytes;
  }

  // 2. Fall back to slugified product name with each supported extension.
  //    A product `"AquaBurst Sparkling Water"` looks for
  //    `aquaburst-sparkling-water.{png,jpg,jpeg,webp}` in the input scope.
  const productSlug = slug(product.name);
  for (const ext of INPUT_EXTENSION_FALLBACKS) {
    const bytes = await store.readInput(`${productSlug}.${ext}`);
    if (bytes) return bytes;
  }

  return null;
}
