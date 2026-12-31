// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { addIriTriple, addLiteralTriple } from "@jeswr/rdf-serialize/wrapper";
import { DataFactory, Store } from "n3";
import {
  DC,
  Fields,
  MEETING,
  meetingKind,
  type SolidOsFile,
  TYPE,
  XSD,
} from "@/lib/solid-os/graph";

const PAD = "http://www.w3.org/ns/pim/pad#";
export const NOTEPAD = `${PAD}Notepad`;
export const padKind = {
  type: NOTEPAD,
  path: "notes/notepads/",
  file: "index.ttl",
  fragment: "#this",
  via: { kind: meetingKind, predicate: `${MEETING}sharedNotes` },
};
const NEXT = `${PAD}next`;
const CONTENT = "http://rdfs.org/sioc/ns#content";

export interface Pad {
  file: SolidOsFile;
  title: string;
  lines: { id: string; author: string | undefined; text: string; indent: number }[];
}

/** padPane.ts:38–56. Each line is a subject in the same document. The
 * head, including the older #thisPad, terminates the circular list. */
export function readPad(file: SolidOsFile): Pad {
  const head = new Fields(file.id, file.dataset, DataFactory);
  const seen = new Set<string>();
  const lines: Pad["lines"] = [];
  for (let id = head.iri(NEXT); id !== file.id; ) {
    if (!id.startsWith(`${file.url}#`) || seen.has(id)) throw new Error("Broken notepad links.");
    seen.add(id);
    const line = new Fields(id, file.dataset, DataFactory);
    const text = line.text(CONTENT);
    if (text === undefined) throw new Error("A line is missing its text.");
    lines.push({
      id,
      text,
      author: line.one(`${DC}author`)?.value,
      indent: Number(line.text(`${PAD}indent`) ?? 0),
    });
    id = line.iri(NEXT);
  }
  return { file, title: head.text(`${DC}title`) ?? "Notepad", lines };
}

function singleLine(text: string) {
  if (/[\r\n]/.test(text)) throw new Error("Use a separate line for each entry.");
  return text;
}

function append(dataset: Store, head: string, previous: Fields, text: string, author: string) {
  const id = `${head}_${crypto.randomUUID()}`;
  previous.values(NEXT).clear();
  addIriTriple(previous, NEXT, id);
  const line = new Fields(id, dataset, DataFactory);
  addIriTriple(line, NEXT, head);
  addIriTriple(line, `${DC}author`, author);
  addLiteralTriple(line, CONTENT, singleLine(text));
  return line;
}

/** Keep line identities, indentation, authors, participation and other
 * annotations. A blank line is still a line, even after an edit. */
export function changePad(pad: Pad, edit: { title?: string; lines?: string[] }, author: string) {
  const dataset = new Store([...pad.file.dataset]);
  const head = new Fields(pad.file.id, dataset, DataFactory);
  if (edit.title !== undefined && edit.title !== pad.title) head.setText(`${DC}title`, edit.title);
  if (edit.lines) {
    if (edit.lines.length < pad.lines.length) throw new Error("Keep every line of this notepad.");
    let previous = head;
    for (const [index, text] of edit.lines.entries()) {
      const old = pad.lines[index];
      if (old) {
        previous = new Fields(old.id, dataset, DataFactory);
        if (text !== old.text) previous.setText(CONTENT, singleLine(text));
      } else previous = append(dataset, pad.file.id, previous, text, author);
    }
  }
  return dataset;
}

export function buildPad(id: string, title: string, lines: string[], author: string) {
  const dataset = new Store();
  const head = new Fields(id, dataset, DataFactory);
  addIriTriple(head, TYPE, NOTEPAD);
  addIriTriple(head, `${DC}author`, author);
  addLiteralTriple(head, `${DC}created`, new Date().toISOString(), `${XSD}dateTime`);
  addLiteralTriple(head, `${DC}title`, title.trim() || "Notepad");
  let previous = head;
  for (const text of lines.length ? lines : [""])
    previous = append(dataset, id, previous, text, author);
  return dataset;
}
