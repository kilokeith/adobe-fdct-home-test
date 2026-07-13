/**
 * S3-backed AssetStore for the Next.js web app (and any CLI run with
 * STORAGE_DRIVER=s3). Same `AssetStore` interface, same output structure
 * mirrored into the bucket's keys.
 *
 * TWO KEY PREFIXES:
 *   - `runPrefix`     — root for THIS run's outputs. Callers construct
 *                       this per-campaign (e.g. `campaigns/run-abc/`) so
 *                       concurrent runs don't overwrite each other.
 *   - `assetsPrefix`  — root for reusable input assets (e.g. `uploads/`).
 *                       Independent of any single run.
 *
 * Both prefixes are treated as strings that already end in `/`. The
 * store DOES NOT normalize trailing slashes — the caller (usually the
 * `makeStore` factory) is expected to provide clean prefixes. Documented
 * in the factory.
 *
 * WHY the SDK client is INJECTED (not constructed inside): keeps this
 * class testable and lets the factory own credential resolution. Also
 * makes the file's imports unambiguous — you can see up top that this
 * module talks to S3 and nothing else.
 *
 * WHY absent objects return `null` (not throw): the `AssetStore`
 * contract treats absence as a first-class outcome ("no input to reuse"
 * → generate a new hero). Throwing NoSuchKey / NotFound at the pipeline
 * would force try/catch everywhere. Absence isn't an error.
 *
 * POC LIMITATIONS (documented; not solved here):
 *   - Finalized-campaign JSON is single-writer, last-write-wins. Two
 *     concurrent runs writing the same manifest.json would clobber. A
 *     production version would use conditional writes (`If-None-Match`
 *     on PUT, or a DynamoDB record with optimistic concurrency).
 *   - In-memory job state (Phase 5 SSE run tracking) is host-local and
 *     dies with the server. Production: DynamoDB + a durable queue.
 */
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import type { AssetStore } from "./asset-store";
import type { TileJob } from "../schema/campaign.schema";
import { slug } from "./fs-store";

/** True for 404-family errors from any of the S3 commands we use. Different
 *  commands return different error names (NoSuchKey / NotFound / etc.), so
 *  we match on both name and HTTP status code from `$metadata`. */
function isNotFound(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === "NoSuchKey" ||
    e.name === "NotFound" ||
    e.$metadata?.httpStatusCode === 404
  );
}

export class S3Store implements AssetStore {
  constructor(
    private readonly bucket: string,
    /** Key prefix for THIS run's outputs. Must end with `/`. */
    private readonly runPrefix: string,
    /** Key prefix for reusable INPUT assets. Must end with `/`. */
    private readonly assetsPrefix: string,
    private readonly client: S3Client,
  ) {}

  // ── Primitives on the RUN scope ─────────────────────────────────────

  async get(key: string): Promise<Buffer | null> {
    const fullKey = this.runKey(key);
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: fullKey }),
      );
      if (!res.Body) return null;
      const arr = await res.Body.transformToByteArray();
      return Buffer.from(arr);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async put(
    key: string,
    bytes: Buffer,
    opts: { contentType?: string } = {},
  ): Promise<{ location: string }> {
    const fullKey = this.runKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: fullKey,
        Body: bytes,
        ContentType: opts.contentType,
      }),
    );
    return { location: `s3://${this.bucket}/${fullKey}` };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: this.runKey(key) }),
      );
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }

  async list(prefix: string): Promise<string[]> {
    const fullPrefix = this.runKey(prefix);
    const out: string[] = [];
    let token: string | undefined;
    // Paginate — S3 caps at 1000 per response. Small runs won't hit
    // this, but Phase 5 dashboard listing might.
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: fullPrefix,
          ContinuationToken: token,
        }),
      );
      for (const obj of res.Contents ?? []) {
        if (!obj.Key) continue;
        // Return keys relative to the run scope root, matching FsStore.
        out.push(
          obj.Key.startsWith(this.runPrefix)
            ? obj.Key.slice(this.runPrefix.length)
            : obj.Key,
        );
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  // ── Convenience wrappers ────────────────────────────────────────────

  async writeAsset(job: TileJob, bytes: Buffer) {
    const key = `${slug(job.product)}/${job.ratio}/${job.locale}.png`;
    return this.put(key, bytes, { contentType: "image/png" });
  }

  async writeRunFile(name: string, contents: string) {
    return this.put(name, Buffer.from(contents, "utf8"), {
      contentType: name.endsWith(".json") ? "application/json" : "text/plain",
    });
  }

  async writeIntermediate(subpath: string, bytes: Buffer) {
    return this.put(subpath, bytes, { contentType: "image/png" });
  }

  // ── INPUT scope ─────────────────────────────────────────────────────

  async readInput(inputKey: string): Promise<Buffer | null> {
    const fullKey = this.inputKey(inputKey);
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: fullKey }),
      );
      if (!res.Body) return null;
      const arr = await res.Body.transformToByteArray();
      return Buffer.from(arr);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  // ── Key helpers ─────────────────────────────────────────────────────

  private runKey(subpath: string): string {
    return this.runPrefix + subpath.replace(/^\/+/, "");
  }

  private inputKey(subpath: string): string {
    return this.assetsPrefix + subpath.replace(/^\/+/, "");
  }
}
