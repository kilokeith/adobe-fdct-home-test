# Bedrock API contracts — pin these exactly

## ⚠️ Common failure: SD3.5 Large uses the MODERN body shape.

Use `prompt` (string) + `aspect_ratio`. Do NOT use the legacy SDXL
`text_prompts: [{text, weight}]` + `cfg_scale`/`steps`/`width`/`height` shape —
that's SDXL/SD3-era and will fail or behave unexpectedly on sd3-5-large-v1:0.

## Image — Stability SD3.5 Large (PRIMARY / "final" tier)

- modelId: `stability.sd3-5-large-v1:0` region: us-west-2
- Request body (text-to-image):
  { "prompt": "<hero scene prompt>",
  "mode": "text-to-image",
  "aspect_ratio": "1:1" | "9:16" | "16:9", // our 3 required ratios, native
  "output_format": "png", // png | jpeg | webp
  "negative_prompt": "<optional exclusions>",
  "seed": 0 } // 0 = random; set fixed for repro=repeatable demos
- Response: { "images": ["<base64>"], "seeds": [...], "finish_reasons": [...] }
  - finish_reasons[i] === null ⇒ success.
  - Non-null (e.g. "Filter reason: prompt"/"...output image") ⇒ content filtered;
    surface as a soft error on that ONE asset, mark it regenerable, don't crash the run.
- Decode: Buffer.from(images[0], 'base64') → hand to Sharp / write to store.

## Image — Stable Image Core (OPTIONAL "draft" tier, cheaper)

- modelId: `stability.stable-image-core-v1:1` region: us-west-2
- Same modern body/response shape. No inpaint/outpaint (not needed).
- Use behind the same ImageProvider via a `tier: 'draft' | 'final'` option.

## Copy — Claude Haiku 4.5 (via Bedrock Messages API)

- Use the Bedrock **Converse** API (cleaner than raw invoke for chat models),
  OR invoke_model with the Anthropic Messages schema. Prefer Converse.
- modelId: confirm exact string + whether a cross-region **inference profile**
  is required in your region via:
  aws bedrock list-foundation-models --region <r> \
   --query "modelSummaries[?contains(modelId,'haiku-4-5')].modelId"
  (Claude on Bedrock frequently needs a `us.anthropic.claude-haiku-4-5-...`
  inference-profile ID rather than the bare model ID. Try bare first; if you get
  an "on-demand not supported / use inference profile" error, switch to the us. ID.)
- Ask for STRICT JSON out: { "headline": "...", "cta": "..." } per (product, locale).
  Use a low temperature (~0.4) for consistent, on-brand copy. Parse defensively;
  on parse failure, retry once, then mark that copy asset regenerable.

## Auth for BOTH: standard boto3/AWS SDK credential chain.

No separate keys. One AWS identity covers Stability + Claude. is_available()
gates on presence of AWS creds. Never enter/echo secrets in code or logs.
