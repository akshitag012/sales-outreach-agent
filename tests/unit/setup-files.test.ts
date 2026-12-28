import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_FILE_BYTES, MAX_TEXT_CHARS, PART_BYTES } from "@/lib/setup/limits";
import { officeText } from "@/lib/setup/office";
import { readFile } from "@/lib/setup/read-file";
import { capText, csvRows, decodeText, wasCut } from "@/lib/setup/text";
import { openZip, ZipError } from "@/lib/setup/zip";
import { docx, p, pptx, writeZip, xlsx } from "../zip";

const added = vi.hoisted(() => [] as { name: string; kind: string; sizeBytes: number; text: string }[]);
vi.mock("@/app/outreach/(in)/start/actions", () => ({
  addTextDocumentAction: async (input: (typeof added)[number]) => {
    added.push(input);
    return { id: "text-1" };
  },
}));

const file = (data: string | Uint8Array, name: string) => new File([data as BlobPart], name);
const problem = async (f: File) => readFile(f).then(() => "read", (e: Error) => e.message);

afterEach(() => {
  added.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Word files", () => {
  it("gives one line per paragraph, rows of a table, and each header once", async () => {
    const body = [
      p("Proposal for ", "Acme Burgers"),
      `<w:p><w:r><w:t>Fees &amp; terms</w:t><w:br/><w:t>Rs&#160;18 lakh</w:t><w:tab/><w:t>&lt;net&gt;</w:t></w:r></w:p>`,
      `<w:tbl><w:tr><w:tc>${p("Client")}</w:tc><w:tc>${p("Since")}</w:tc></w:tr><w:tr><w:tc>${p("Copperleaf")}${p("Bank")}</w:tc><w:tc>${p("2024")}</w:tc></w:tr><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>`,
      // Deleted text, moved text, and the copy of a text box kept for old versions of Word.
      `<w:p><w:del><w:r><w:delText>Old Client</w:delText></w:r></w:del><w:moveFrom><w:r><w:t>Moved</w:t></w:r></w:moveFrom><w:r><w:t>Kept</w:t></w:r></w:p>`,
      `<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>${p("In a box")}</w:txbxContent></mc:Choice><mc:Fallback>${p("In a box")}</mc:Fallback></mc:AlternateContent></w:r></w:p>`,
    ].join("");
    const res = await officeText(new Blob([docx(body, { header: p("Halden Learning"), footer: p("Confidential") }) as BlobPart]));
    expect(res).toMatchObject({ kind: "word", cut: false });
    expect(res!.text.split("\n")).toEqual(["Halden Learning", "Proposal for Acme Burgers", "Fees & terms", "Rs 18 lakh <net>", "Client | Since", "Copperleaf Bank | 2024", "Kept", "In a box", "Confidential"]);
  });
});

describe("PowerPoint files", () => {
  it("follows the order of the slides, not of the file names, and adds speaker notes", async () => {
    const table = `<a:tbl><a:tr><a:tc><a:p><a:r><a:t>Helio Health</a:t></a:r></a:p></a:tc><a:tc><a:p><a:r><a:t>Past client</a:t></a:r></a:p></a:tc></a:tr></a:tbl>`;
    const deck = pptx([
      { file: 7, lines: ["Who we are"], notes: "Say it slowly" },
      { file: 2, lines: ["Our clients", "Acme Burgers"], extra: table },
    ]);
    const res = await officeText(new Blob([deck as BlobPart]));
    expect(res!.kind).toBe("slides");
    expect(res!.text).toBe("Slide 1\nWho we are\nSpeaker notes: Say it slowly\n\nSlide 2\nOur clients\nAcme Burgers\nHelio Health | Past client");
  });

  it("reads only the words of a large deck full of pictures", async () => {
    const pictures = Array.from({ length: 6 }, (_, i) => ({ name: `ppt/media/image${i}.png`, data: randomBytes(10_000_000), store: true }));
    const deck = new Blob([pptx([{ file: 1, lines: ["Acme Burgers is a client"] }], pictures) as BlobPart]);
    expect(deck.size).toBeGreaterThan(60_000_000);
    let read = 0;
    const slice = deck.slice.bind(deck);
    vi.spyOn(deck, "slice").mockImplementation((a, b) => {
      const part = slice(a, b);
      read += part.size;
      return part;
    });
    expect((await officeText(deck))!.text).toContain("Acme Burgers is a client");
    expect(read).toBeLessThan(200_000);
  });
});

