// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type DatasetCore, parseRdf } from "@jeswr/fetch-rdf";
import type {
  MediaEntry,
  MediaKind,
  MediaListData,
  MediaRecord,
  SharedMediaList,
  SharedMediaTitle,
} from "@jeswr/solid-media-log";
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { viewList } from "../lists";

/** The reader intentionally ignores unrelated subjects and private fields.
 * Before claiming, changing or granting access to a copy, check all of it.
 * The shared-list writer uses stable named nodes. */
export async function matchesDescription(url: string, body: string, dataset: DatasetCore) {
  const expected = await parseRdf(body, "text/turtle", { baseIRI: url });
  return (
    dataset.size === expected.size && [...expected].every((statement) => dataset.has(statement))
  );
}

/**
 * A picture that anyone can load: at a public address outside the owner's own server, and without
 * a query, which could hold a key to it. For every other cover people see the drawn one.
 */
export function publicCover(cover: string | undefined, storageUrl: string): string | undefined {
  if (!cover || !isPublicHttpsUrl(cover)) return undefined;
  const { origin, search, hash, username } = new URL(cover);
  return origin === new URL(storageUrl).origin || search || hash || username ? undefined : cover;
}
/** What other people get to see of a list. Everything in it is named here, so nothing else goes. */
export function contentsOf(
  data: MediaListData,
  records: readonly MediaRecord[],
  storageUrl: string,
): SharedMediaList {
  return {
    title: data.title,
    description: data.description,
    items: viewList(data, records).items.map(
      ({ title, note, record }): SharedMediaTitle => ({
        title,
        note,
        kind: record?.data.kind,
        creator: record?.data.creator,
        year: record?.data.year,
        cover: publicCover(record?.data.cover, storageUrl),
      }),
    ),
  };
}
/** What a title without a kind is taken for, here and in the drawn covers. */
export const kindOf = ({ kind }: SharedMediaTitle): MediaKind => kind ?? "film";
/** Someone's title as a new entry on one's own shelf. The note was the other person's. */
export const entryOf = (
  item: SharedMediaTitle,
  status: "want" | "finished" = "want",
): MediaEntry => ({
  title: item.title,
  kind: kindOf(item),
  status,
  ...(item.creator ? { creator: item.creator } : {}),
  ...(item.year ? { year: item.year } : {}),
  ...(item.cover ? { cover: item.cover } : {}),
});
