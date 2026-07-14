# Creative Automation Pipeline

Turns a campaign brief into on-brand social ad variants (image + localized copy)
across 1:1 / 9:16 / 16:9, for ≥2 products, using GenAI on AWS Bedrock.
One shared core, two entry points: a headless CLI and a Next.js web app.

## Quickstart

### Prerequisites

- Node >=20.9.0 (per `next`'s `engines` field) and [pnpm](https://pnpm.io).
- An AWS account with Bedrock **model access** granted for
  `stability.sd3-5-large-v1:0` (us-west-2) and Claude Haiku 4.5. Without
  this, both the CLI and the web app still run end-to-end — see "Running
  without AWS credentials" below.
- `pnpm install`
- `cp .env.example .env` and fill in `AWS_REGION`, `AWS_PROFILE` (or
  `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`), the `BEDROCK_*` model IDs,
  and `S3_BUCKET` (web only — see "Storage" below). `COGNITO_*` /
  `NEXT_PUBLIC_COGNITO_*` are optional; leaving them unset runs the web app
  in local-dev mode with no sign-in gate.

### Running without AWS credentials

`core/providers/factory.ts` falls back to `FakeImageProvider` /
`FakeCopyProvider` whenever `AWS_REGION` or the Bedrock model IDs are unset
or still the `.env.example` placeholder — no code path change needed. Fakes
render a deliberately-obvious flat-color hero (never mistakable for a real
generation) through the SAME compositor, crop, font, and QA code as real
Bedrock output, so this is a real way to exercise the whole pipeline —
including the font/logo rendering and the brand-compliance check flagging
the fake hero as off-brand (expected: the flat placeholder color isn't
close to any real brand color) — without spending anything.

### CLI (this is the assignment's core, standalone)

```
pnpm run cli generate \
--brief ./examples/brief.json \
--brand ./examples/brand-guidelines.json \
--assets ./examples/assets \
--out ./out

# or without assets or brand guidelines
pnpm run cli generate --brief ./examples/brief.json --out ./out
```

> **No `--` before `generate`.** `pnpm run cli -- generate ...` looks like
> the idiomatic way to forward args, but `tsx` (unlike a plain `node -e`)
> passes the literal `--` token through into `process.argv`. Node's
> `util.parseArgs` then treats THAT as its own option-terminator and dumps
> every following token — including `--brief`, `--assets`, `--out` — into
> `positionals` unparsed, so `values.brief` stays `undefined` and the CLI
> exits with "Missing required --brief <path>". Omitting the pnpm-level
> `--` (there's nothing ambiguous to separate here — `cli` takes no flags
> of its own) avoids the bug entirely.

Outputs `out/campaigns/<campaignId>/<product-slug>/<ratio>/<locale>.png` +
`_hero/<product-slug>/` (diagnostic pre-composite crops) + `manifest.json`

- `stats.json`, all under `out/campaigns/<campaignId>/`.

### Web app

```
pnpm run dev   # sign in via Cognito if configured, build/upload a brief, generate, fine-tune, view dashboard
```

Open http://localhost:3000. The saved-campaigns list at `/campaigns` only
shows anything if `STORAGE_DRIVER=s3` is set (see `.env.example`) — the FS
driver has no cross-run index, by design (see Assumptions & limitations).
`/brand` edits the global brand-guidelines template new campaigns inherit —
see "Brand guidelines" below for the full model.

## Example input / output

`examples/brief.json` (2 products, 3 locales, all 3 ratios):

```json
{
  "campaignName": "Summer Hydration Push 2026",
  "products": [
    {
      "name": "AquaBurst Sparkling Water",
      "description": "A chilled can of AquaBurst sparkling water with citrus garnish, ...",
      "assetHint": "aquaburst-can.png"
    },
    {
      "name": "VitaGlow Electrolyte Mix",
      "description": "A glass of vibrant orange VitaGlow electrolyte drink beside its sachet, ...",
      "assetHint": null
    }
  ],
  "targetRegion": "Mexico and Quebec",
  "targetAudience": "Active millennials and Gen Z who exercise outdoors",
  "campaignMessage": "Refresh your every move.",
  "locales": ["en", "es", "fr"],
  "aspectRatios": ["1:1", "9:16", "16:9"]
}
```

Running that brief (`pnpm run cli generate --brief ./examples/brief.json --assets ./examples/assets --out ./out`, fake providers — no AWS creds in this environment) produces:

```
out/campaigns/run-<timestamp>/
├── manifest.json                              # brief + every hero/copy/tile outcome
├── stats.json                                 # aggregated run metrics
├── _hero/                                     # diagnostic: raw hero + pre-composite crops
│   ├── aquaburst-sparkling-water/{hero,1x1,9x16,16x9}.png
│   └── vitaglow-electrolyte-mix/{hero,1x1,9x16,16x9}.png
├── aquaburst-sparkling-water/
│   ├── 1:1/{en,es,fr}.png
│   ├── 9:16/{en,es,fr}.png
│   └── 16:9/{en,es,fr}.png
└── vitaglow-electrolyte-mix/
    ├── 1:1/{en,es,fr}.png
    ├── 9:16/{en,es,fr}.png
    └── 16:9/{en,es,fr}.png
```

One finished tile (`aquaburst-sparkling-water/1:1/en.png`) from that run —
fake hero, but real Adobe Clean text via the compositor and the real brand
logo (both real code paths; only the hero image itself is a fake
placeholder, and the reused input asset — `assetHint: "aquaburst-can.png"`
— is visible as a dark rounded rectangle since that example asset is a
plain product silhouette, not a photographic hero):

![Sample output tile](examples/sample-output/aquaburst-1x1-en.png)

`stats.json` from that same fake run (cost is $0 because no Bedrock calls
were made; `brandCompliancePassRate: 0` is expected — the fake hero's flat
color is deliberately far from every real brand color, see "Running without
AWS credentials" above):

```json
{
  "variantsProduced": 18,
  "heroImagesGenerated": 1,
  "heroImagesReused": 1,
  "costPerVariantUsd": 0,
  "totalCostUsd": 0,
  "timeSavedMinutes": 540,
  "timeReductionPct": 100,
  "brandCompliancePassRate": 0,
  "heroLatencyP50Ms": 0,
  "heroLatencyP95Ms": 0,
  "pipelineMinutes": 0,
  "apiCalls": 8
}
```

## Architecture & key design decisions

- **One core, two adapters.** `/core` has zero framework imports; `/cli` and
  `/app` both consume it. This is why the same engine backs both.
- **Stability SD3.5 Large (not Nova Canvas).** Nova Canvas/Titan are Bedrock
  _legacy_ (EOL 2026-09-30); AWS names Stability as the successor. Provider
  is swappable in one file.
- **One WIDE 16:9 hero per product, cropped to 1:1 and 9:16.** Locale is a
  copy concern, not an imagery concern — the same product should look
  identical across all its ratios and locales. The pipeline generates a
  single wide hero per product and derives the other two ratios via a
  deterministic focal-point crop (`.extract()` at a known left offset;
  full source height retained). Image call count = product count, not
  `products × ratios × locales`. For the sample 2-product brief that's
  2 Stability calls total (~$0.13) instead of 18 (~$1.17). Because every
  target crop is horizontal, vertical extent is never trimmed — a full-
  height product survives every ratio. The 9:16 crop is upsampled ~2.5×;
  1:1 and 16:9 upsample ~1.4×. Alternative considered: per-ratio native
  generation via `aspect_ratio` (kept in reserve if the crop clips on
  real photography). Prior iterations used tall (9:16) then square (1:1)
  sources; both sliced the subject in at least one direction. Only wide-
  source geometry preserves a full-height subject across all ratios.
- **Deterministic focal-point crop, not attention gravity.** The hero
  prompt promises the model will place the product at a KNOWN horizontal
  focal point (~20% from left) with a bounded horizontal width. The crop
  code assumes the promise and extracts accordingly. Naming the coupling
  explicitly (`PRODUCT_FOCAL_FRACTION_X` / `MAX_PRODUCT_WIDTH_FRACTION`)
  beats saliency guessing — attention gravity locks on the wrong region
  when a product photo has strong highlights or reflections.
- **Per-ratio crop policy.** The 1:1 crop is product-anchored (uses the
  product focal x). The 9:16 crop is HORIZONTALLY CENTERED on the source
  — a portrait/Stories tile reads better with balanced framing, even at
  the cost of the product possibly sitting near the crop's edge or off-
  frame. That's an intentional editorial choice, documented in
  `crop.ts::CROP_FOCAL_X_FOR_RATIO`. If your brand needs the product in
  every ratio, move the source focal closer to 0.35 and revisit.
- **Crop-friendly hero prompt.** `core/pipeline/hero-prompt.ts` appends
  structured composition rules: subject at full vertical height (~90%),
  horizontal center at ~20% from left, product width ≤ ~25%, right side
  clean background (natural copy-overlay space), no burned-in text/logos.
- **Claude Haiku 4.5 for copy**, one call per (product × LOCALE) — NOT
  per ratio. Copy is CONTENT (product × audience × language); aspect
  ratio only affects placement, not what the strings say. One call
  produces text that the compositor lands on all three ratio crops for
  that (product, locale) pair. For the sample brief that's 6 copy
  calls, not 18 — 3× spend reduction plus brand-consistency guarantee.
  Strict-JSON output enforced via assistant-prefill (`{"headline": "`)
  so the model can't wrap output in markdown code fences.
- **Text via Sharp, not the image model.** Pixel-perfect, on-brand,
  localizable; avoids garbled model-rendered text. The compositor's
  per-ratio layout (top vs. bottom text zone, font sizing, safe zones)
  is genuinely ratio-specific — only the STRINGS are shared across
  ratios, never the composition.
- **Three atomic units.** HERO per product; COPY per (product,
  locale); TILE per (product, ratio, locale). Each is independently
  addressable + re-runnable. Regenerate a hero → cascade 9 tiles.
  Regenerate a copy → cascade 3 tiles for that (product, locale).
  Regenerate a tile alone → just re-composite (rare; composition is
  deterministic).
- **Compliance-by-construction.** A `RenderPack` preflight opens the logo
  file and required font weights at run start; a missing input fails the
  run at the boundary, so no code path can produce a "post" without the
  brand mark. Pixel-QA is reserved for the one artifact we don't control:
  the model hero.
- **Storage behind an interface, backends chosen by env.** `AssetStore`
  is the pipeline's only I/O seam. Two implementations —
  `FsStore` (CLI default) and `S3Store` (web app / opt-in via
  `STORAGE_DRIVER=s3 S3_BUCKET=…`). Same interface, same output tree
  (`<product>/<ratio>/<locale>.png`) mirrored into either a directory or
  an S3 key prefix. The pipeline never imports `node:fs` or the AWS SDK
  directly — that's why `/core` stays framework-free.
- **Asset REUSE.** Before calling the image provider, the pipeline asks
  the store if there's an existing input hero for this product. Match
  by explicit `assetHint` in the brief, or fall back to
  `<slug(product.name)>.{png,jpg,jpeg,webp}` in the assets scope. A hit
  skips Bedrock entirely (cost = 0, latency ~0), runs the same crop +
  compositor + QA pass, and marks `reused: true` in the manifest.
  `stats.json` reports `heroImagesGenerated` vs `heroImagesReused` so
  the reuse rate is directly countable. Reused inputs whose composition
  doesn't match the wide-16:9 contract may produce imperfect crops —
  documented tradeoff; the user's request to reuse wins.
- **`manifest.json` + `stats.json` per run.** Manifest records the
  brief, every hero (with `reused` / `model` / `latencyMs` / `costUsd` /
  `qaFlag`), and every tile (with `headline` / `cta` / `location` /
  `heroModel` / `copyModel` / `qaFlags`). Stats aggregates run-level
  numbers. Together they make finalized campaigns revisitable — same
  data on FS or in S3.
- **`localStorage` for working state; S3 for uploads + finalized campaigns.**
- **Rule-based region→locale suggestions** (deterministic, defensible).
- **Text always renders in Adobe Clean — not a brand-configurable font.**
  `BrandGuidelinesSchema` intentionally has NO `fonts` field. A brand-
  configurable typeface was considered; doing it for real means registering
  an arbitrary font family with the render environment (libvips/fontconfig)
  per brand, which is a real deployment risk this close to done. A schema
  field the compositor never read was worse than no field, so it was
  removed rather than left as a decorative no-op.
- **Deterministic seed by default; Regenerate deliberately breaks it.**
  `stability-image.ts` sends `seed: 0` whenever the caller doesn't supply
  one, and Stability treats `0` as a FIXED seed — so a run is reproducible
  by default (same brief + same brand → same hero), useful for demos and
  diffing. The one place that would be actively broken by that determinism
  is the web app's hero Regenerate button: reusing the same fixed seed
  would silently return the identical image and look like a no-op. Its
  route (`api/campaigns/[id]/regenerate`) passes `generateHero` a fresh
  random `seedOverride` for that one call only, so Regenerate always
  changes the result while the original run stays reproducible.

## Brand guidelines: global template + per-campaign snapshots

Brand guidelines are a two-tier model, web-app-only (the CLI just takes
`--brand <path>` directly — see Quickstart):

- **Global default** — one template at a fixed key, `/brand` in the web app
  to view/edit it. Reuses the same `AssetStore` abstraction every campaign
  uses via a reserved pseudo-campaign-ID scope (`makeStore(env, { runScope:
  "brand" })`), landing at `${S3_PREFIX}brand/guidelines.json` — no new
  storage interface needed for it. Falls back to the bundled
  `examples/brand-guidelines.json` if nothing's been explicitly saved yet.
  Saving is a deliberate, confirmed action (the `/brand` page requires
  checking "I understand this affects future campaigns" before it'll PUT) —
  it never touches an existing campaign.
- **Per-campaign snapshot** — at campaign creation, the pipeline
  `structuredClone`s the CURRENT global template into that campaign's own
  `RunContext.brand`. Deep-copy, not a reference: a saved campaign must
  render identically later even if the global template changes afterward —
  that's the whole point of a snapshot model, and `POST /api/campaigns`'s
  doc-comment spells out why a shared/cached reference would have quietly
  broken that guarantee. The snapshot is editable from the campaign's own
  page (same schema-validated form as `/brand`, reused as a component) —
  edits there only ever touch that one campaign.

**Where each tier lives, and when it moves:**

| | Global template | Campaign snapshot (in-memory) | Campaign snapshot (persisted) |
|---|---|---|---|
| Location | `brand/guidelines.json` on S3 | `job.ctx.brand` in the job store | `<campaignId>/guidelines.json` on S3 |
| Written by | `PUT /api/brand-guidelines` (explicit, confirmed) | Campaign creation (clone of global) + `PATCH /api/campaigns/[id]/guidelines` (an edit) | `POST /api/campaigns/[id]/save` (writes whatever's currently in `job.ctx.brand`) |
| Read by | `/brand` page, campaign creation | Regenerate, the compositor, QA checks | Cold-load (`GET /api/campaigns/[id]/manifest`, e.g. after a server restart) |

`/core` is untouched by any of this — `RunContext.brand: BrandGuidelines`
was already a plain input before this feature existed (the CLI has always
passed one in directly); the two-tier model is entirely a web-host-layer
concern layered on top, matching the localStorage-working-state /
S3-finalized split used everywhere else in the app: a campaign's guidelines
edits are local (`PATCH`, no S3 write) until the campaign is explicitly
Saved, exactly like the brief itself.

**Scope note:** editing covers colors/tolerance, logo `minWidthPx` /
`safeZonePct`, voice, and prohibited words — not the logo **file** itself.
Logo upload/registration is a separate concern, deliberately out of scope
here; `logo.path` is shown read-only in both editors.

## Success metrics (dashboard)

variants produced · time saved vs. manual baseline · cost per variant ·
brand-compliance pass rate · hero-generation latency p50/p95. All from real
run data; `manualMinutesPerVariant` is a stated, adjustable assumption.
Latency percentiles measure the HERO calls (the expensive, user-visible
operation); copy calls are sub-second and drown that signal.

## Testing

```
pnpm test          # runs once
pnpm test:watch    # watch mode
```

Targeted unit tests (Vitest) for `/core`'s PURE functions — the parts with
a checkable right answer, independent of any AI call:

- `tests/pipeline/crop.test.ts` — `cropToRatio`'s deterministic crop math.
  Places colored markers at known source coordinates and asserts where they
  land post-crop, which pins the actual focal-point CONTRACT (not just
  output dimensions) — including that 1:1 is product-anchored while 9:16 is
  source-centered, and that the edge-clamp behavior doesn't go negative.
- `tests/stats/metrics.test.ts` — `computeStats`'s cost/latency aggregation,
  p50/p95 percentiles, time-saved math, and divide-by-zero guards.
- `tests/qa/prohibited-word-check.test.ts` — whole-word boundary matching
  (no false-positive on a prohibited word as a substring of a longer word),
  case-insensitivity, Unicode word boundaries, regex-metacharacter escaping.
- `tests/qa/hero-palette-check.test.ts` — the weighted-RGB color-distance
  formula, verified against an independent reimplementation of the same
  documented math, not just the pass/fail boolean.

Everything else (providers, compositor's font/SVG rendering, storage
backends, API routes, UI) either calls AWS, touches the filesystem/S3, or
needs a browser — validated by running the CLI/web app directly (see
Quickstart) rather than mocked in a unit test suite, per the project's
"no mock objects" convention.

## Assumptions & limitations

- In-memory job state is lost on server restart (prod: DynamoDB / durable queue).
- localStorage is per-browser, unsynced across devices (prod: server session).
- Finalized-campaign JSON in S3 is single-writer, last-write-wins — two
  concurrent runs writing to the same run prefix would clobber. Prod
  upgrade: conditional writes (`If-None-Match` on PUT, or a DynamoDB
  record with optimistic concurrency).
- Asset reuse trusts the input's composition. A photograph that doesn't
  follow the wide-16:9 contract (product at ~20% x, full height, ≤~28%
  wide) may produce imperfect 9:16 or 1:1 crops. The pipeline doesn't
  reject or re-frame reused inputs — the user asked for them to be used.
- `manualMinutesPerVariant` is an assumption, not measured data.
- Copy quality in languages I don't speak can't be fully QA'd → human-in-the-loop is the real answer.
- Concurrency is in-process (prod: persistent worker + SQS).
- Region→locale map is coarse; real i18n uses CLDR/BCP-47 with market variants.
- A campaign's brand-guidelines edit (`PATCH /api/campaigns/[id]/guidelines`)
  only updates the in-memory job — same in-memory-state limitation as
  Regenerate. It's not lost in the sense that matters though: it's staged,
  working-state, and reaches S3 the moment the campaign is Saved, same as
  the brief.

## Bonus features implemented

Brand compliance (logo presence + brand-color coverage) · prohibited-word
check on generated copy · insights dashboard · localization (English +
Spanish demoed; En/Es/Ja/Fr supported) · saved-campaigns list (S3-backed,
cold-load on server restart).
