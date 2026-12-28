/** What a request needs to know about its PDFs: how many pages they have, for the cost ceiling. */
import { constants, inflateSync } from "node:zlib";
import type { LlmDocument } from "./types";

/** Reserved for a PDF whose pages cannot be counted. Also the most Claude reads in one request below a 1M context. */
export const MAX_PDF_PAGES = 100;

const PAGE = /\/Type\s*\/Page(?![A-Za-z])/g;
const count = (s: string) => s.match(PAGE)?.length ?? 0;

/**
 * Pages in a PDF, or null when they cannot be counted. Newer files keep the page objects in compressed "object streams",
 * so those are opened too. Nothing else in the file is read.
 */
export function countPages(data: Uint8Array): number | null {
  const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const text = raw.toString("latin1");
  let pages = count(text);
  let opened = 0;
  for (const m of text.matchAll(/\/Type\s*\/ObjStm\b/g)) {
    if (++opened > 2000) break;
    const at = text.indexOf("stream", m.index);
    const end = text.indexOf("endstream", at);
    if (at < 0 || end < 0) break;
    const start = at + 6 + (text[at + 6] === "\r" ? 2 : 1);
    try {
      pages += count(inflateSync(raw.subarray(start, end), { maxOutputLength: 5_000_000, finishFlush: constants.Z_SYNC_FLUSH }).toString("latin1"));
    } catch {
      // Not compressed the usual way. The other streams may still hold the pages.
    }
  }
  return pages || null;
}

export const pdfPages = (documents: LlmDocument[] | undefined) => (documents ?? []).reduce((n, d) => n + (countPages(d.data) ?? MAX_PDF_PAGES), 0);
