# Bedrock API contracts — pin these exactly

## ⚠️ Common failure: SD3.5 Large uses the MODERN body shape.

Use `prompt` (string) + `aspect_ratio`. Do NOT use the legacy SDXL
`text_prompts: [{text, weight}]` + `cfg_scale`/`steps`/`width`/`height` shape —
that's SDXL/SD3-era and will fail or behave unexpectedly on sd3-5-large-v1:0.

## Image — Stability SD3.5 Large (PRIMARY / "final" tier)

- modelId: `stability.sd3-5-large-v1:0` region: us-west-2
- **Pipeline call pattern (Phase 2 architecture):** the pipeline invokes Stability
  ONCE per PRODUCT, always with `aspect_ratio: "16:9"`. The other two ratios
  (`1:1`, `9:16`) are derived from that single wide hero via
  `core/pipeline/crop.ts` using a DETERMINISTIC focal-point crop (not
  Sharp's `attention` gravity — see below). This drops Stability calls from
  `products × ratios × locales` (18 for the sample brief) to just `products`
  (2 for the same brief).
  - Rationale: locale is a copy concern, not an imagery concern. Wide
    source geometry is the only shape that lets one hero survive all three
    crops without slicing the subject — every target ratio is narrower
    than or equal to 16:9, so every crop is HORIZONTAL and never trims
    vertical extent. A full-height product survives every ratio top-to-
    bottom. See `crop.ts` and `hero-prompt.ts` for the geometry proof.
  - Deterministic crop, not `attention`: because the hero prompt promises
    a KNOWN horizontal focal point (~20% from left) and a bounded product
    width (≤~28% of source), the crop uses `.extract()` at a computed
    left offset. This beats saliency guessing — attention can lock on a
    highlight or reflection instead of the product itself.
  - Per-ratio crop focal: `1:1` anchors on the product's horizontal
    position; `9:16` centers horizontally on the source (portrait tiles
    read better with balanced framing, at the cost of the product
    possibly sitting at the crop's edge). See
    `crop.ts::CROP_FOCAL_X_FOR_RATIO`.
  - Prior alternatives tried and rejected: 9:16 tall source (sliced the
    subject on 1:1 and 16:9); 1:1 square source with a small centered
    subject (shrunk the product in every ratio, and both non-square crops
    needed ~2× upscaling). Wide-source wins on subject preservation.
  - Alternative considered but not used: per-ratio native generation via
    `aspect_ratio` (three DIFFERENT heroes per product, no shared imagery
    across locales). Kept in reserve if the deterministic crop still
    clips on real photography.
- Request body (text-to-image):
  { "prompt": "<hero scene prompt + composition rules>",
  "mode": "text-to-image",
  "aspect_ratio": "16:9", // ALWAYS 16:9 from the pipeline; interface is polymorphic
  "output_format": "png", // png | jpeg | webp
  "negative_prompt": "<optional exclusions>",
  "seed": 0 } // 0 = random; set fixed for repro=repeatable demos
- Hero prompts are built by `core/pipeline/hero-prompt.ts` — brief-supplied
  scene description + a structured composition-rules block: subject at full
  vertical height (~90% of frame, small top/bottom margin), horizontal
  center ~20% from the left edge, product width ≤ ~25% of frame width, the
  right side clean/uncluttered background, no burned-in text or logos.
  These rules pair 1:1 with `crop.ts`'s `PRODUCT_FOCAL_FRACTION_X` and
  `MAX_PRODUCT_WIDTH_FRACTION` — change one, change the other.
- Response: { "images": ["<base64>"], "seeds": [...], "finish_reasons": [...] }
  - finish_reasons[i] === null ⇒ success.
  - Non-null (e.g. "Filter reason: prompt"/"...output image") ⇒ content filtered;
    surface as a soft error on that ONE hero, cascade "hero: <reason>" to every
    tile of that product, mark the hero regenerable, don't crash the run.
- Decode: Buffer.from(images[0], 'base64') → hand to Sharp / write to store.

## Image — Stable Image Core (OPTIONAL "draft" tier, cheaper)

- modelId: `stability.stable-image-core-v1:1` region: us-west-2
- Same modern body/response shape. No inpaint/outpaint (not needed).
- Selected behind the same ImageProvider via a `tier: 'draft' | 'final'` option.
  Same "one 9:16 hero per product" pattern applies.

## Copy — Claude Haiku 4.5 (via Bedrock Messages API)

- Use the Bedrock **Converse** API (cleaner than raw invoke for chat models),
  OR invoke_model with the Anthropic Messages schema. Prefer Converse.
- **Pipeline call pattern:** ONE call per (product × LOCALE) — NOT per
  ratio. Copy is CONTENT (product × audience × language); aspect ratio
  only affects how the strings are PLACED on the canvas, not what they
  say. One (product, locale) copy call produces text that the compositor
  lands on all three ratio crops for that pair.
  - Cost impact for the sample brief: 6 copy calls instead of 18. Also
    kills the brand-consistency risk of getting three slightly different
    English headlines for the same product (Claude output isn't
    deterministic at temperature 0.4).
  - Prior iteration: copy per (product × ratio × locale). Rejected on
    cost + brand-consistency grounds.
- modelId: confirm exact string + whether a cross-region **inference profile**
  is required in your region via:
  aws bedrock list-foundation-models --region <r> \
   --query "modelSummaries[?contains(modelId,'haiku-4-5')].modelId"
  (Claude on Bedrock frequently needs a `us.anthropic.claude-haiku-4-5-...`
  inference-profile ID rather than the bare model ID. Try bare first; if you get
  an "on-demand not supported / use inference profile" error, switch to the us. ID.)
- Ask for STRICT JSON out: { "headline": "...", "cta": "..." } per (product, locale).
  Use a low temperature (~0.4) for consistent, on-brand copy.
- **Assistant prefill** with `{"headline": "` in the messages array — the model
  continues from an open brace and cannot emit a code fence. Kills Claude's
  markdown-wrap-my-JSON reflex without prompt gymnastics. Belt-and-braces:
  a defensive `{...}` extractor is still in place for any future model that
  ignores the prefill.
- On parse failure, retry once, then mark that copy asset regenerable.

## Auth for BOTH: standard boto3/AWS SDK credential chain.

No separate keys. One AWS identity covers Stability + Claude. is_available()
gates on presence of AWS creds. Never enter/echo secrets in code or logs.
