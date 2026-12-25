// AUTHORED-BY Codex GPT-6.1-Sol
import { fetchRdf } from "@jeswr/fetch-rdf";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import type { ChipRef } from "./core.js";
import { chipCandidates } from "./index.js";

/** A person to mention, and the contact card in the pod that describes them, if one does. */
export interface ChipPerson extends ChipRef {
  readonly card?: string;
}
export interface ChipPeopleOptions {
  fetch: typeof fetch;
  webId: string;
  displayName: string;
  contacts: () => Promise<ChipPerson[]>;
}
/** Cache belongs to this loader's session; applications supply their contact model adapter. */
export function createChipPeople(options: ChipPeopleOptions): () => Promise<ChipPerson[]> {
  let cached: { expires: number; value: Promise<ChipPerson[]> } | undefined;
  return () => {
    if (!cached || cached.expires <= Date.now()) {
      const value = (async () => {
        const contacts: ChipPerson[] = [];
        const known: ChipPerson[] = [];
        await Promise.allSettled([
          options.contacts().then((found) => {
            contacts.push(...found);
          }),
          (async () => {
            const { dataset } = await fetchRdf(options.webId, {
              fetch: options.fetch,
              maxBytes: 256 * 1024,
            });
            const subject = new TermWrapper(options.webId, dataset, DataFactory);
            for (const term of SetFrom.subjectPredicate(
              subject,
              "http://xmlns.com/foaf/0.1/knows",
              NamedNodeAs.string,
              NamedNodeFrom.string,
            ))
              known.push({ iri: term, label: term, kind: "person" });
          })(),
        ]);
        // The first entry for a person is the one shown, and only a contact has their name.
        return [
          { iri: options.webId, label: options.displayName, kind: "person" as const },
          ...contacts,
          ...known,
        ];
      })();
      cached = { expires: Date.now() + 30_000, value };
    }
    return cached.value;
  };
}

export interface ChipSearchSource {
  search(
    query: string,
    options: { signal: AbortSignal },
  ): Promise<{
    source: "local" | "server";
    /** Not everything has been read yet. Such a search takes its time before it says so. */
    indexing?: boolean;
    results: readonly { id: string; title: string; parent?: string; app?: string; type: string }[];
  }>;
}
const documentOf = (iri: string) => iri.split("#")[0] as string;
/** Adapt a shell search source without creating a second search index. */
export function createChipSearch(
  source?: ChipSearchSource | null,
  people?: () => Promise<ChipPerson[]>,
) {
  return async (query: string, signal: AbortSignal): Promise<ChipRef[]> => {
    const contacts = people ? await people() : [];
    // Search finds the same people by their cards; a person is offered once, by their WebID.
    const cards = new Set(contacts.flatMap(({ card }) => (card ? [documentOf(card)] : [])));
    return chipCandidates(query, {
      search: async () => {
        if (!source) return { source: "local", results: [] };
        const needle = query.trim().toLowerCase();
        let page = await source.search(query.trim(), { signal });
        // The first search of a visit can come before the pod has been read. Finding nothing yet
        // is not the answer, so it asks again until something is there or all of it was read.
        while (
          page.indexing &&
          ![
            ...contacts.map(({ iri, label }) => `${label} ${iri}`),
            ...page.results.map(({ id, title }) => `${title} ${id}`),
          ].some((words) => words.toLowerCase().includes(needle))
        ) {
          signal.throwIfAborted();
          page = await source.search(query.trim(), { signal });
        }
        return {
          source: page.source,
          results: page.results
            .filter((item) => item.app !== "contacts" || !cards.has(documentOf(item.id)))
            .map((item) => ({
              url: item.id,
              title: item.title,
              parent: item.parent ?? "",
              type:
                (
                  {
                    calendar: "event",
                    notes: "note",
                    sheets: "sheet",
                    docs: "doc",
                    tasks: "task",
                    contacts: "person",
                  } as Record<string, string>
                )[item.app ?? ""] ?? item.type,
            })),
        };
      },
      contacts: contacts.map(({ card: _card, ...person }) => person),
      signal,
    });
  };
}