describe("Excel files", () => {
  it("gives rows with their columns in place, dates as dates, and leaves hidden sheets out", async () => {
    const styles = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[Red]dd\\-mmm\\-yy"/><numFmt numFmtId="165" formatCode="&quot;days&quot; 0"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`;
    const rows = [
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>End</t></is></c></row>`,
      `<row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2" s="1" t="n"><v>45292</v></c><c r="D2" s="2"><v>45657.5</v></c></row>`,
      `<row r="3"><c r="A3" t="str"><f>A2</f><v>Helio &amp; Sons</v></c><c r="B3" s="3"><v>45292</v></c><c r="C3" t="b"><v>1</v></c><c r="D3" t="e"><v>#REF!</v></c></row>`,
      `<row r="4"><c r="A4"/></row>`,
      `<row r="5"><c r="B5"><v>0.30000000000000004</v></c></row>`,
    ].join("");
    const book = xlsx([{ name: "Clients", rows }, { name: "Salaries", rows: `<row><c t="s"><v>0</v></c></row>`, hidden: true }], ["<t>Client</t>", "<r><t>Fee </t></r><r><t>(lakh)</t></r><rPh><t>x</t></rPh>", "<t>Acme Burgers</t>"], styles);
    const res = await officeText(new Blob([book as BlobPart]));
    expect(res!.kind).toBe("sheet");
    expect(res!.text.split("\n")).toEqual(["Sheet: Clients", "Client | Fee (lakh) |  | End", "Acme Burgers |  | 2024-01-01 | 2024-12-31", "Helio & Sons | 45292 | yes", " | 0.3"]);
  });
});

