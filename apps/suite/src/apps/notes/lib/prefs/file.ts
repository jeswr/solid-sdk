// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore, Quad_Subject } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { NoteColour } from "../model/prefs";
import type { NoteLook } from "./changes";

/**
 * How a person sees their notes, in one document of their own beside the suite's other settings
 * (`settings/suite/`, which is the owner's alone):
 *
 * - each note with a pin, colour or place has a `schema:ListItem` with the note as `schema:item`,
 *   its colour as `schema:color`, its place as an order key in `schema:position`, and when that
 *   was last changed in `dct:modified`;
 * - the pinned ones are elements of the `schema:ItemList` `#pinned`.
 *
 * Anything else in the document is someone else's and stays as it is.
 */
export const LOOKS_PATH = "settings/suite/notes.ttl";
const ITEM = `${NS.SCHEMA}ListItem`;
/** An order key `lib/order` can work with; any other position counts as no place. */
const ORDER_KEY = /^[0-9A-Za-z]*[1-9A-Za-z]$/;

export const looksPrefixes = (url: string) => ({
  schema: NS.SCHEMA,
  dct: NS.DCT,
  xsd: NS.XSD,
  pim: NS.PIM,
  n: `${url}#`,
});

class Typed extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, `${NS.RDF}type`, LiteralAs.string, NamedNodeFrom.string);
  }
}
class LookItem extends Typed {
  get item(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}item`, LiteralAs.string);
  }
  set item(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}item`, value, NamedNodeFrom.string);
  }
  get colour(): NoteColour {
    const { data } = NoteColour.safeParse(
      OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}color`, LiteralAs.string),
    );
    return data ?? "default";
  }
  set colour(value: NoteColour) {
    // A colour Notes doesn't know shows as none, and is only replaced by another one.
    if (value === this.colour) return;
    OptionalAs.object(
      this,
      `${NS.SCHEMA}color`,
      value === "default" ? undefined : value,
      LiteralFrom.string,
    );
  }
  get position(): string | undefined {
    const key = OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}position`, LiteralAs.string);
    return key !== undefined && ORDER_KEY.test(key) ? key : undefined;
  }
  set position(value: string | undefined) {
    if (value === this.position) return;
    OptionalAs.object(this, `${NS.SCHEMA}position`, value, LiteralFrom.string);
  }
  get modified(): number {
    const time = OptionalFrom.subjectPredicate(this, `${NS.DCT}modified`, LiteralAs.string);
    return Date.parse(time ?? "") || 0;
  }
  set modified(value: number | undefined) {
    OptionalAs.object(
      this,
      `${NS.DCT}modified`,
      value === undefined ? undefined : new Date(value),
      LiteralFrom.dateTime,
    );
  }
  /** Take out what Notes wrote, and the rest too unless someone else added to it. */
  remove(): void {
    this.colour = "default";
    this.position = undefined;
    this.modified = undefined;
    if (this.dataset.match(this as Quad_Subject).size > 2) return;
    this.item = undefined;
    this.types.delete(ITEM);
  }
}
class PinnedList extends Typed {
  get elements(): Set<TermWrapper> {
    return SetFrom.subjectPredicate(
      this,
      `${NS.SCHEMA}itemListElement`,
      TermAs.instance(TermWrapper),
      TermFrom.instance,
    );
  }
}
class LooksDocument {
  readonly pinned: PinnedList;
  constructor(
    private readonly dataset: DatasetCore,
    private readonly url: string,
  ) {
    this.pinned = new PinnedList(`${url}#pinned`, dataset, DataFactory);
  }
  /** Every entry by the note it is about. Someone else may have added a second one for a note. */
  items(): Map<string, LookItem[]> {
    const found = new Map<string, LookItem[]>();
    for (const { subject } of this.dataset.match(null, DataFactory.namedNode(`${NS.SCHEMA}item`))) {
      const entry = new LookItem(subject, this.dataset, DataFactory);
      if (!entry.types.has(ITEM)) continue;
      const url = entry.item as string;
      const others = found.get(url);
      if (others) others.push(entry);
      else found.set(url, [entry]);
    }
    return found;
  }
  mark(): void {
    new Typed(this.url, this.dataset, DataFactory).types.add(`${NS.PIM}ConfigurationFile`);
    this.pinned.types.add(`${NS.SCHEMA}ItemList`);
  }
}

export function readLooks(dataset: DatasetCore, url: string): Map<string, NoteLook> {
  const document = new LooksDocument(dataset, url);
  const pinned = new Set([...document.pinned.elements].map(({ value }) => value));
  const looks = new Map<string, NoteLook>();
  for (const [note, entries] of document.items())
    for (const entry of entries) {
      const { colour, position, modified } = entry;
      if (modified < (looks.get(note)?.modified ?? 0)) continue;
      looks.set(note, { pinned: pinned.has(entry.value), colour, position, modified });
    }
  return looks;
}

/** A copy of the document with these notes' entries brought up to date. */
export function withLooks(
  dataset: DatasetCore,
  url: string,
  updates: ReadonlyMap<string, NoteLook>,
): Store {
  const next = new Store([...dataset]);
  const document = new LooksDocument(next, url);
  document.mark();
  const items = document.items();
  let number = items.size;
  const add = (note: string): LookItem => {
    let entry: LookItem;
    do entry = new LookItem(`${url}#n${++number}`, next, DataFactory);
    while (next.match(DataFactory.namedNode(entry.value)).size);
    entry.types.add(ITEM);
    entry.item = note;
    return entry;
  };
  for (const [note, look] of updates) {
    const shown = look.pinned || look.colour !== "default" || look.position !== undefined;
    for (const entry of items.get(note) ?? (shown ? [add(note)] : [])) {
      if (look.pinned) document.pinned.elements.add(entry);
      else document.pinned.elements.delete(entry);
      if (!shown) {
        entry.remove();
        continue;
      }
      entry.colour = look.colour;
      entry.position = look.position;
      entry.modified = look.modified;
    }
  }
  return next;
}
