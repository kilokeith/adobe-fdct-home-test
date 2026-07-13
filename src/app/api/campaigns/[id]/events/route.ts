/**
 * SSE endpoint — streams per-asset progress to the browser as the pipeline runs.
 * The core pipeline emits progress via an onProgress callback; here that callback
 * pushes SSE events. The CLI passes a console logger to the SAME callback. One
 * pipeline, two consumers — this route is the only "web" part of progress.
 *
 * WHY SSE not WebSockets: one-way server→client push over plain HTTP; proxies/CDNs
 * handle it with no upgrade handshake. WebSockets would be the wrong tool here.
 *
 * PHASE 5 STUB: the real handler is commented out below. It depends on
 * `core/storage/s3-store` (Phase 3) and `app/lib/job-store` (Phase 5), which
 * don't exist yet. Rather than delete the design, this file ships a 501 so the
 * route is discoverable and `pnpm build` succeeds. Uncomment the block below
 * once the two missing modules land and the imports resolve.
 */

export const dynamic = "force-dynamic"; // never cache an event stream

export function GET() {
  return new Response("Not implemented — Phase 5", { status: 501 });
}

// ── Phase 5 implementation (uncomment when dependencies exist) ──────────────
//
// import { runCampaign } from "@/core/pipeline/run-campaign";
// import { makeProviders } from "@/core/providers/factory";
// import { S3Store } from "@/core/storage/s3-store";
// import { getBrief } from "@/app/lib/job-store"; // ephemeral in-memory brief for this run
// import { loadEnv } from "@/core/config/env";
//
// export async function GET(_req: Request, { params }: { params: { id: string } }) {
//   const brief = getBrief(params.id);
//   if (!brief) return new Response("Unknown campaign", { status: 404 });
//
//   const env = loadEnv();
//   const encoder = new TextEncoder();
//   const stream = new ReadableStream({
//     async start(controller) {
//       const send = (event: string, data: unknown) =>
//         controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
//
//       // heartbeat so intermediaries don't close an idle connection
//       const beat = setInterval(() => controller.enqueue(encoder.encode(": keep-alive\n\n")), 15000);
//
//       try {
//         const { image, copy } = makeProviders(env);
//         const result = await runCampaign(
//           brief,
//           {
//             image,
//             copy,
//             store: new S3Store(env.S3_BUCKET!, env.S3_PREFIX),
//             tier: "final",
//             manualMinutesPerVariant: env.MANUAL_MINUTES_PER_VARIANT,
//             concurrency: env.GEN_CONCURRENCY,
//           },
//           {
//             onProgress: (e) => send("asset", e), // ← same callback shape the CLI logs
//           },
//         );
//         send("done", result.stats);
//       } catch (err) {
//         send("error", { message: (err as Error).message });
//       } finally {
//         clearInterval(beat);
//         controller.close();
//       }
//     },
//   });
//
//   return new Response(stream, {
//     headers: {
//       "Content-Type": "text/event-stream",
//       "Cache-Control": "no-cache, no-transform",
//       Connection: "keep-alive",
//     },
//   });
// }
