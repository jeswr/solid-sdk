// AUTHORED-BY Claude Opus 5.6
/**
 * One long list kept in several documents. Years of messages or viewings in a single document
 * grow past what an app will read, and then neither the person nor the next import sees any of
 * it. An adapter that uses this context still reads and writes one list under one slug: records
 * that no longer fit go to `<slug>-page-2.ttl`, `-page-3.ttl` and so on, and a stored record
 * stays on the page that has it, so its address never changes.
 *
 * Page one keeps the plain slug, so a list from before pages is simply a first page.
 */
import type { DatasetCore, Quad, Quad_Object, Quad_Subject, Term } from "@rdfjs/types";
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
  readonly url: string;
  bytes: number;
}
interface List {
  readonly pages: Page[];
  /** Where each stored thing is: its fragment, and the index of the page that has it. */
  readonly places: Map<string, number>;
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
  /** What the runner adds to each record: where it came from and the run that stored it. */
  const stampBytes = 2 * (PROV.length + 24) + ctx.resolve("_provenance.ttl").length + 256;

  function moved<T extends Term>(term: T, rename: (iri: string) => string): T {
    return term.termType === "NamedNode"
      ? (DataFactory.namedNode(rename(term.value)) as Term as T)
      : term;
  }
  /** The whole list as the adapter names it, and what is on each page. */
  async function load(
    slug: string,
    inspect?: (dataset: DatasetCore) => void,
  ): Promise<{ list: List; dataset: DatasetCore | undefined }> {
    const base = ctx.resolve(slug);
    const list: List = { pages: [], places: new Map() };
    lists.set(slug, list);
    let whole: DatasetCore | undefined;
    for (let page = 1; ; page++) {
      const stored = await ctx.read(pageSlug(slug, page), inspect);
      if (!stored) break;
      if (page > MAX_PAGES) throw new Error("This list has too many documents.");
      const url = ctx.resolve(pageSlug(slug, page));
      const seen = new Set<string>();
      let bytes = 0;
      const logical = page === 1 ? undefined : new Store();
      const rename = (iri: string) =>
        iri.startsWith(`${url}#`) ? `${base}${iri.slice(url.length)}` : iri;
      for (const quad of stored) {
        const subject = quad.subject.value;
        if (!seen.has(subject)) {
          seen.add(subject);
          bytes += subject.length + 4;
          if (subject.startsWith(`${url}#`)) list.places.set(subject.slice(url.length), page - 1);
        }
        bytes += quadBytes(quad);
        // A page's own description is about that document, not about the list.
        if (logical && subject !== url)
          logical.add(
            DataFactory.quad(
              moved(quad.subject as Quad_Subject, rename) as never,
              quad.predicate as never,
              moved(quad.object as Quad_Object, rename) as never,
            ),
          );
      }
      list.pages.push({ url, bytes });
      if (!whole) whole = stored;
      else for (const quad of logical as Store) whole.add(quad);
      // Only a page that has filled up can have another after it, so most lists cost one read.
      if (page === 1 && bytes < maxPageBytes / 4) break;
    }
    return { list, dataset: whole };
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
    const list = lists.get(slug) ?? (await load(slug)).list;
    const { pages, places } = list;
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
          at = pages.push({ url: ctx.resolve(pageSlug(slug, pages.length + 1)), bytes: 0 }) - 1;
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
    const rename = (iri: string) => {
      const name = fragment(iri);
      const at = name === undefined ? undefined : places.get(name);
      return at === undefined ? iri : `${(pages[at] as Page).url}${name}`;
    };
    let written: WrittenDoc | undefined;
    for (const [at, quads] of shares.entries()) {
      // An addition leaves the pages it does not touch alone; a replacement speaks for them all.
      if (at && !quads.length && doc.writeMode === "merge") continue;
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
      if (!dataset.size && doc.writeMode === "merge") continue;
      if (shares.length > 1)
        ctx.progress({ label: "Saving to your pod…", done: at, total: shares.length });
      const result = await ctx.write({
        ...doc,
        slug: pageSlug(slug, at + 1),
        dataset,
        ...(doc.superseded && { superseded: doc.superseded.map(rename) }),
        ...(doc.carriedForward && { carriedForward: doc.carriedForward.map(rename) }),
      });
      written ??= result;
    }
    // Nothing to add: the runner still records the empty document that was asked for.
    return written ?? ctx.write(doc);
  }

  return {
    ...ctx,
    read: async (slug, inspect) => (await load(slug, inspect)).dataset,
    releaseRead(slug) {
      const { pages } = lists.get(slug) ?? { pages: [undefined] };
      for (const at of pages.keys()) ctx.releaseRead?.(pageSlug(slug, at + 1));
    },
    write,
    async remove(slug, options) {
      const { pages } = lists.get(slug) ?? (await load(slug)).list;
      // The last first, so that an interruption never leaves a page behind a missing one.
      for (let page = Math.max(pages.length, 1); page >= 1; page--)
        await ctx.remove(pageSlug(slug, page), options);
      lists.delete(slug);
    },
  };
}
