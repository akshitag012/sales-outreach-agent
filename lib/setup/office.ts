/**
 * The words in a Word, PowerPoint or Excel file, without a library. Keeps some structure for the model: a line per
 * paragraph, a heading per slide and sheet, and table rows with cells joined by " | ".
 */
import { openZip, type Zip } from "./zip";

export type OfficeKind = "word" | "slides" | "sheet";

/* ---------- XML ---------- */

type Visitor = {
  open: (name: string, attrs: string, empty: boolean) => void;
  close: (name: string) => void;
  text: (s: string) => void;
};

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.includes("&")
    ? s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (_, hex?: string, dec?: string, name?: string) =>
        name ? NAMED[name.toLowerCase()]! : String.fromCodePoint(Math.min(hex ? parseInt(hex, 16) : Number(dec), 0x10ffff)),
      )
    : s;

/** The position of the ">" that ends a tag. One inside a quoted attribute does not count. */
function tagEnd(xml: string, from: number): number {
  let quote = "";
  for (let i = from; i < xml.length; i++) {
    const c = xml[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return xml.length;
}

/** Walks the tags and text in order. Names come without their prefix: files differ in which one they use. */
export function walkXml(xml: string, v: Visitor) {
  const past = (mark: string, from: number) => {
    const at = xml.indexOf(mark, from);
    return at < 0 ? xml.length : at + mark.length;
  };
  for (let i = 0; i < xml.length; ) {
    const lt = xml.indexOf("<", i);
    if (lt !== i) v.text(unescape(xml.slice(i, lt < 0 ? undefined : lt)));
    if (lt < 0) return;
    if (xml.startsWith("<!--", lt)) i = past("-->", lt);
    else if (xml.startsWith("<![CDATA[", lt)) {
      i = past("]]>", lt);
      v.text(xml.slice(lt + 9, i - 3));
    } else if (xml[lt + 1] === "?" || xml[lt + 1] === "!") i = past(">", lt);
    else {
      const end = tagEnd(xml, lt);
      const closing = xml[lt + 1] === "/";
      const empty = xml[end - 1] === "/";
      const tag = xml.slice(lt + (closing ? 2 : 1), empty ? end - 1 : end);
      const space = tag.search(/\s/);
      const full = space < 0 ? tag : tag.slice(0, space);
      const name = full.slice(full.indexOf(":") + 1);
      if (closing) v.close(name);
      else v.open(name, space < 0 ? "" : tag.slice(space), empty);
      i = end + 1;
    }
  }
}

const attr = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|[\\s:])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? unescape(m[1] ?? m[2] ?? "") : null;
};

/* ---------- Word and PowerPoint ---------- */

/** Text that is there twice (the version for old programs), was moved away, or is a page number. */
const skipped = (name: string, attrs: string) => name === "Fallback" || name === "moveFrom" || (name === "fld" && /slidenum|datetime/.test(attr(attrs, "type") ?? ""));

/** One line per paragraph, one per table row. */
export function paragraphs(xml: string): string[] {
  const out: string[] = [];
  /** Where finished lines go: the page, or the table cell being read. */
  const into: string[][] = [out];
  const rows: string[][] = [];
  const open: string[] = [];
  let skip = 0;
  let inText = false;
  let tabStops = false;
  const add = (s: string) => {
    if (open.length) open[open.length - 1] += s;
  };
  walkXml(xml, {
    open(name, attrs, empty) {
      if (skip || skipped(name, attrs)) {
        if (!empty) skip++;
      } else if (name === "br" || name === "cr") add("\n");
      else if (name === "tab" && !tabStops) add(" ");
      else if (name === "noBreakHyphen") add("-");
      else if (empty) return;
      else if (name === "p") open.push("");
      else if (name === "t") inText = true;
      else if (name === "tabs") tabStops = true;
      else if (name === "tr") rows.push([]);
      else if (name === "tc") into.push([]);
    },
    close(name) {
      if (skip) skip--;
      else if (name === "t") inText = false;
      else if (name === "tabs") tabStops = false;
      else if (name === "p") {
        const lines = (open.pop() ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim());
        into[into.length - 1]!.push(...lines.filter(Boolean));
      } else if (name === "tc" && into.length > 1) rows[rows.length - 1]?.push(into.pop()!.join(" "));
      else if (name === "tr") {
        const cells = rows.pop() ?? [];
        if (cells.some(Boolean)) into[into.length - 1]!.push(cells.join(" | "));
      }
    },
    text(s) {
      if (inText && !skip) add(s);
    },
  });
  return out;
}

