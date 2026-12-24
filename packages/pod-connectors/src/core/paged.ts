// AUTHORED-BY Claude Opus 5.6
/**
 * One long list kept in several documents. Years of messages or viewings in a single document
 * grow past what an app will read, and then neither the person nor the next import sees any of
 * it. An adapter that uses this context still reads and writes one list under one slug: records
 * that no longer fit go to `<slug>-page-2.ttl`, `-page-3.ttl` and so on, and a stored record
 * stays on the page that has it, so its address never changes.
 *
 * Page one keeps the plain slug, so a list from before pages is simply a first page.
 *
 * Which pages there are is read from the folder, once per folder and import. Nothing else is
 * certain: a page can be nearly empty or missing while later ones hold records, and an import can
 * stop between two pages. A page left out here would have its records stored a second time.
 */
import type { DatasetCore, Quad, Quad_Object, Quad_Subject, Term } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import type { FileImportContext } from "./file-import.js";
import { PROV } from "./provenance.js";
import type { NormalisedDoc, WrittenDoc } from "./types.js";

/** Media reads documents of up to 2 MiB; this leaves room for what an estimate can miss. */
export const MAX_PAGE_BYTES = 1.5 * 1024 * 1024;
/** Beyond every row cap: a list this long is refused rather than read without end. */
export const MAX_PAGES = 512;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

export const pageSlug = (slug: string, page: number): string =>
  page === 1 ? slug : slug.replace(/\.ttl$/, `-page-${page}.ttl`);

interface Page {
  readonly number: number;
  readonly url: string;
  bytes: number;
}
interface List {
  /** In order. Page one is always among them when any other is, stored or not. */
  readonly pages: Page[];
  /** Where each stored thing is: its fragment, and the index of the page that has it. */
  readonly places: Map<string, number>;
  /** What is stored, until this run writes. */
  stored?: {
    readonly whole: DatasetCore | undefined;
    readonly doubled?: Doubled;
    /** Without versions, putting one page right could undo a change to it made meanwhile. */
    readonly versioned: boolean;
  };
}
/**
 * Things that are on two pages. The first page keeps them: when an earlier version did not see a
 * later page, it stored the newer copy before it.
 */
interface Doubled {
  /** For each fragment, the indexes of the later pages that have it as well. */
  readonly names: ReadonlyMap<string, readonly number[]>;
  /** By name in the list: what only a later copy says, such as a note that somebody added. */
  readonly extras: ReadonlyMap<string, readonly Quad[]>;
  /** Everything about what gains a detail, or links to a copy that goes. */
  readonly again: ReadonlyMap<string, readonly Quad[]>;
}
/** What a list in several documents needs from the import that stores them. */
export interface PageSession {
  /** Whether what was last read has a version, so that changing it cannot undo another change. */
  versioned(slug: string): boolean;
  /** Ask once whether the stored list may lose records, for all of its documents together. */
  settle(doc: NormalisedDoc, stored: DatasetCore, slugs: readonly string[]): Promise<void>;
}

