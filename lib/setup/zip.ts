/**
 * Reads single files out of a zip without loading it: Office files are zips, and a deck's words are a few hundred KB of
 * its 60 MB. Works on a File in the browser and a Blob in Node.
 */
import { decodeText } from "./text";

/** Limits on what comes out, whatever the zip says about itself, so a small file cannot fill the memory. */
export const ENTRY_BYTES = 20_000_000;
export const TOTAL_BYTES = 50_000_000;
const DIRECTORY_BYTES = 10_000_000;
const MAX_ENTRIES = 20_000;

export class ZipError extends Error {
  constructor(public reason: "broken" | "locked") {
    super(reason);
  }
}

export type Zip = {
  names: string[];
  /** The words of one file. Null when the zip has no such file. */
  text: (name: string) => Promise<string | null>;
  /** True once a file was longer than the limits, so some of it was not read. */
  cut: () => boolean;
};

const view = async (b: Blob) => new DataView(await b.arrayBuffer());

export async function openZip(file: Blob, limits: { entry?: number; total?: number } = {}): Promise<Zip> {
  const perEntry = limits.entry ?? ENTRY_BYTES;
  let left = limits.total ?? TOTAL_BYTES;
  let cut = false;

  // The end record is the last 22 bytes, plus a comment of up to 64 KB.
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = await view(file.slice(tailAt));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ZipError("broken");
  const size = tail.getUint32(end + 12, true);
  const offset = tail.getUint32(end + 16, true);
  if (size > DIRECTORY_BYTES || offset + size > file.size) throw new ZipError("broken");

  const dir = await view(file.slice(offset, offset + size));
  const entries = new Map<string, { flags: number; method: number; packed: number; at: number }>();
  for (let i = 0; i + 46 <= dir.byteLength && entries.size < MAX_ENTRIES; ) {
    if (dir.getUint32(i, true) !== 0x02014b50) break;
    const [nameLength, extra, comment] = [dir.getUint16(i + 28, true), dir.getUint16(i + 30, true), dir.getUint16(i + 32, true)];
    if (i + 46 + nameLength > dir.byteLength) break;
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, nameLength)).replace(/\\/g, "/").replace(/^\/+/, "");
    if (!entries.has(name)) entries.set(name, { flags: dir.getUint16(i + 8, true), method: dir.getUint16(i + 10, true), packed: dir.getUint32(i + 20, true), at: dir.getUint32(i + 42, true) });
    i += 46 + nameLength + extra + comment;
  }
  if (!entries.size) throw new ZipError("broken");

  async function bytes(name: string): Promise<Uint8Array | null> {
    const e = entries.get(name);
    if (!e) return null;
    if (e.flags & 1) throw new ZipError("locked");
    if (e.method !== 0 && e.method !== 8) throw new ZipError("broken");
    const head = await view(file.slice(e.at, e.at + 30));
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new ZipError("broken");
    const start = e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const packed = file.slice(start, start + e.packed).stream();
    const stream = e.method === 8 ? packed.pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : packed;
    const reader = stream.getReader();
    const max = Math.min(perEntry, left);
    const parts: Uint8Array[] = [];
    let got = 0;
    try {
      while (got < max) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
      }
    } catch {
      throw new ZipError("broken");
    }
    if (got >= max) {
      cut = true;
      await reader.cancel().catch(() => {});
    }
    const out = new Uint8Array(Math.min(got, max));
    let at = 0;
    for (const p of parts) {
      out.set(p.subarray(0, out.length - at), at);
      at += Math.min(p.length, out.length - at);
    }
    left -= out.length;
    return out;
  }

  return {
    names: [...entries.keys()],
    text: async (name) => {
      const b = await bytes(name);
      return b && decodeText(b);
    },
    cut: () => cut,
  };
}
