/** Text from files: decoding it, and keeping it within the limit. Runs in the browser and on the server. */
import { MAX_TEXT_CHARS } from "./limits";

const LEFT_OUT = "[The middle of this file was left out here because it is too long.]";
/** Whether a file was too long, so only its start and end were kept. */
export const wasCut = (text: string) => text.includes(LEFT_OUT);

/** Postgres refuses NUL and half a character. The other control characters are noise. */
const clean = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufeff]/g, "").replace(/[\ud800-\udfff]/gu, "").replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Keeps the start and the end of a long text. The start says what a file is; the end has the price, the terms and the newest rows. */
export function capText(raw: string, o: { max?: number; /** The file goes on after what was read of it. */ more?: boolean } = {}): string {
  const max = o.max ?? MAX_TEXT_CHARS;
  const text = clean(raw);
  const mark = `\n${LEFT_OUT}\n`;
  if (text.length <= max) return o.more && !wasCut(text) ? `${text.slice(0, max - mark.length)}${mark}` : text;
  const tail = Math.floor(max / 4);
  const start = text.slice(0, max - tail - mark.length);
  const end = text.slice(-tail);
  const lineEnd = start.lastIndexOf("\n");
  const lineStart = end.indexOf("\n");
  return clean(`${lineEnd > start.length - 2000 ? start.slice(0, lineEnd) : start}${mark}${lineStart >= 0 && lineStart < 2000 ? end.slice(lineStart + 1) : end}`);
}

/** A CSV's rows as "a | b | c", like the rows of a sheet. Fields in quotes may hold the separator and line ends. */
export function csvRows(csv: string): string {
  const first = csv.slice(0, csv.search(/[\r\n]|$/));
  const separator = ["\t", ";", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const rows: string[] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell.replace(/\s+/g, " ").trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    while (row.length && !row[row.length - 1]) row.pop();
    if (row.length) rows.push(row.join(" | "));
    row = [];
  };
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (csv[i + 1] === '"') cell += csv[i++];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) quoted = true;
    else if (c === separator) endCell();
    else if (c === "\n") endRow();
    else cell += c;
  }
  endRow();
  return rows.join("\n");
}

/** UTF-8 or UTF-16 by the byte order mark. Without one: UTF-8, or the Windows characters Excel writes in a CSV. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