/** The last part of an address; servers differ in which characters they escape. */
function fileName(url: string): string {
  const name = url.slice(url.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
/** From an address on any page of a list to the one it has in the list as a whole. */
function logicalName(base: string): (iri: string) => string {
  const stem = `${base.replace(/\.ttl$/, "")}-page-`;
  return (iri) => {
    const page = iri.startsWith(stem) && /^\d+\.ttl(#.*)$/s.exec(iri.slice(stem.length));
    return page ? `${base}${page[1]}` : iri;
  };
}
/** `[value]` added to what a map has under a key. */
function append<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const known = map.get(key);
  if (known) known.push(value);
  else map.set(key, [value]);
}

const encoder = new TextEncoder();
/** At least what a term takes in Turtle, wherever its address is written out in full. */
const termBytes = (term: Term): number =>
  term.termType === "Literal"
    ? encoder.encode(term.value).length + 4 + (term.datatype.value.length + 4)
    : term.value.length + 4;
/** At least what a statement adds; its subject is written once and counted on its own. */
const quadBytes = ({ predicate, object }: Quad): number =>
  termBytes(predicate) + termBytes(object) + 6;

/** The same file import context, for lists that can outgrow one document. */
export function pagedContext(
  ctx: FileImportContext,
  maxPageBytes = MAX_PAGE_BYTES,
): FileImportContext {
  const lists = new Map<string, List>();
  /** For each folder, the later pages of the lists in it, by the name of the list. */
  const folders = new Map<string, Map<string, number[]>>();
  /** What the runner adds to each record: where it came from and the run that stored it. */
  const stampBytes = 2 * (PROV.length + 24) + ctx.resolve("_provenance.ttl").length + 256;

  function moved<T extends Term>(term: T, rename: (iri: string) => string): T {
    return term.termType === "NamedNode"
      ? (DataFactory.namedNode(rename(term.value)) as Term as T)
      : term;
  }
  const newPage = (slug: string, number: number): Page => {
    if (number > MAX_PAGES) throw new Error("This list has too many documents.");
    return { number, url: ctx.resolve(pageSlug(slug, number)), bytes: 0 };
  };
  /** The numbers of the pages after the first, in order. */
  async function laterPages(slug: string): Promise<number[]> {
    const folder = slug.slice(0, slug.lastIndexOf("/") + 1);
    let pages = folders.get(folder);
    if (!pages) {
      pages = new Map();
      const url = ctx.resolve(folder);
      const listing = await ctx.read(folder);
      ctx.releaseRead?.(folder);
      if (listing)
        for (const { value } of new Container(url, listing, DataFactory).contains) {
          const [, name, number] = /^(.+)-page-([1-9]\d*)\.ttl$/.exec(fileName(value)) ?? [];
          if (name && Number(number) > 1) append(pages, name, Number(number));
        }
      folders.set(folder, pages);
    }
    const name = fileName(ctx.resolve(slug)).replace(/\.ttl$/, "");
    // The folder was read before this run added pages of its own.
    const own = lists.get(slug)?.pages.slice(1) ?? [];
    return [...new Set([...(pages.get(name) ?? []), ...own.map(({ number }) => number)])].sort(
      (a, b) => a - b,
    );
  }
  /** The whole list as the adapter names it, and what is on each page. */
  async function load(slug: string, inspect?: (dataset: DatasetCore) => void): Promise<List> {
    const later = await laterPages(slug);
    const first = await ctx.read(slug, inspect);
    const found: { page: Page; dataset: DatasetCore }[] = [];
    for (const number of later) {
      const page = newPage(slug, number);
      const dataset = await ctx.read(pageSlug(slug, number), inspect);
      if (dataset) found.push({ page, dataset });
    }
    // Whatever became of page one, it is where the list begins.
    if (first || found.length)
      found.unshift({ page: newPage(slug, 1), dataset: first ?? new Store() });
    const list: List = { pages: found.map(({ page }) => page), places: new Map() };
    lists.set(slug, list);

    const base = ctx.resolve(slug);
    const rename = logicalName(base);
    const logical = ({ subject, predicate, object }: Quad) =>
      DataFactory.quad(
        moved(subject as Quad_Subject, rename) as never,
        predicate as never,
        moved(object as Quad_Object, rename) as never,
      );
    // Most lists are one document, which is read as it is.
    const whole = found.length > 1 ? new Store() : first;
    const names = new Map<string, number[]>();
    const copies: Quad[][] = [];
    for (const [at, { page, dataset }] of found.entries()) {
      const seen = new Set<string>();
      const again = new Set<string>();
      const copy: Quad[] = [];
      for (const quad of dataset) {
        const subject = quad.subject.value;
        if (!seen.has(subject)) {
          seen.add(subject);
          page.bytes += subject.length + 4;
          if (subject.startsWith(`${page.url}#`)) {
            const name = subject.slice(page.url.length);
            if (list.places.has(name)) {
              again.add(subject);
              append(names, name, at);
            } else list.places.set(name, at);
          }
        }
        page.bytes += quadBytes(quad);
        if (again.has(subject)) copy.push(logical(quad));
        // A later page's own description is about that document, not about the list.
        else if (found.length > 1 && (!at || subject !== page.url)) whole?.add(logical(quad));
      }
      copies.push(copy);
    }
    list.stored = {
      whole,
      versioned: later.every((page) => ctx.pages?.versioned(pageSlug(slug, page)) ?? true),
      ...(whole && names.size && { doubled: doubles(base, whole, names, copies, found) }),
    };
    return list;
  }

  /** What to put right about things on two pages; `whole` gains what only a later copy says. */
  function doubles(
    base: string,
    whole: DatasetCore,
    names: ReadonlyMap<string, readonly number[]>,
    copies: readonly (readonly Quad[])[],
    found: readonly { page: Page; dataset: DatasetCore }[],
  ): Doubled {
    const said = new Map<string, Set<string>>();
    for (const name of names.keys()) said.set(`${base}${name}`, new Set());
    for (const { subject, predicate } of whole) said.get(subject.value)?.add(predicate.value);
    const extras = new Map<string, Quad[]>();
    for (const copy of copies) {
      const more = copy.filter(
        ({ subject, predicate }) =>
          !predicate.value.startsWith(PROV) &&
          said.get(subject.value)?.has(predicate.value) === false,
      );
      for (const quad of more) {
        append(extras, quad.subject.value, quad);
        whole.add(quad);
      }
      for (const { subject, predicate } of more) said.get(subject.value)?.add(predicate.value);
    }
    const gone = new Set<string>();
    for (const [name, ats] of names)
      for (const at of ats) gone.add(`${(found[at] as { page: Page }).page.url}${name}`);
    const again = new Map<string, Quad[]>([...extras.keys()].map((subject) => [subject, []]));
    for (const { page, dataset } of found)
      for (const { subject, object } of dataset)
        if (gone.has(object.value) && subject.value.startsWith(`${page.url}#`))
          again.set(`${base}${subject.value.slice(page.url.length)}`, []);
    for (const quad of whole) again.get(quad.subject.value)?.push(quad);
    return { names, extras, again };
  }

  /** Records with everything that only they describe, in the order they came. */
  function records(doc: NormalisedDoc, base: string): Map<string, Quad[]> {
    const classes = new Set([doc.forClass, ...(doc.additionalClasses ?? [])]);
    const said = new Map<string, Quad[]>();
    const roots = new Set<string>();
    for (const quad of doc.dataset) {
      if (quad.subject.termType !== "NamedNode")
        throw new TypeError("Everything in a list that can have several pages needs a name.");
      const subject = quad.subject.value;
      const known = said.get(subject);
      if (known) known.push(quad);
      else said.set(subject, [quad]);
      if (quad.predicate.value === RDF_TYPE && classes.has(quad.object.value)) roots.add(subject);
    }
    const taken = new Set<string>([base]);
    const result = new Map<string, Quad[]>();
    const collect = (subject: string, into: Quad[]) => {
      taken.add(subject);
      for (const quad of said.get(subject) as Quad[]) {
        into.push(quad);
        const next = quad.object.value;
        if (quad.object.termType === "NamedNode" && said.has(next))
          if (!taken.has(next) && !roots.has(next)) collect(next, into);
      }
    };
    // Records first, so that what hangs from one never starts a page of its own.
    for (const subject of [...roots, ...said.keys()]) {
      if (taken.has(subject)) continue;
      const quads: Quad[] = [];
      collect(subject, quads);
      result.set(subject, quads);
    }
    return result;
  }

  async function write(doc: NormalisedDoc): Promise<WrittenDoc> {
    const { slug } = doc;
    const base = ctx.resolve(slug);
    const merge = doc.writeMode === "merge";
    let list = lists.get(slug);
    // An addition needs to know where things are; a replacement also what they say now.
    if (!list || (!merge && !list.stored)) list = await load(slug);
    const { pages, places, stored } = list;
    list.stored = undefined;
    const shares: Quad[][] = pages.map(() => []);
    const fragment = (iri: string) =>
      iri.startsWith(`${base}#`) ? iri.slice(base.length) : undefined;
    for (const [subject, quads] of records(doc, base)) {
      const name = fragment(subject);
      let at = name === undefined ? undefined : places.get(name);
      if (at === undefined) {
        const bytes = quads.reduce(
          (sum, quad) => sum + quadBytes(quad),
          subject.length + 4 + stampBytes,
        );
        at = pages.length - 1;
        const last = pages[at];
        if (!last || (last.bytes > 0 && last.bytes + bytes > maxPageBytes)) {
          at = pages.push(newPage(slug, (last?.number ?? 0) + 1)) - 1;
          shares.push([]);
        }
        (pages[at] as Page).bytes += bytes;
      }
      for (const quad of quads) {
        const own = fragment(quad.subject.value);
        if (own !== undefined && !places.has(own)) places.set(own, at);
      }
      (shares[at] as Quad[]).push(...quads);
    }
    /** Copies to take off each page, now that an earlier page has them. */
    const gone = pages.map((): string[] => []);
    const carried = [...(doc.carriedForward ?? [])];
    if (stored?.doubled && (stored.versioned || !merge)) {
      const { names, extras, again } = stored.doubled;
      const supplied = new Set<string>();
      const incoming = new Set<string>();
      for (const { subject, predicate } of doc.dataset) {
        incoming.add(subject.value);
        supplied.add(predicate.value);
      }
      const add = (subject: string, quads: readonly Quad[]) =>
        shares[places.get(subject.slice(base.length)) as number]?.push(...quads);
      // What a replacement leaves out is for the question about losses.
      for (const [name, ats] of names)
        if (merge || incoming.has(`${base}${name}`))
          for (const at of ats) gone[at]?.push(`${(pages[at] as Page).url}${name}`);
      for (const [subject, quads] of extras)
        if (incoming.has(subject))
          add(
            subject,
            quads.filter(({ predicate }) => !supplied.has(predicate.value)),
          );
      if (merge)
        for (const [subject, quads] of again)
          if (!incoming.has(subject)) {
            add(subject, quads);
            carried.push(subject);
          }
    }
    if (!merge && stored?.whole && shares.length > 1)
      await ctx.pages?.settle(
        doc,
        stored.whole,
        pages.map(({ number }) => pageSlug(slug, number)),
      );
    const rename = (iri: string) => {
      const name = fragment(iri);
      const at = name === undefined ? undefined : places.get(name);
      return at === undefined ? iri : `${(pages[at] as Page).url}${name}`;
    };
    let written: WrittenDoc | undefined;
    for (const [at, quads] of shares.entries()) {
      const dataset = new Store();
      for (const quad of quads)
        dataset.add(
          DataFactory.quad(
            moved(quad.subject as Quad_Subject, rename) as never,
            quad.predicate as never,
            moved(quad.object as Quad_Object, rename) as never,
          ),
        );
      if (!at) for (const quad of doc.dataset) if (quad.subject.value === base) dataset.add(quad);
      // An addition leaves the pages it does not touch alone; a replacement speaks for them all.
      const superseded = [...(doc.superseded ?? []).map(rename), ...(gone[at] as string[])];
      if (!dataset.size && !gone[at]?.length && merge) continue;
      if (shares.length > 1)
        ctx.progress({ label: "Saving to your pod…", done: at, total: shares.length });
      const result = await ctx.write({
        ...doc,
        slug: pageSlug(slug, (pages[at] as Page).number),
        dataset,
        ...(superseded.length && { superseded }),
        ...(carried.length && { carriedForward: carried.map(rename) }),
      });
      written ??= result;
    }
    // Nothing to add: the runner still records the empty document that was asked for.
    return written ?? ctx.write(doc);
  }

  return {
    ...ctx,
    read: async (slug, inspect) => (await load(slug, inspect)).stored?.whole,
    releaseRead(slug) {
      const list = lists.get(slug);
      if (!list?.pages.length) ctx.releaseRead?.(slug);
      else for (const { number } of list.pages) ctx.releaseRead?.(pageSlug(slug, number));
      if (list) list.stored = undefined;
    },
    write,
    async remove(slug, options) {
      const { pages } = lists.get(slug) ?? (await load(slug));
      // The last first, so that an interruption leaves the beginning of the list.
      for (const { number } of pages.slice(1).reverse())
        await ctx.remove(pageSlug(slug, number), options);
      await ctx.remove(slug, options);
      lists.delete(slug);
    },
  };
}