const byNumber = (a: string, b: string) => Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0);

/** What a part of the file points to: id to { path, kind }. */
async function links(zip: Zip, part: string): Promise<Map<string, { path: string; type: string }>> {
  const dir = part.slice(0, part.lastIndexOf("/") + 1);
  const xml = await zip.text(`${dir}_rels/${part.slice(dir.length)}.rels`);
  const out = new Map<string, { path: string; type: string }>();
  if (xml) {
    walkXml(xml, {
      open(name, attrs) {
        const [id, target] = [attr(attrs, "Id"), attr(attrs, "Target")];
        if (name !== "Relationship" || !id || !target || attr(attrs, "TargetMode") === "External") return;
        out.set(id, { path: new URL(target, `http://x/${dir}`).pathname.slice(1), type: attr(attrs, "Type")?.split("/").pop() ?? "" });
      },
      close() {},
      text() {},
    });
  }
  return out;
}

/** The parts a list in the main file names, in its order: slides of a deck, sheets of a workbook. */
async function listed(zip: Zip, part: string, tag: string) {
  const [xml, to] = [(await zip.text(part)) ?? "", await links(zip, part)];
  const out: { path: string; attrs: string }[] = [];
  walkXml(xml, {
    open(name, attrs) {
      // "r:id" or, in some files, another prefix. "id" without one is the item's own number.
      const ref = name === tag ? /\s[\w.-]+:id\s*=\s*["']([^"']+)["']/.exec(attrs)?.[1] : undefined;
      const path = ref && to.get(ref)?.path;
      if (path) out.push({ path, attrs });
    },
    close() {},
    text() {},
  });
  return { xml, items: out, links: to };
}

async function wordText(zip: Zip): Promise<string> {
  const main = zip.names.find((n) => /^word\/document\d*\.xml$/.test(n))!;
  const lines = async (re: RegExp) => {
    const out: string[] = [];
    for (const n of zip.names.filter((x) => re.test(x)).sort(byNumber)) out.push(...paragraphs((await zip.text(n)) ?? ""));
    return out;
  };
  const body = paragraphs((await zip.text(main)) ?? "");
  // The first page, odd and even pages often carry the same header.
  const seen = new Set<string>();
  const once = (all: string[]) => all.filter((l) => !seen.has(l) && seen.add(l));
  const headers = once(await lines(/^word\/header\d*\.xml$/));
  const footers = once(await lines(/^word\/footer\d*\.xml$/));
  return [...headers, ...body, ...footers].join("\n");
}

async function slidesText(zip: Zip): Promise<string> {
  const { items } = await listed(zip, "ppt/presentation.xml", "sldId");
  const slides = items.length ? items.map((s) => s.path) : zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber);
  const out: string[] = [];
  for (const [i, path] of slides.entries()) {
    const lines = paragraphs((await zip.text(path)) ?? "");
    const parts = [...(await links(zip, path)).values()];
    for (const p of parts.filter((x) => x.type === "diagramData")) lines.push(...paragraphs((await zip.text(p.path)) ?? ""));
    const notes = parts.find((p) => p.type === "notesSlide");
    const said = notes ? paragraphs((await zip.text(notes.path)) ?? "") : [];
    if (!lines.length && !said.length) continue;
    out.push(`${out.length ? "\n" : ""}Slide ${i + 1}`, ...lines, ...(said.length ? [`Speaker notes: ${said.join(" ")}`] : []));
  }
  return out.join("\n");
}

/* ---------- Excel ---------- */

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inText = false;
  let phonetic = false;
  walkXml(xml, {
    open(name, _attrs, empty) {
      if (name === "si") {
        if (empty) out.push("");
        else cur = "";
      } else if (name === "rPh") phonetic = !empty;
      else if (name === "t") inText = !empty && !phonetic;
    },
    close(name) {
      if (name === "si") out.push(cur.replace(/\s+/g, " ").trim());
      else if (name === "rPh") phonetic = false;
      else if (name === "t") inText = false;
    },
    text(s) {
      if (inText) cur += s;
    },
  });
  return out;
}

