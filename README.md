# Creative Automation Pipeline

Turns a campaign brief into on-brand social ad variants (image + localized copy)
across 1:1 / 9:16 / 16:9, for ≥2 products, using GenAI on AWS Bedrock.
One shared core, two entry points: a headless CLI and a Next.js web app.

## Quickstart

### Prerequisites

- Node <version>, an AWS account with Bedrock **model access** granted for
  `stability.sd3-5-large-v1:0` (us-west-2) and Claude Haiku 4.5.
- `cp .env.example .env` and fill: AWS*REGION, AWS_PROFILE, S3_BUCKET,
  COGNITO*\* (web only).

### CLI (this is the assignment's core, standalone)

```
npm run cli -- generate --brief ./examples/brief.json --assets ./examples/assets --out ./out
```

Outputs `out/<product>/<ratio>/<locale>.png` + `manifest.json` + `stats.json`.

### Web app

```
npm run dev   # sign in via Cognito, build/upload a brief, generate, fine-tune, view dashboard
```

## Example input / output

<paste example brief.json + a screenshot of the output tree and one post>

## Architecture & key design decisions

- **One core, two adapters.** `/core` has zero framework imports; `/cli` and
  `/app` both consume it. This is why the same engine backs both.
- **Stability SD3.5 Large (not Nova Canvas).** Nova Canvas/Titan are Bedrock
  _legacy_ (EOL 2026-09-30); AWS names Stability as the successor. SD3.5 Large
  also gives native `aspect_ratio` for our 3 formats. Provider is swappable in one file.
- **Claude Haiku 4.5 for copy**, generated as strings per locale.
- **Text via Sharp, not the image model.** Pixel-perfect, on-brand, localizable;
  avoids garbled model-rendered text.
- **Atomic per-asset jobs** enable isolated Regenerate + parallelism (p-limit).
- **localStorage for working state; S3 for uploads + finalized campaigns.**
- **Rule-based region→locale suggestions** (deterministic, defensible).

## Success metrics (dashboard)

variants produced · time saved vs. manual baseline · cost per variant ·
brand-compliance pass rate · generation latency p50/p95. All from real run data;
`manualMinutesPerVariant` is a stated, adjustable assumption.

## Assumptions & limitations

- In-memory job state is lost on server restart (prod: DynamoDB / durable queue).
- localStorage is per-browser, unsynced across devices (prod: server session).
- Finalized-campaign JSON in S3 is single-writer, last-write-wins (prod: conditional writes).
- `manualMinutesPerVariant` is an assumption, not measured data.
- Copy quality in languages I don't speak can't be fully QA'd → human-in-the-loop is the real answer.
- Concurrency is in-process (prod: persistent worker + SQS).
- Region→locale map is coarse; real i18n uses CLDR/BCP-47 with market variants.

## Bonus features implemented

Brand compliance (logo presence + brand-color coverage) · insights dashboard ·
localization (English + Spanish demoed; En/Es/Ja/Fr supported).

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.
