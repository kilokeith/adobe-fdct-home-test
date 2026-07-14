/**
 * Minimal ZIP writer — builds an uncompressed-or-deflated .zip Buffer from
 * an in-memory list of (name, bytes) entries.
 *
 * WHY hand-rolled instead of a dependency (archiver/jszip/adm-zip): the
 * campaign's whole asset set (a few dozen PNGs + two small JSON files) is
 * comfortably RAM-sized for this POC's scale, so all we need is "produce
 * valid ZIP bytes from buffers already in memory" — the ZIP local-file /
 * central-directory format is small and stable enough that implementing
 * exactly that (not streaming, not password-protection, not zip64) is less
 * surface area than taking on a new dependency for it.
 *
 * FORMAT: standard ZIP — local file header + data per entry, followed by
 * the central directory, followed by the end-of-central-directory record.
 * Deflate (method 8) via Node's built-in `zlib.deflateRawSync`, falling
 * back to "stored" (method 0, no compression) per-entry when deflating
 * happens to not shrink the data (true for some already-compressed PNGs) —
 * standard ZIP tooling reads either method transparently.
 */
import { deflateRawSync } from "node:zlib";

export interface ZipEntry {
  /** Path inside the archive, forward-slash separated (e.g. "aquaburst/1:1/en.png"). */
  name: string;
  data: Buffer;
}

/** Standard ZIP CRC-32 (polynomial 0xEDB88320), computed once as a lookup
 *  table. Every ZIP entry's local + central header carries this checksum
 *  so extraction tools can verify integrity. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP's DOS date/time fields — a documented format quirk of the spec
 *  (seconds have 2-second resolution, years are 1980-based), not something
 *  worth a dependency for. Precision doesn't matter for a downloaded
 *  archive's internal timestamps. */
function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((date.getFullYear() - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0xf) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/** Build a complete ZIP archive from in-memory entries. Returns the whole
 *  archive as one Buffer — appropriate at this scale (see file header). */
export function buildZip(entries: ZipEntry[]): Buffer {
  const { dosTime, dosDate } = dosDateTime(new Date());
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);
    const deflated = deflateRawSync(entry.data);
    // Stored (method 0) when deflate doesn't help — PNGs are already
    // compressed, so this is common and avoids paying deflate's overhead
    // bytes for zero benefit.
    const useStored = deflated.length >= entry.data.length;
    const method = useStored ? 0 : 8;
    const payload = useStored ? entry.data : deflated;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract
    localHeader.writeUInt16LE(0, 6); // general purpose flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18); // compressed size
    localHeader.writeUInt32LE(entry.data.length, 22); // uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central directory signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed to extract
    centralHeader.writeUInt16LE(0, 8); // general purpose flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attributes
    centralHeader.writeUInt32LE(0, 38); // external file attributes
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirOffset = offset;
  const centralDir = Buffer.concat(centralParts);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central directory signature
  eocd.writeUInt16LE(0, 4); // this disk number
  eocd.writeUInt16LE(0, 6); // disk with central directory start
  eocd.writeUInt16LE(entries.length, 8); // entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}