/** Which cell styles show a date. Excel stores one as a number of days, and only the style says so. */
function dateStyles(xml: string): Set<number> {
  const custom = new Map<number, string>();
  const out = new Set<number>();
  let n = 0;
  let inCells = false;
  walkXml(xml, {
    open(name, attrs) {
      if (name === "numFmt") custom.set(Number(attr(attrs, "numFmtId")), attr(attrs, "formatCode") ?? "");
      else if (name === "cellXfs") inCells = true;
      else if (name === "xf" && inCells) {
        const id = Number(attr(attrs, "numFmtId") ?? 0);
        const code = custom.get(id)?.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
        if (code === undefined ? (id >= 14 && id <= 17) || id === 22 : /[yd]/i.test(code)) out.add(n);
        n++;
      }
    },
    close(name) {
      if (name === "cellXfs") inCells = false;
    },
    text() {},
  });
  return out;
}

const column = (ref: string | null) => {
  let n = 0;
  for (const c of ref?.match(/^[A-Z]{1,3}/)?.[0] ?? "") n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
};
const MAX_COLUMNS = 60;

async function sheetText(zip: Zip): Promise<string> {
  const { xml, items, links: to } = await listed(zip, "xl/workbook.xml", "sheet");
  const part = (type: string, usual: string) => [...to.values()].find((l) => l.type === type)?.path ?? usual;
  const strings = sharedStrings((await zip.text(part("sharedStrings", "xl/sharedStrings.xml"))) ?? "");
  const dates = dateStyles((await zip.text(part("styles", "xl/styles.xml"))) ?? "");
  const dayZero = /date1904\s*=\s*["'](?:1|true)["']/.test(xml) ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const value = (raw: string, type: string, style: number) => {
    if (type === "s") return strings[Number(raw)] ?? "";
    if (type === "b") return raw === "1" ? "yes" : "no";
    if (type === "e") return "";
    const n = Number(raw);
    if ((type && type !== "n") || !raw || !Number.isFinite(n)) return raw.replace(/\s+/g, " ").trim();
    if (dates.has(style) && n >= 1 && n < 2_958_466) return new Date(dayZero + Math.floor(n) * 86_400_000).toISOString().slice(0, 10);
    // 0.1 + 0.2 is stored as 0.30000000000000004.
    return String(Number(n.toPrecision(12)));
  };

  const out: string[] = [];
  // A hidden sheet is something the user may not know is in the file.
  for (const sheet of items.filter((s) => !/hidden/i.test(attr(s.attrs, "state") ?? ""))) {
    const rows: string[] = [];
    let row: string[] = [];
    let cell = { at: 0, type: "", style: 0, raw: "" };
    let inValue = false;
    walkXml((await zip.text(sheet.path)) ?? "", {
      open(name, attrs, empty) {
        if (name === "row") row = [];
        else if (name === "c") {
          const at = column(attr(attrs, "r"));
          cell = { at: at < 0 ? row.length : at, type: attr(attrs, "t") ?? "", style: Number(attr(attrs, "s") ?? 0), raw: "" };
        } else if (name === "v" || name === "t") inValue = !empty;
      },
      close(name) {
        if (name === "v" || name === "t") inValue = false;
        else if (name === "c" && cell.at < MAX_COLUMNS) {
          const text = value(cell.raw, cell.type, cell.style);
          if (!text) return;
          while (row.length < cell.at) row.push("");
          row[cell.at] = text;
        } else if (name === "row" && row.length) rows.push(row.join(" | "));
      },
      text(s) {
        if (inValue) cell.raw += s;
      },
    });
    if (rows.length) out.push(`${out.length ? "\n" : ""}Sheet: ${attr(sheet.attrs, "name") ?? ""}`, ...rows);
  }
  return out.join("\n");
}

/** Null when the zip is something other than a Word, PowerPoint or Excel file. Throws ZipError when it cannot be opened. */
export async function officeText(file: Blob): Promise<{ kind: OfficeKind; text: string; /** Longer than the limits, so the rest was not read. */ cut: boolean } | null> {
  const zip = await openZip(file);
  const has = (re: RegExp) => zip.names.some((n) => re.test(n));
  const kind: OfficeKind | null = has(/^word\/document\d*\.xml$/) ? "word" : has(/^ppt\/presentation\.xml$/) ? "slides" : has(/^xl\/workbook\.xml$/) ? "sheet" : null;
  if (!kind) return null;
  const text = await { word: wordText, slides: slidesText, sheet: sheetText }[kind](zip);
  return { kind, text, cut: zip.cut() };
}
