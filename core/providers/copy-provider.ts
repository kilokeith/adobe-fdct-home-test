/**
 * CopyProvider — seam for localized copy generation. Returns STRINGS the
 * compositor burns onto the image; never renders text into the image itself.
 */
export interface CopyGenRequest {
  productName: string;
  productDescription: string;
  campaignMessage: string; // the human's core message; copy should honor it
  targetRegion: string;
  targetAudience: string;
  locale: "en" | "es" | "ja" | "fr";
  brandVoice: { tone: string; avoid: string[] };
  prohibitedWords: string[];
}

export interface CopyGenResult {
  headline: string;
  cta: string;
  locale: string;
  model: string;
  costUsd: number;
  latencyMs: number;
}

export interface CopyProvider {
  readonly name: string;
  isAvailable(): Promise<boolean>;
  generate(req: CopyGenRequest): Promise<CopyGenResult>;
}
