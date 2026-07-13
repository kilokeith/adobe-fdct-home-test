/**
 * Fake providers for Phase 0/1 — let the ENTIRE pipeline, CLI, folder output,
 * and compositing be built and verified before any Bedrock call or AWS auth.
 * When Phase 2 swaps in real providers behind the same interfaces, any breakage
 * is provably in the provider, not the pipeline. Deliberate, not lazy.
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
