/**
 * S3 access probe.
 *
 * Round-trips a tiny object through the configured bucket + prefix:
 *   PUT  →  GET (verify byte-equality)  →  DELETE
 *
 * WHY the full triangle: HeadBucket alone only proves visibility. The web
 * app's Phase 3 storage layer needs write, read, and delete permissions on
 * the campaigns prefix — this probe hits all three so a missing IAM policy
 * fails HERE (with a specific action name in the error) rather than mid-run.
 *
 * The probe cleans up after itself; a failed PUT can leave the object
 * orphaned, so if this probe fails, check the bucket manually before rerun.
 *
 * Run:  pnpm probe:s3
 * Env:  AWS_REGION + S3_BUCKET (S3_PREFIX optional)
 */
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from "@aws-sdk/client-s3";
import { loadProbeEnv, envRequire, timed, section, pass, fail, ms } from "./_probe-utils";

/** Distinctive key so a probe artifact left over from a crashed run is
 *  obvious and easy to grep. Timestamp keeps concurrent probes from
 *  stepping on each other. */
function probeKey(prefix: string): string {
  const base = prefix.endsWith("/") ? prefix : prefix ? `${prefix}/` : "";
  return `${base}_probe/access-check-${Date.now()}.txt`;
}

async function main() {
  const env = loadProbeEnv();
  const region = env.S3_REGION ?? envRequire(env, "AWS_REGION");
  const bucket = envRequire(env, "S3_BUCKET");
  const prefix = env.S3_PREFIX ?? "";

  section(`S3 round-trip  (region: ${region}, bucket: ${bucket}, prefix: ${prefix || "(none)"})`);

  const client = new S3Client({ region });
  const key = probeKey(prefix);
  const payload = `probe ${new Date().toISOString()}`;

  // Fail-fast on bucket visibility before we spend a PUT.
  try {
    const { ms: elapsed } = await timed(() => client.send(new HeadBucketCommand({ Bucket: bucket })));
    pass("HeadBucket", ms(elapsed));
  } catch (err) {
    fail("HeadBucket", err);
    process.exit(1);
  }

  try {
    const { ms: elapsed } = await timed(() =>
      client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: payload,
          ContentType: "text/plain",
        }),
      ),
    );
    pass(`PutObject ${key}`, ms(elapsed));
  } catch (err) {
    fail("PutObject", err);
    process.exit(1);
  }

  try {
    const { result, ms: elapsed } = await timed(() =>
      client.send(new GetObjectCommand({ Bucket: bucket, Key: key })),
    );
    // Body is a readable stream; concatenate to buffer for equality check.
    // Small payload so this is fine; production reads use the stream directly.
    const roundTrip = await result.Body?.transformToString();
    if (roundTrip !== payload) {
      fail("GetObject byte-equality", `expected "${payload}", got "${roundTrip}"`);
      process.exit(1);
    }
    pass(`GetObject ${key}`, `${ms(elapsed)}, ${payload.length} bytes round-trip`);
  } catch (err) {
    fail("GetObject", err);
    process.exit(1);
  }

  try {
    const { ms: elapsed } = await timed(() =>
      client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })),
    );
    pass(`DeleteObject ${key}`, ms(elapsed));
  } catch (err) {
    // If delete fails but put+get succeeded, the object is orphaned. Not
    // fatal for a probe — surface loudly so the human can clean up.
    fail("DeleteObject (probe artifact left behind)", err);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\n✖ probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
