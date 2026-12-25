// AUTHORED-BY Claude Opus 5.6
import { Unzip, UnzipInflate } from "fflate";
import { openArrayBuffer } from "mammoth/lib/zipfile";
import { DocxImportError } from "./docx-inspect";
import { descendants, readXml, WORD, type XmlElement } from "./docx-xml";

const RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
const STRICT_WORD = "http://purl.oclc.org/ooxml/wordprocessingml/main";
/** Inflated text and structure in one file. A 2,000-page report is about 40 MiB. */
const MAX_XML_BYTES = 100 * 1024 * 1024;
/** With its pictures, whose own bytes are mostly compressed already. */
const MAX_BYTES = 300 * 1024 * 1024;
const PICTURE = /\.(?:png|jpe?g|gif|bmp|tiff?|emf|wmf|webp|svg|wdp|jxr)$/i;
const CHUNK = 16 * 1024;

export type DocxArchive = Awaited<ReturnType<typeof openArrayBuffer>>;

export const UNREADABLE =
  "We couldn't read this file. It may be damaged, or not a Word document. Open it in Word, save it as a .docx file and try again.";
const PROTECTED =
  "This file has a password, or was saved in the older .doc format. Open it in Word, save it as a .docx file without a password and try again.";
export const TOO_LARGE =
  "This document is too large to import. Split it into smaller files and try again.";

/** Older Office files and password-protected ones are this kind of container, not a ZIP. */
const COMPOUND_FILE = [0xd0, 0xcf, 0x11, 0xe0];

/** The sizes a ZIP declares can't be trusted, so count what inflates, and stop early. */
function checkSize(data: Uint8Array) {
  let total = 0;
  let xml = 0;
  const unzip = new Unzip((file) => {
    // The document itself may have any name, so only what is named as a picture isn't text.
    const picture = PICTURE.test(file.name);
    file.ondata = (error, chunk) => {
      if (error) throw error;
      total += chunk.length;
      if (!picture) xml += chunk.length;
      if (xml > MAX_XML_BYTES || total > MAX_BYTES) throw new DocxImportError(TOO_LARGE);
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < data.length; offset += CHUNK)
    unzip.push(data.subarray(offset, offset + CHUNK), offset + CHUNK >= data.length);
}

/** Run one step of reading a file, turning a parser's own error into words for the person. */
export async function readable<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    if (cause instanceof DocxImportError) throw cause;
    throw new DocxImportError(UNREADABLE, { cause });
  }
}

export async function openDocx(data: ArrayBuffer): Promise<DocxArchive> {
  const bytes = new Uint8Array(data);
  if (COMPOUND_FILE.every((byte, index) => bytes[index] === byte))
    throw new DocxImportError(PROTECTED);
  return readable(() => {
    checkSize(bytes);
    return openArrayBuffer(data);
  });
}

/** Word's online editors name the parts `document2.xml` and so on, so follow the relationships. */
export async function docxParts(archive: DocxArchive) {
  const related = async (part: string, conventional: Record<string, string>) => {
    const slash = part.lastIndexOf("/");
    const folder = part.slice(0, slash + 1);
    const path = `${folder}_rels/${part.slice(slash + 1)}.rels`;
    const items = archive.exists(path)
      ? descendants(readXml(await archive.read(path, "utf-8")), `${RELATIONSHIPS}:Relationship`)
      : [];
    const target = (item: XmlElement) =>
      String(item.attrs[":Target"])
        .replace(/^(?!\/)/, folder)
        .replace(/^\//, "");
    const all = (kind: string) =>
      items
        .filter(
          (item) =>
            String(item.attrs[":Type"]).endsWith(`/${kind}`) &&
            item.attrs[":TargetMode"] !== "External",
        )
        .map(target)
        .filter((path) => archive.exists(path));
    return {
      all,
      part: (id: string) => items.filter((item) => item.attrs[":Id"] === id).map(target)[0],
      one: (kind: string) => all(kind)[0] ?? (conventional[kind] as string),
    };
  };
  const document = (await related("", { officeDocument: "word/document.xml" })).one(
    "officeDocument",
  );
  const parts = await related(document, {
    styles: "word/styles.xml",
    numbering: "word/numbering.xml",
  });
  return {
    document,
    styles: parts.one("styles"),
    numbering: parts.one("numbering"),
    headers: parts.all("header"),
    footers: parts.all("footer"),
    part: parts.part,
  };
}

/** A Word part, in the namespace of ordinary files when it was saved as "Strict Open XML". */
export async function readWordPart(archive: DocxArchive, path: string): Promise<string> {
  const text = await archive.read(path, "utf-8");
  if (text.length > MAX_XML_BYTES) throw new DocxImportError(TOO_LARGE);
  return text.replaceAll(STRICT_WORD, WORD);
}
