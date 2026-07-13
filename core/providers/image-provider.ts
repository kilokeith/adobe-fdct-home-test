/**
 * ImageProvider — the ONLY seam the pipeline knows about for image generation.
 * The pipeline never imports a concrete provider; it receives one. This is the
 * swap point that makes "Stability today, something else tomorrow" a one-file change,
 * and it's what lets Phase 0 run end-to-end on a fake before any AWS call exists.
 */
// Ratio is defined once in core/config/aspect-ratios.ts and re-exported here
// so provider consumers still get it from the "providers" namespace they
// already import from.
export type { Ratio } from "../config/aspect-ratios";
import type { Ratio } from "../config/aspect-ratios";

export type ImageTier = "draft" | "final";

export interface ImageGenRequest {
  prompt: string;
  ratio: Ratio;
  tier?: ImageTier; // draft → cheaper Core model; final → SD3.5 Large
  negativePrompt?: string;
  seed?: number; // fixed seed = reproducible demo
}

export interface ImageGenResult {
  image: Buffer; // decoded PNG/JPEG bytes, ready for Sharp
  model: string; // which model actually ran (for the stats/manifest)
  costUsd: number; // per-image cost of THIS call
  latencyMs: number;
  seed?: number;
}

export interface ImageProvider {
  readonly name: string;
  isAvailable(): Promise<boolean>; // gates on AWS creds etc.
  generate(req: ImageGenRequest): Promise<ImageGenResult>;
}
