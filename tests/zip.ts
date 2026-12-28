/** Writes small real zip files for tests: Office files are zips. */
import { deflateRawSync } from "node:zlib";

export type ZipFile = { name: string; data: string | Buffer; /** Not compressed. */ store?: boolean; /** Marked as encrypted. */ locked?: boolean };

export function writeZip(files: ZipFile[]): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data);
    const packed = f.store ? raw : deflateRawSync(raw);
    const name = Buffer.from(f.name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(f.locked ? 1 : 0, 2);
    common.writeUInt16LE(f.store ? 0 : 8, 4);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(raw.length, 18);
    common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), common, name, packed]);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([20, 0]), common, Buffer.alloc(10), uint32(at), name]));
    parts.push(local);
    at += local.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, dir, Buffer.from("PK\x05\x06", "latin1"), end]);
}

function uint32(n: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}

const rels = (all: [id: string, type: string, target: string][]) =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("")}</Relationships>`;

/** A Word file with this body, and headers and footers if given. */
export const docx = (body: string, more: { header?: string; footer?: string } = {}) =>
  writeZip([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "word/document.xml", data: `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>` },
    ...(more.header ? [1, 2].map((n) => ({ name: `word/header${n}.xml`, data: `<w:hdr>${more.header}</w:hdr>` })) : []),
    ...(more.footer ? [{ name: "word/footer1.xml", data: `<w:ftr>${more.footer}</w:ftr>` }] : []),
  ]);
export const p = (...runs: string[]) => `<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr>${runs.map((r) => `<w:r><w:t xml:space="preserve">${r}</w:t></w:r>`).join("")}</w:p>`;

/** A deck. `files` are the slide numbers in the zip, in the order they are shown. */
export const pptx = (slides: { file: number; lines: string[]; notes?: string; extra?: string }[], media: ZipFile[] = []) => {
  const text = (l: string) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`;
  return writeZip([
    ...media,
    { name: "ppt/presentation.xml", data: `<p:presentation xmlns:r="r"><p:sldIdLst>${slides.map((s, i) => `<p:sldId id="${256 + i}" r:id="rId${s.file}"/>`).join("")}</p:sldIdLst></p:presentation>` },
    { name: "ppt/_rels/presentation.xml.rels", data: rels(slides.map((s) => [`rId${s.file}`, "slide", `slides/slide${s.file}.xml`])) },
    ...slides.flatMap((s) => [
      { name: `ppt/slides/slide${s.file}.xml`, data: `<p:sld><p:cSld>${s.lines.map(text).join("")}${s.extra ?? ""}</p:cSld></p:sld>` },
      ...(s.notes
        ? [
            { name: `ppt/slides/_rels/slide${s.file}.xml.rels`, data: rels([["rId1", "notesSlide", `../notesSlides/notesSlide${s.file}.xml`]]) },
            { name: `ppt/notesSlides/notesSlide${s.file}.xml`, data: `<p:notes>${text(s.notes)}<a:p><a:fld id="{1}" type="slidenum"><a:t>${s.file}</a:t></a:fld></a:p></p:notes>` },
          ]
        : []),
    ]),
  ]);
};

/** A workbook. `s` in a cell is an index in `strings`. */
export const xlsx = (sheets: { name: string; rows: string; hidden?: boolean }[], strings: string[], styles = "") =>
  writeZip([
    { name: "xl/workbook.xml", data: `<workbook xmlns:r="r"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" ${s.hidden ? 'state="hidden" ' : ""}r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: rels([...sheets.map((_, i) => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`] as [string, string, string]), ["rId90", "sharedStrings", "sharedStrings.xml"], ["rId91", "styles", "styles.xml"]]) },
    { name: "xl/sharedStrings.xml", data: `<sst>${strings.map((s) => `<si>${s}</si>`).join("")}</sst>` },
    { name: "xl/styles.xml", data: styles || "<styleSheet/>" },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: `<worksheet><sheetData>${s.rows}</sheetData></worksheet>` })),
  ]);
