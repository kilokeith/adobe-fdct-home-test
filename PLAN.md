# Build Plan — vertical slices, thinnest working path first

Rule: after each phase, the thing RUNS and produces visible output. Never
build a layer that can't be exercised end-to-end. Commit per phase.

## Phase 0 — Skeleton + schema (no AI yet)

- Init: Next.js (App Router) + TS + Tailwind + shadcn/ui. Add /core and /cli.
- Write `campaign.schema.ts` (zod) + a sample `brief.json` (2 products).
- Write `brand-guidelines.json` + its zod schema.
- Stub `ImageProvider`/`CopyProvider` interfaces + a FAKE impl that returns a
  solid-color PNG and a canned string. Wire `runCampaign` + `generateAsset`
  around the fakes.
- CLI: `generate --brief --assets --out` runs the fake pipeline and writes
  `/out/<product>/<ratio>/<locale>.png`. THIS PROVES THE CORE + CLI + FOLDER
  OUTPUT — i.e. the assignment's minimum — before any API exists.

## Phase 1 — Sharp compositing (still fake AI)

- `compositor.ts`: take a background PNG + a copy string + brand colors/fonts,
  overlay headline/CTA via SVG text layer, output per aspect ratio.
- CLI output now shows real composited posts with the campaign message. Verify
  1:1 / 9:16 / 16:9 all render text correctly.

## Phase 2 — Real Bedrock providers

- `stability.ts`: SD3.5 Large via bedrock-runtime invoke_model, native
  `aspect_ratio`. Base64 PNG → buffer. (Add Core as a `tier: 'draft'` option.)
- `claude-copy.ts`: Haiku 4.5 → localized headline+CTA JSON, prompt fed by
  brand voice + prohibitedWords + region/audience/locale.
- Swap fakes for real providers behind the same interfaces. CLI now generates
  real campaigns end-to-end. Measure + log latency and per-call cost.

## Phase 3 — Storage + asset reuse

- `AssetStore` interface; `fs-store` (CLI). `s3-store` for web.
- Reuse uploaded input assets when present (skip generation, note "reused").
- CLI writes run manifest + stats.json alongside images.

## Phase 4 — Web input layer

- Amplify `<Authenticator>` gate.
- New-campaign page: brief form (builds JSON, live preview) + JSON/YAML upload,
  both validated by the shared schema. Region/audience → rule-based locale
  suggestions; English default; toggleable checkboxes.
- Persist in-progress brief + locale selections to localStorage.

## Phase 5 — Web run + live status + results

- POST /api/campaigns → starts runCampaign, returns jobId.
- SSE route: onProgress → events; client shows per-asset loading/status.
- Results grid: every asset tile has a Regenerate button →
  /api/assets/[id]/regenerate re-runs ONE generateAsset, swaps that result
  only. Parallel gen via p-limit. Cache results to localStorage.
- Save/Complete → writes finalized campaign to S3 (mirrors folder structure).

## Phase 6 — Bonuses, in priority order

1. `brand-check.ts` + compliance badge per asset + pass-rate feeding dashboard.
2. Dashboard: 5 tiles from real run data.
3. Localization demo: English + Spanish.
4. (Optional) prohibited-word check.

## Phase 7 — Polish + deliverables

- README (see CLAUDE.md checklist). Record 2–3 min demo showing BOTH the CLI
  pipeline and the web app on the same core. Verify a clean-clone local run.
