// AUTHORED-BY Claude Opus 5.6
import type { PhotoPlace } from "../geo/places";
import { dateLabels, dayOf, takenAt, UNDATED } from "../library/dates";
import type { StoredAlbum } from "./albums";
import type { LibraryPhoto } from "./library";

export interface SearchContext {
  readonly albums: readonly StoredAlbum[];
  readonly favourites?: readonly string[];
  readonly places?: ReadonlyMap<string, PhotoPlace>;
}
const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
const KINDS: Readonly<Record<string, "video" | "photo" | "favourite">> = {
  video: "video",
  videos: "video",
  photo: "photo",
  photos: "photo",
  favourite: "favourite",
  favourites: "favourite",
  favorite: "favourite",
  favorites: "favourite",
};

/** The words that can find each photo. Built once, then matched for every query. */
export function searchIndex(photos: readonly LibraryPhoto[], context: SearchContext) {
  const albums = new Map<string, string[]>();
  for (const album of context.albums)
    for (const ref of album.members) albums.set(ref, [...(albums.get(ref) ?? []), album.name]);
  const favourites = new Set(context.favourites);
  const labels = dateLabels();
  const english = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const days = new Map<string, string>();
  const dayText = (day: string) => {
    let text = days.get(day);
    if (text === undefined) {
      text =
        day === UNDATED
          ? "no date undated"
          : `${day} ${labels.fullDay(day)} ${labels.day(day)} ${english.format(new Date(`${day}T12:00:00Z`))}`;
      days.set(day, text);
    }
    return text;
  };
  const entries = photos.map((photo) => {
    const place = context.places?.get(photo.ref);
    return {
      photo,
      kinds: new Set([
        photo.kind === "video" ? "video" : "photo",
        ...(favourites.has(photo.ref) ? ["favourite"] : []),
      ]),
      text: ` ${fold(
        [
          photo.name,
          photo.description,
          ...photo.keywords,
          dayText(dayOf(photo)),
          place?.name,
          place?.detail,
          photo.exif.make,
          photo.exif.model,
          ...(albums.get(photo.ref) ?? []),
        ].join(" "),
      )}`,
    };
  });
  /** Every word must match the start of a word, so "oct" finds October and "art" not "party". */
  return (query: string): LibraryPhoto[] => {
    const terms = fold(query)
      .split(/[\s,]+/)
      .filter(Boolean);
    if (!terms.length) return [];
    return entries
      .filter(({ text, kinds }) =>
        terms.every((term) => {
          const kind = KINDS[term];
          return (kind && kinds.has(kind)) || startsWord(text, term);
        }),
      )
      .map(({ photo }) => photo);
  };
}
/** `text` begins with a space, so a term is never found at its very start. */
function startsWord(text: string, term: string) {
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1))
    if (!/[\p{L}\p{N}]/u.test(text[at - 1] as string)) return true;
  return false;
}
export function searchPhotos(
  photos: readonly LibraryPhoto[],
  albums: readonly StoredAlbum[],
  query: string,
  context: Omit<SearchContext, "albums"> = {},
): LibraryPhoto[] {
  return searchIndex(photos, { ...context, albums })(query);
}

export interface Suggestion {
  readonly label: string;
  readonly query: string;
}
/** Searches that will find something in this library, by kind. */
export function searchSuggestions(photos: readonly LibraryPhoto[], context: SearchContext) {
  const count = (values: Iterable<string>) => {
    const counts = new Map<string, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts].sort(([, a], [, b]) => b - a).map(([value]) => value);
  };
  const same = (values: readonly string[]): Suggestion[] =>
    values.map((value) => ({ label: value, query: value }));
  const labels = dateLabels();
  const months = [...new Set(photos.flatMap((photo) => takenAt(photo)?.slice(0, 7) ?? []))].sort(
    (a, b) => b.localeCompare(a),
  );
  const favourites = new Set(context.favourites);
  const types: Suggestion[] = [
    ...(photos.some(({ kind }) => kind === "video") ? [{ label: "Videos", query: "videos" }] : []),
    ...(photos.some(({ ref }) => favourites.has(ref))
      ? [{ label: "Favourites", query: "favourites" }]
      : []),
  ];
  return [
    { title: "Months", items: same(months.slice(0, 8).map((month) => labels.month(month))) },
    {
      title: "Places",
      items: same(
        count(
          [...(context.places?.values() ?? [])]
            .filter(({ key }) => !key.startsWith("at:"))
            .map(({ name }) => name),
        ).slice(0, 8),
      ),
    },
    {
      title: "Keywords",
      items: same(count(photos.flatMap(({ keywords }) => keywords)).slice(0, 10)),
    },
    { title: "Types", items: types },
  ].filter(({ items }) => items.length > 0);
}
