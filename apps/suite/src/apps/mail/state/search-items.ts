// AUTHORED-BY Claude Opus 5.6
import { formatDateTime } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import type { LocalSearchItem } from "@/shell/search/local-source";
import type { ThreadRow } from "../lib/client";
import { serialiseQuery } from "../lib/search";

/** Finds everything from somebody, by the name or address their mail shows. */
function mailFrom(name: string): string | undefined {
  try {
    return serialiseQuery({
      type: "or",
      clauses: [{ type: "and", terms: [{ type: "term", field: "from", value: name }] }],
    });
  } catch {
    // Not a name a search can hold.
    return undefined;
  }
}

/** What the header's search lists while someone types: conversations, and people to filter by. */
export function searchItems(
  rows: readonly ThreadRow[],
  { origin, owner }: { origin: string; owner: string },
): LocalSearchItem[] {
  const people = new Map<string, Date>();
  const conversations = rows.map((row): LocalSearchItem => {
    for (const name of row.participants)
      if (name !== "me" && (people.get(name)?.getTime() ?? -1) < row.latest.getTime())
        people.set(name, row.latest);
    const names = [...new Set([...row.participants, ...(row.recipients ?? [])])];
    if (row.snoozedUntil) names.push(`Snoozed until ${formatDateTime(row.snoozedUntil)}`);
    return {
      id: row.iri,
      title: row.subject.toWellFormed(),
      type: "data",
      app: "mail",
      owner,
      href: `/mail/t/${encodeRef(row.iri)}`,
      ...(names.length ? { detail: names.join(", ") } : {}),
      ...(row.undated ? {} : { modified: row.latest }),
      body: names.join("\n").toWellFormed(),
    };
  });
  const senders = [...people].flatMap(([name, latest]): LocalSearchItem[] => {
    const query = mailFrom(name);
    if (!query) return [];
    const href = `/mail/search?q=${encodeURIComponent(query)}`;
    return [
      {
        // A page of its own, which is what a link to it opens.
        id: new URL(href, origin).href,
        title: name.toWellFormed(),
        type: "data",
        app: "mail",
        owner,
        href,
        detail: "All mail from them",
        // Before the newest conversation with them, whose subject may be their name.
        modified: latest,
      },
    ];
  });
  return [...senders, ...conversations];
}
