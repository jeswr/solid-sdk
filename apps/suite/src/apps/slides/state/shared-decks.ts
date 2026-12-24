// AUTHORED-BY Claude Opus 5.6
/**
 * The presentations from other people's pods this account has opened on this device, so they can
 * be found again. The list is only a note of addresses and names: opening one still asks its pod.
 */
import { safeHttpIri } from "@jeswr/rdf-serialize";

export interface SharedDeck {
  url: string;
  name: string;
  /** Who shared it, when their pod said so. */
  owner?: string;
  opened: number;
}
const LIMIT = 50;
const text = (value: unknown): value is string => typeof value === "string";

export function readSharedDecks(storage: () => Storage, key: string): SharedDeck[] {
  try {
    const parsed: unknown = JSON.parse(storage().getItem(key) ?? "[]");
    return (Array.isArray(parsed) ? parsed : []).flatMap((entry) => {
      const { url, name, owner, opened } = Object(entry);
      return text(url) && safeHttpIri(url) === url && text(name) && Number.isFinite(opened)
        ? [{ url, name, opened, ...(text(owner) ? { owner } : {}) }]
        : [];
    });
  } catch {
    // Device storage may be blocked or hold something else: the list starts empty.
    return [];
  }
}
function write(storage: () => Storage, key: string, decks: SharedDeck[]) {
  try {
    if (decks.length) storage().setItem(key, JSON.stringify(decks));
    else storage().removeItem(key);
  } catch {
    // Without device storage the presentation still opens from its link.
  }
  return decks;
}
/** Puts a presentation first in the list, keeping what is already known about it. */
export function rememberSharedDeck(
  storage: () => Storage,
  key: string,
  deck: SharedDeck,
): SharedDeck[] {
  const known = readSharedDecks(storage, key);
  const before = known.find((entry) => entry.url === deck.url);
  return write(
    storage,
    key,
    [
      { ...(before?.owner ? { owner: before.owner } : {}), ...deck },
      ...known.filter((entry) => entry.url !== deck.url),
    ].slice(0, LIMIT),
  );
}
export function forgetSharedDeck(storage: () => Storage, key: string, url: string): SharedDeck[] {
  return write(
    storage,
    key,
    readSharedDecks(storage, key).filter((entry) => entry.url !== url),
  );
}
