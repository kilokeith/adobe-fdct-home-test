/**
 * buildZip is hand-rolled binary format code (see src/app/lib/zip.ts header
 * for why) — higher bug risk than typical business logic, so it gets a
 * round-trip test. We don't reimplement a ZIP reader here; we shell out to
 * the system `unzip` (present on macOS/Linux CI images) so correctness is
 * checked against a real, independent implementation rather than against
 * itself.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildZip } from "../../src/app/lib/zip";

function hasUnzip(): boolean {
  try {
    execFileSync("unzip", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("buildZip", () => {
  it("starts with the local-file-header signature and is non-empty", () => {
    const zip = buildZip([{ name: "a.txt", data: Buffer.from("hello") }]);
    expect(zip.length).toBeGreaterThan(0);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  });

  it.runIf(hasUnzip())(
    "round-trips through the system unzip tool byte-for-byte, including nested paths",
    () => {
      const entries = [
        { name: "manifest.json", data: Buffer.from(JSON.stringify({ ok: true }), "utf8") },
        { name: "aquaburst/1:1/en.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]) },
        // A payload deliberately incompressible-ish and one highly
        // compressible, so both the "stored" and "deflate" code paths run.
        { name: "random.bin", data: Buffer.from(Array.from({ length: 500 }, (_, i) => (i * 37) % 256)) },
        { name: "zeros.bin", data: Buffer.alloc(2000, 0) },
      ];
      const zip = buildZip(entries);

      const dir = mkdtempSync(join(tmpdir(), "zip-test-"));
      const zipPath = join(dir, "out.zip");
      writeFileSync(zipPath, zip);

      try {
        execFileSync("unzip", ["-o", "-q", zipPath, "-d", dir]);
        for (const entry of entries) {
          const extracted = readFileSync(join(dir, entry.name));
          expect(extracted.equals(entry.data)).toBe(true);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