describe("Files that are not what they seem", () => {
  it("stops at the limit in a zip bomb, whatever sizes the zip claims", async () => {
    const bomb = writeZip([{ name: "word/document.xml", data: Buffer.alloc(30_000_000, "a") }, { name: "word/header1.xml", data: Buffer.alloc(30_000_000, "b") }]);
    expect(bomb.length).toBeLessThan(100_000);
    const zip = await openZip(new Blob([bomb as BlobPart]), { entry: 1_000_000, total: 1_500_000 });
    expect((await zip.text("word/document.xml"))!.length).toBe(1_000_000);
    expect((await zip.text("word/header1.xml"))!.length).toBe(500_000);
    expect((await zip.text("word/header1.xml"))!.length).toBe(0);
    expect(zip.cut()).toBe(true);
  });

  it("says a broken or locked file is broken or locked", async () => {
    const good = docx(p("A proposal for Acme Burgers, with terms"));
    expect(await problem(file(good.subarray(0, good.length - 40), "cut.docx"))).toBe("cut.docx could not be opened. It may be damaged. Open it on your computer, save a new copy and add that.");
    const scrambled = Buffer.from(good);
    scrambled.fill(0xff, good.indexOf("word/document.xml") + 17, good.indexOf("word/document.xml") + 60);
    expect(await problem(file(scrambled, "bad.docx"))).toContain("bad.docx could not be opened");
    expect(await problem(file(writeZip([{ name: "word/document.xml", data: "x", locked: true }]), "secret.docx"))).toBe("secret.docx has a password. Save a copy without one and add that.");
    // A new Office file with a password is stored in the old container.
    expect(await problem(file(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), "plan.xlsx"))).toBe("plan.xlsx has a password. Save a copy without one and add that.");
    await expect(openZip(new Blob(["not a zip at all"]))).rejects.toBeInstanceOf(ZipError);
  });

  it("names the file and says what to do instead", async () => {
    const old = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);
    expect(await problem(file(old, "old-deck.ppt"))).toBe("Save old-deck.ppt as a PDF or .pptx and add it again.");
    expect(await problem(file(old, "terms.doc"))).toBe("Save terms.doc as a PDF or .docx and add it again.");
    expect(await problem(file(old, "list.XLS"))).toBe("Save list.XLS as an .xlsx or .csv and add it again.");
    expect(await problem(file("\x89PNG", "board.png"))).toBe("board.png is a picture. Put it in a PDF and add that, or type what it says in the notes.");
    expect(await problem(file(writeZip([{ name: "a.txt", data: "x" }]), "all.zip"))).toBe("Open all.zip and add the files in it one by one.");
    expect(await problem(file("{}", "data.json"))).toBe("The app cannot read data.json. Save it as a PDF, Word, PowerPoint, Excel, CSV or text file and add that.");
    expect(await problem(file("", "none.txt"))).toBe("none.txt is empty. Check that it finished downloading, then add it again.");
    expect(await problem(file(Buffer.from([1, 0, 2, 0, 3]), "program.txt"))).toContain("The app cannot read program.txt");
    expect(await problem(file(pptx([{ file: 1, lines: [] }]), "photos.pptx"))).toBe("photos.pptx has no words the app can read. If it is made of pictures, save it as a PDF and add that.");
    for (const f of ["old-deck.ppt", "a.key", "b.heic", "c.msg", "d.xyz"]) expect(await problem(file("zzz", f))).not.toMatch(/[\u2013\u2014!]/);
  });

  it("goes by the first bytes as well as the name", async () => {
    expect(await readFile(file("%PDF-1.7\n...", "Proposal"))).toEqual({ kind: "pdf" });
    expect(await problem(file("<html>Sign in</html>", "proposal.pdf"))).toBe("proposal.pdf is not a PDF the app can open. Open it on your computer, save it as a PDF again and add that one.");
    expect(await problem(file("%PDF-1.7\ntrailer <</Root 1 0 R /Encrypt 9 0 R>>", "locked.pdf"))).toBe("locked.pdf is protected. Open it, print it to a new PDF and add that one.");
    // A workbook that was given the wrong ending.
    const book = xlsx([{ name: "Clients", rows: `<row><c t="s"><v>0</v></c></row>` }], ["<t>Acme Burgers, since 2024</t>"]);
    expect(await readFile(file(book, "clients.docx"))).toMatchObject({ kind: "sheet" });
    const big = file("%PDF-1.7", "big.pdf");
    Object.defineProperty(big, "size", { value: MAX_FILE_BYTES + 4_000_000 });
    expect(await problem(big)).toBe("big.pdf is 24 MB. The limit is 20 MB. Save a smaller copy, or only the pages that matter, and add that.");
  });
});

