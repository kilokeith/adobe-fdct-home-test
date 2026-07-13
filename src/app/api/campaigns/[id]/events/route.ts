/**
 * GET /api/campaigns/[id]/events — SSE stream for per-asset run progress.
 *
 * WHY SSE over WebSockets: this is a one-way server→client push. SSE runs
 * over plain HTTP/1.1 (no upgrade handshake), works through reverse proxies
 * and CDNs that can't handle WebSocket upgrades, and auto-reconnects in the
 * browser via `EventSource`. WebSockets would add handshake complexity for
 * zero benefit here.
 *
 * IDEMPOTENCY: status "pending" → starts the run (transitions to "running").
 * Status "running" → 409 (the EventSource shouldn't reconnect mid-run; if it
 * does, localStorage on the client has the partial state). Status "done" →
 * replays a synthetic "done" event immediately so a page refresh sees results
 * instantly. Status "error" → replays the error event.
 *
 * onProgress SEAM: `runCampaign` accepts a `hooks.onProgress` callback with
 * the shape `(e: ProgressEvent) => void`. This route is the ONLY caller that
 * bridges that callback into the SSE wire protocol. The CLI passes a
 * console-logger to the same callback. One pipeline, two consumers — the
 * callback is the seam; this route is just the web side of it.
 *
 * EVENT FORMAT (wire):
 *   event: asset
 *   data: { product, ratio?, locale?, assetType, status, url?, error? }
 *
 *   event: done
 *   data: { ...CampaignStats }
 *
 *   event: error
 *   data: { message: string }
 *
 *   : keep-alive            ← comment line every 15 s, no data field
 */
import { slug } from "../../../../../../core/storage/fs-store";
import { runCampaign } from "../../../../../../core/pipeline/run-campaign";
import type { ProgressEvent } from "../../../../../../core/pipeline/run-campaign";
import { getJob, updateJob } from "../../../../lib/job-store";

export const dynamic = "force-dynamic"; // never cache an event stream

/** Maps the core pipeline's ProgressStatus to the client-facing AssetEvent
 *  status vocabulary. The two sets differ because the core is domain-facing
 *  ("reused", "warned") while the client is UX-facing ("done", "error"). */
function mapStatus(s: ProgressEvent["status"]): "queued" | "running" | "done" | "error" {
  if (s === "started") return "running";
  if (s === "completed" || s === "reused" || s === "warned") return "done";
  return "error";
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const job = getJob(id);
  if (!job) {
    return new Response("Unknown campaign", { status: 404 });
  }

  // Replay finished run immediately so a page-refresh sees results.
  // Emit all completed tile asset events first so the tile grid populates,
  // then send the full { stats, heroes, copies } done payload matching the
  // shape the live stream sends (fixing the previous stats-only shape).
  if (job.status === "done" && job.result) {
    const enc = new TextEncoder();
    const chunks: string[] = [];

    for (const outcome of job.result.outcomes) {
      if (outcome.status !== "completed") continue;
      const qaPass =
        !outcome.qaFlags ||
        ((outcome.qaFlags.heroPalette?.onBrand !== false) &&
          !outcome.qaFlags.prohibitedWords?.found);
      chunks.push(
        `event: asset\ndata: ${JSON.stringify({
          product: outcome.product,
          ratio: outcome.ratio,
          locale: outcome.locale,
          assetType: "tile",
          status: "done",
          url: `/api/campaigns/${id}/images/${slug(outcome.product)}/${outcome.ratio}/${outcome.locale}.png`,
          qaPass,
        })}\n\n`,
      );
    }

    chunks.push(
      `event: done\ndata: ${JSON.stringify({
        stats: job.result.stats,
        heroes: job.result.heroes.map((h) => ({
          product: h.product,
          qaFlag: h.qaFlag,
        })),
        copies: job.result.copies.map((c) => ({
          product: c.product,
          locale: c.locale,
          headline: c.headline,
          cta: c.cta,
          qaFlag: c.qaFlag,
        })),
      })}\n\n`,
    );

    const body = enc.encode(chunks.join(""));
    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  if (job.status === "error") {
    const enc = new TextEncoder();
    const body = enc.encode(`event: error\ndata: ${JSON.stringify({ message: job.error ?? "Unknown error" })}\n\n`);
    return new Response(body, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
    });
  }

  if (job.status === "running") {
    // POC limitation: can't attach to an in-flight stream on reconnect.
    return new Response("Run already in progress — refresh after it completes", { status: 409 });
  }

  // status === "pending" → start the run now.
  updateJob(id, { status: "running" });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };

      // Comment-line heartbeat: keeps proxies / load balancers from closing
      // an idle connection during long Bedrock calls.
      const beat = setInterval(
        () => controller.enqueue(encoder.encode(": keep-alive\n\n")),
        15_000,
      );

      try {
        const result = await runCampaign(
          job.brief,
          job.ctx,
          {
            onProgress: (e) => {
              // Build the client-facing AssetEvent from the core ProgressEvent.
              const clientEvent: Record<string, unknown> = {
                product: e.product,
                assetType: e.assetType,
                status: mapStatus(e.status),
              };
              if (e.locale) clientEvent.locale = e.locale;
              if (e.ratio) clientEvent.ratio = e.ratio;
              if (e.error) clientEvent.error = e.error;

              // Attach URL + compliance signal for completed/warned tiles.
              // qaPass comes from the core pipeline's ProgressEvent — it
              // reflects the hero palette check on the model's uncontrolled
              // output. We don't re-check our own compositor output here.
              if (
                e.assetType === "tile" &&
                (e.status === "completed" || e.status === "warned")
              ) {
                clientEvent.url = `/api/campaigns/${id}/images/${slug(e.product)}/${e.ratio}/${e.locale}.png`;
                if (e.qaPass !== undefined) clientEvent.qaPass = e.qaPass;
              }

              send("asset", clientEvent);
            },
          },
        );

        // Cache bundles in the job store for Regenerate calls.
        updateJob(id, {
          status: "done",
          result,
          heroBundles: result.heroBundles,
          copyBundles: result.copyBundles,
        });

        // Enrich the done payload with per-hero palette results and per-copy
        // prohibited-word results so the dashboard can render a compliance
        // breakdown without a separate fetch. stats.pipelineMinutes is
        // exported so the client can recompute time-saved live with the
        // manual-baseline slider.
        send("done", {
          stats: result.stats,
          heroes: result.heroes.map((h) => ({
            product: h.product,
            qaFlag: h.qaFlag,
          })),
          copies: result.copies.map((c) => ({
            product: c.product,
            locale: c.locale,
            headline: c.headline,
            cta: c.cta,
            qaFlag: c.qaFlag,
          })),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateJob(id, { status: "error", error: message });
        send("error", { message });
      } finally {
        clearInterval(beat);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
