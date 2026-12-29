// AUTHORED-BY Claude Opus 5.6
/** What the item readers share: the documents that were read, and the names of the people. */
import type { PodFact, PodItem } from "@jeswr/pod-ask";
import { textChips } from "@jeswr/suite-sdk/chips/core";
import { canonicalize, NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { encodeRef } from "@/lib/refs";

/** One file of the pod: RDF as a dataset, anything else that could be read as text. */
export interface PodDocument {
  url: string;
  dataset?: DatasetCore;
  body?: string;
  modified?: string;
}
export interface PodOwner {
  storageUrl: string;
  webId: string;
  name: string;
  /** The document that the WebID names, wherever it is. */
  profile?: DatasetCore;
}

/** A folder, or one file, that the owner's Type Index names as the place for one class of thing. */
export interface Registered {
  forClass: string;
  container: string;
  /** The folder is the one thing that is registered, and not a place for many. */
  itself?: boolean;
}
/** One spelling for an address: `café/`, `caf%c3%a9/` and `caf%C3%A9/` are the same folder. */
const spelled = (url: string) =>
  (URL.parse(url)?.href ?? url).replace(/%[0-9a-f]{2}/giu, (byte) => byte.toUpperCase());

/** Long enough for a real document, short enough that one file cannot fill the memory. */
export const MAX_TEXT = 60_000;

export function documentOf(iri: string): string {
  const hash = iri.indexOf("#");
  return hash < 0 ? iri : iri.slice(0, hash);
}
export function isoOf(value: Date | undefined): string | undefined {
  return value && !Number.isNaN(value.getTime()) ? value.toISOString() : undefined;
}
/** An xsd:date reads as midnight UTC, and is that calendar day in every zone. */
export const dayOf = (value: Date | undefined) => isoOf(value)?.slice(0, 10);

/** One fact, or none when there is nothing to say. */
export function fact(
  label: string,
  value: string | number | undefined,
  kind?: PodFact["kind"],
): PodFact[] {
  const text = String(value ?? "").trim();
  return text ? [{ label, value: text.slice(0, 500), ...(kind ? { kind } : {}) }] : [];
}
/** Explicit mentions read as their label, never as the address behind them. */
export function plain(text: string): string {
  let result = text;
  for (const { ref, from, to } of textChips(text).reverse())
    result = `${result.slice(0, from)}${ref.label}${result.slice(to)}`;
  return result;
}
type Loose<T> = { [Key in keyof T]: T[Key] | undefined };
/** An item without its empty fields: no blank text, no empty list. */
export function item(fields: Loose<PodItem> & Pick<PodItem, "url" | "kind" | "app">): PodItem {
  const kept = Object.entries(fields).filter(
    ([, value]) =>
      value !== undefined &&
      !(Array.isArray(value) && value.length === 0) &&
      !(typeof value === "string" && !value.trim()),
  );
  const result = Object.fromEntries(kept) as unknown as PodItem;
  return {
    ...result,
    title: (fields.title ?? "").trim().slice(0, 300) || "Untitled",
    ...(result.text ? { text: plain(result.text).trim().slice(0, MAX_TEXT) } : {}),
  };
}

class Typed extends TermWrapper {
  get types() {
    return SetFrom.subjectPredicate(
      this,
      `${NS.RDF}type`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
/** Every subject that has a class, with its classes in the suite's current spelling. */
export function typedSubjects(dataset: DatasetCore): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const { subject } of dataset.match(null, DataFactory.namedNode(`${NS.RDF}type`)))
    if (subject.termType === "NamedNode" && !found.has(subject.value))
      found.set(
        subject.value,
        new Set([...new Typed(subject, dataset, DataFactory).types].map(canonicalize)),
      );
  return found;
}

/** Folders where people besides the owner write. */
const SHARED = ["chat", "drive"];
const ROOMS = [`${NS.POD_CHAT}ChatRoom`, `${NS.MEETING}LongChat`];
const isRoom = ({ url, dataset }: PodDocument) =>
  !!dataset &&
  url.endsWith("/index.ttl") &&
  [...typedSubjects(dataset).values()].some((types) => ROOMS.some((type) => types.has(type)));
const folderOf = (url: string) => new URL("./", url).href;

export class PodSource {
  readonly #documents: ReadonlyMap<string, PodDocument>;
  readonly #registered: readonly Registered[];
  /** The folders of chat rooms, wherever they are: their members write in them. */
  readonly #rooms: readonly string[];
  readonly #names = new Map<string, string>();
  readonly #cache = new Map<string, unknown>();

  constructor(
    readonly documents: readonly PodDocument[],
    readonly owner: PodOwner,
    readonly now: Date,
    readonly timeZone: string,
    registered: readonly Registered[] = [],
  ) {
    const root = spelled(owner.storageUrl);
    this.#registered = registered
      .map((place) => ({ ...place, container: spelled(place.container) }))
      .filter(
        ({ container }) =>
          container.startsWith(root) &&
          container !== root &&
          !SHARED.includes(container.slice(root.length).split("/", 1).join()),
      );
    this.#rooms = [
      ...documents.filter(isRoom).map(({ url }) => spelled(folderOf(url))),
      ...this.#registered.flatMap(({ forClass, container, itself }) =>
        itself && ROOMS.includes(forClass) ? [container] : [],
      ),
    ];
    this.#documents = new Map(documents.map((document) => [document.url, document]));
    this.name(owner.webId, owner.name);
  }

  /**
   * Whether an app keeps this document: it is in the app's own folder, or in one that the owner
   * registered for a class of the app. A thing found anywhere else is a file, not the app's own.
   * Chat rooms and the files that Drive shares have writers besides the owner, so nothing there is
   * any app's but their own, whatever is registered.
   */
  isKept(url: string, folders: readonly string[], classes: readonly string[] = []): boolean {
    const folder = this.path(url).split("/", 1).join();
    const address = spelled(url);
    if (SHARED.includes(folder) || this.isInRoom(url)) return false;
    if (folders.includes(folder)) return true;
    return this.#registered.some(
      ({ forClass, container }) =>
        classes.includes(forClass) &&
        (container.endsWith("/") ? address.startsWith(container) : address === container),
    );
  }
  /** Whether a chat room is here, where others than the owner write. */
  isInRoom(url: string): boolean {
    const address = spelled(url);
    return this.#rooms.some((room) => address.startsWith(room));
  }
  /**
   * The files that describe the chat rooms of the owner: `chat/<room>/`, `chat/rooms/<room>/`, or
   * the ones that are registered. Any deeper one is a file that a member of a room wrote.
   */
  rooms(): readonly PodDocument[] {
    return this.documents.filter((document) => {
      if (!isRoom(document)) return false;
      if (/^chat\/(?:rooms\/)?[^/]+\/index\.ttl$/u.test(this.path(document.url))) return true;
      const folder = spelled(folderOf(document.url));
      return this.#registered.some(
        ({ forClass, container, itself }) =>
          ROOMS.includes(forClass) &&
          (folder === container ||
            (!itself &&
              folderOf(folder.slice(0, -1)) === container &&
              !this.#rooms.includes(container))),
      );
    });
  }
  /** The documents that an app keeps. */
  kept(folders: readonly string[], classes?: readonly string[]): readonly PodDocument[] {
    return this.documents.filter(({ url }) => this.isKept(url, folders, classes));
  }
  /** The document that describes something, when it was read. */
  dataset(iri: string): DatasetCore | undefined {
    return this.#documents.get(documentOf(iri))?.dataset;
  }
  /** Work that many items ask for again, such as the title of the calendar they are in. */
  once<T>(kind: string, key: string, work: () => T): T {
    const id = `${kind} ${key}`;
    if (!this.#cache.has(id)) this.#cache.set(id, work());
    return this.#cache.get(id) as T;
  }
  name(address: string, name: string | undefined): void {
    if (name?.trim() && !this.#names.has(address)) this.#names.set(address, name.trim());
  }
  /** The name for a WebID or an email address, if the pod has one. */
  person(address: string | undefined): string | undefined {
    return address === undefined ? undefined : this.#names.get(address);
  }
  path(url: string): string {
    const { storageUrl } = this.owner;
    return url.startsWith(storageUrl) ? url.slice(storageUrl.length) : "";
  }
}

/** Drive shows any file of the pod. */
export const driveHref = (url: string) => `/drive/p/${encodeRef(documentOf(url))}`;