describe("Text", () => {
  it("reads UTF-8, UTF-16 with a byte order mark, and the Windows characters of an old CSV", () => {
    expect(decodeText(Buffer.from("\ufeffCafé", "utf8"))).toBe("Café");
    expect(decodeText(Buffer.from("\ufeffCafé", "utf16le"))).toBe("Café");
    expect(decodeText(Buffer.from("\ufeffCafé", "utf16le").swap16())).toBe("Café");
    expect(decodeText(Buffer.from([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
  });

  it("keeps the start and the end of a long text and says so", () => {
    const long = Array.from({ length: 20_000 }, (_, i) => `Line ${i} of the file`).join("\n");
    const cut = capText(long);
    expect(cut.length).toBeLessThanOrEqual(MAX_TEXT_CHARS);
    expect(cut.startsWith("Line 0 of the file\n")).toBe(true);
    expect(cut.endsWith("\nLine 19999 of the file")).toBe(true);
    expect(wasCut(cut)).toBe(true);
    // Cutting twice, in the browser and on the server, changes nothing.
    expect(capText(cut)).toBe(cut);
    expect(wasCut(capText("short\u0000 text\r\nhere"))).toBe(false);
    expect(capText("short\u0000 text\r\nhere \ud83d")).toBe("short text\nhere");
    expect(wasCut(capText("all that was read", { more: true }))).toBe(true);
  });

  it("turns a CSV into rows, with commas and line ends inside quotes", async () => {
    expect(csvRows('Client,What,End\n"Helio Health, Pune","Ward ""manager""\nworkshops",2025\nAcme Burgers,,\n,,\n')).toBe('Client | What | End\nHelio Health, Pune | Ward "manager" workshops | 2025\nAcme Burgers');
    expect(csvRows("Client;Fee\r\nAcme;1,5")).toBe("Client | Fee\nAcme | 1,5");
    expect(await readFile(file("Client,Work\nAcme Burgers,Training", "clients.csv"))).toEqual({ kind: "sheet", text: "Client | Work\nAcme Burgers | Training" });
  });
});

describe("Adding a file in the browser", () => {
  const load = async () => (await import("@/lib/setup/upload")).uploadFile;

  it("sends only the words of an Office file", async () => {
    const uploadFile = await load();
    const f = file(docx(p("Proposal for Acme Burgers, 4 November 2026")), "Proposal.docx");
    const shares: number[] = [];
    expect(await uploadFile(f, "w1", (s) => shares.push(s))).toEqual({ id: "text-1" });
    expect(added).toEqual([{ workspace: "w1", name: "Proposal.docx", kind: "word", sizeBytes: f.size, text: "Proposal for Acme Burgers, 4 November 2026" }]);
    expect(shares.at(-1)).toBe(1);
    expect(await uploadFile(file("x", "old.ppt"), "w1")).toEqual({ error: "Save old.ppt as a PDF or .pptx and add it again." });
  });

  it("sends a PDF in parts, in order, and sends a part again after a dropped connection", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    const uploadFile = await load();
    const f = file(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(PART_BYTES * 2, 65)]), "Proposal för Aster.pdf");
    const calls: { method: string; offset: string | null; size: number; id: string | null; name: string | null }[] = [];
    let drops = 1;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      const size = (init.body as Blob | undefined)?.size ?? 0;
      calls.push({ method: init.method!, offset: h.get("x-part-offset"), size, id: h.get("x-document-id"), name: h.get("x-file-name") });
      expect(url).toBe("/api/setup/documents");
      if (calls.length === 2 && drops-- > 0) throw new TypeError("Failed to fetch");
      return Response.json({ received: Number(h.get("x-part-offset")) + size });
    });
    const shares: number[] = [];
    const res = await uploadFile(f, "w1", (s) => shares.push(Math.round(s * 100)));
    expect(res).toEqual({ id: calls[0]!.id });
    expect(calls.map((c) => [c.method, Number(c.offset), c.size])).toEqual([["POST", 0, PART_BYTES], ["POST", PART_BYTES, PART_BYTES], ["POST", PART_BYTES, PART_BYTES], ["POST", PART_BYTES * 2, 9]]);
    expect(decodeURIComponent(calls[0]!.name!)).toBe("Proposal för Aster.pdf");
    expect(new Set(calls.map((c) => c.id)).size).toBe(1);
    expect(shares).toEqual([50, 100, 100]);
  });

  it("says when trying again can help, and names a folder for what it is", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    const uploadFile = await load();
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await uploadFile(file("%PDF-1.7 ...", "a.pdf"), "w1")).toMatchObject({ error: expect.stringContaining("connection failed"), again: true });
    const folder = { name: "Proposals", size: 96, slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException("gone", "NotReadableError")) }) } as unknown as File;
    expect(await uploadFile(folder, "w1")).toEqual({ error: "Proposals could not be opened. If it is a folder, add the files in it one by one." });
  });

  it("shows the server's reason and removes what was sent", async () => {
    const uploadFile = await load();
    const methods: string[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      methods.push(init.method!);
      return init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ error: "You can add up to 10 files. Remove one first." }, { status: 422 });
    });
    expect(await uploadFile(file("%PDF-1.7 ...", "a.pdf"), "w1")).toEqual({ error: "You can add up to 10 files. Remove one first." });
    expect(methods).toEqual(["POST", "DELETE"]);
  });
});
