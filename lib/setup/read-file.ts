/** Decides what a file is and takes its words out, in the browser. A PDF is read later, on the server. */
import type { DocumentKind } from "@/lib/types";
import { MAX_FILE_BYTES, notPdf, tooBig } from "./limits";
import { officeText } from "./office";
import { capText, csvRows, decodeText } from "./text";
import { ZipError } from "./zip";

/** A message for the user: which file, what is wrong, and what to do instead. */
export class FileProblem extends Error {}

export type ReadFile = { kind: "pdf" } | { kind: Exclude<DocumentKind, "pdf">; text: string };

const TEXT: Record<string, "text" | "sheet"> = { txt: "text", md: "text", markdown: "text", text: "text", csv: "sheet", tsv: "sheet" };
const OFFICE = new Set(["docx", "docm", "dotx", "pptx", "pptm", "ppsx", "xlsx", "xlsm"]);

const again = (as: string) => (name: string) => `Save ${name} as ${as} and add it again.`;
const picture = (name: string) => `${name} is a picture. Put it in a PDF and add that, or type what it says in the notes.`;
const mail = (name: string) => `The app cannot open ${name}. Copy the text of the email into the notes instead.`;
const INSTEAD: Record<string, (name: string) => string> = {
  ...Object.fromEntries(["doc", "dot", "rtf", "odt", "pages", "wps"].map((e) => [e, again("a PDF or .docx")])),
  ...Object.fromEntries(["ppt", "pps", "odp", "key"].map((e) => [e, again("a PDF or .pptx")])),
  ...Object.fromEntries(["xls", "xlsb", "ods", "numbers"].map((e) => [e, again("an .xlsx or .csv")])),
  ...Object.fromEntries(["html", "htm", "xps", "epub"].map((e) => [e, again("a PDF")])),
  ...Object.fromEntries(["gdoc", "gsheet", "gslides"].map((e) => [e, (name: string) => `${name} is only a link to Google Drive. Open it there, choose File, Download, PDF and add that file.`])),
  ...Object.fromEntries(["png", "jpg", "jpeg", "heic", "heif", "gif", "webp", "tif", "tiff", "bmp", "svg"].map((e) => [e, picture])),
  ...Object.fromEntries(["eml", "msg"].map((e) => [e, mail])),
  ...Object.fromEntries(["zip", "rar", "7z"].map((e) => [e, (name: string) => `Open ${name} and add the files in it one by one.`])),
};
const unknown = (name: string) => `The app cannot read ${name}. Save it as a PDF, Word, PowerPoint, Excel, CSV or text file and add that.`;

const LOCKED = (name: string) => `${name} has a password. Save a copy without one and add that.`;
const BROKEN = (name: string) => `${name} could not be opened. It may be damaged. Open it on your computer, save a new copy and add that.`;

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
const latin1 = (b: ArrayBuffer) => new TextDecoder("latin1").decode(b);

/** Protected PDFs say so in the trailer, at the end of the file or, in a file made for the web, near its start. */
async function protectedPdf(file: Blob): Promise<boolean> {
  const ends = await Promise.all([file.slice(0, 65_536), file.slice(Math.max(0, file.size - 65_536))].map(async (b) => latin1(await b.arrayBuffer())));
  return ends.some((s) => /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(s));
}

export async function readFile(file: Blob & { name: string }): Promise<ReadFile> {
  const { name } = file;
  const ext = extension(name);
  if (!file.size) throw new FileProblem(`${name} is empty. Check that it finished downloading, then add it again.`);
  const head = await file
    .slice(0, 1024)
    .arrayBuffer()
    .then((b) => new Uint8Array(b))
    .catch(() => {
      throw new FileProblem(`${name} could not be opened. If it is a folder, add the files in it one by one.`);
    });
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);

  if (latin1(head.buffer).includes("%PDF-") && !(ext in TEXT)) {
    if (file.size > MAX_FILE_BYTES) throw new FileProblem(tooBig(name, file.size));
    if (await protectedPdf(file)) throw new FileProblem(`${name} is protected. Open it, print it to a new PDF and add that one.`);
    return { kind: "pdf" };
  }
  if (ext === "pdf") throw new FileProblem(notPdf(name));

  // "PK": a zip, which every newer Office file is.
  if (starts(0x50, 0x4b) && (OFFICE.has(ext) || !(ext in INSTEAD))) {
    let found: Awaited<ReturnType<typeof officeText>>;
    try {
      found = await officeText(file);
    } catch (e) {
      throw new FileProblem((e instanceof ZipError && e.reason === "locked" ? LOCKED : BROKEN)(name));
    }
    if (!found) throw new FileProblem(OFFICE.has(ext) ? BROKEN(name) : unknown(name));
    return { kind: found.kind, text: enough(capText(found.text, { more: found.cut }), name) };
  }
  // The older container: an old Office file, or a newer one that was given a password.
  if (starts(0xd0, 0xcf, 0x11, 0xe0) && OFFICE.has(ext)) throw new FileProblem(LOCKED(name));
  if (OFFICE.has(ext)) throw new FileProblem(BROKEN(name));

  if (ext in TEXT) {
    if (file.size > MAX_FILE_BYTES) throw new FileProblem(tooBig(name, file.size));
    const utf16 = starts(0xff, 0xfe) || starts(0xfe, 0xff);
    if (!utf16 && head.includes(0)) throw new FileProblem(unknown(name));
    const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    return { kind: TEXT[ext]!, text: enough(capText(TEXT[ext] === "sheet" ? csvRows(text) : text), name) };
  }
  throw new FileProblem((INSTEAD[ext] ?? unknown)(name));
}

/** A file of pictures has no words to send. As a PDF, the pictures can be read. */
function enough(text: string, name: string) {
  if (text.length >= 20) return text;
  throw new FileProblem(`${name} has no words the app can read. If it is made of pictures, save it as a PDF and add that.`);
}
