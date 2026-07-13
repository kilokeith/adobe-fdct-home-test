/**
 * Fake providers — deterministic offline fallback + CI shim.
 *
 * PIPELINE USAGE (Phase 2 architecture): the pipeline calls `FakeImageProvider`
 * ONCE per product with `ratio: HERO_SOURCE_RATIO` (currently "16:9", see
 * `core/config/aspect-ratios.ts`), then crops to other ratios via
 * `core/pipeline/crop.ts`. Fakes still accept any ratio via the interface so
 * tests that want to bypass the crop step can request a ratio directly.
 *
 * WHY solid-color output (not e.g. procedural gradients): the fake output is
 * DELIBERATELY visually obvious as fake — a flat blue-gray rectangle is
 * impossible to mistake for a real product hero. It's a "this ran without
 * Bedrock" tell you can spot from across the room.
 */
import sharp from "sharp";
import { ImageProvider, ImageGenRequest, ImageGenResult } from "./image-provider";
import { CopyProvider, CopyGenRequest, CopyGenResult } from "./copy-provider";
import { RATIO_DIMS } from "../config/aspect-ratios";

export class FakeImageProvider implements ImageProvider {
  name = "fake-image";
  async isAvailable() {
    return true;
  }
  async generate(req: ImageGenRequest): Promise<ImageGenResult> {
    const { w, h } = RATIO_DIMS[req.ratio];
    // deterministic solid-color placeholder so output is visually obvious as fake
    const image = await sharp({
      create: { width: w, height: h, channels: 3, background: { r: 90, g: 120, b: 170 } },
    })
      .png()
      .toBuffer();
    return { image, model: "fake", costUsd: 0, latencyMs: 5, seed: req.seed };
  }
}

export class FakeCopyProvider implements CopyProvider {
  name = "fake-copy";
  async isAvailable() {
    return true;
  }
  async generate(req: CopyGenRequest): Promise<CopyGenResult> {
    return {
      headline: `${req.campaignMessage} [${req.locale}]`,
      cta:
        req.locale === "es" ? "Compra ya"
        : req.locale === "fr" ? "Achetez"
        : req.locale === "ja" ? "今すぐ購入"
        : "Shop now",
      locale: req.locale,
      model: "fake",
      costUsd: 0,
      latencyMs: 2,
    };
  }
}
