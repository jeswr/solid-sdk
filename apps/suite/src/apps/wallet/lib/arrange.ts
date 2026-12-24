// AUTHORED-BY Claude Opus 5.6
import type { WalletItemData } from "@jeswr/solid-wallet";
import { cardType, orderCards } from "./card-types";
import { daysUntil } from "./dates";

/** Days until a ticket is used; undefined for a card that isn't for one day. */
const ticketDays = (item: WalletItemData, now: Date): number | undefined =>
  item.expires && cardType(item).dated ? daysUntil(item.expires, now) : undefined;

/**
 * What is in the list, and the tickets that are over. Today's ticket comes first, before the
 * favourites. A night train or a late show runs past
 * midnight, so a ticket is over only once the whole next day has gone by.
 */
export function arrangeCards<T extends WalletItemData>(
  items: readonly T[],
  now: Date,
): { cards: T[]; past: T[] } {
  const days = (item: T) => ticketDays(item, now);
  const when = (item: T) => days(item) ?? 0;
  const over = (item: T) => when(item) < -1;
  const ordered = orderCards(items);
  const cards = ordered.filter((item) => !over(item));
  const today = (item: T) => days(item) === 0;
  return {
    cards: [...cards.filter(today), ...cards.filter((item) => !today(item))],
    past: ordered.filter(over).sort((a, b) => when(b) - when(a)),
  };
}

/**
 * The place to save for each card that needs another one, to keep the cards as they are in
 * `ordered`. Only those before the last one that was moved need a place: after them the usual
 * order still holds, for new cards too. Favourites are always first, so they count by themselves.
 */
export function newPositions<T extends WalletItemData>(
  ordered: readonly T[],
): { item: T; position: number | undefined }[] {
  return [true, false].flatMap((favourite) => {
    const section = ordered.filter((item) => !!item.favourite === favourite);
    const usual = usualOrder(section);
    const last = section.findLastIndex((item, index) => item !== usual[index]);
    return section
      .map((item, index) => ({ item, position: index <= last ? index + 1 : undefined }))
      .filter(({ item, position }) => item.position !== position);
  });
}
/** The order the cards have when nobody has given them one. */
export const usualOrder = <T extends WalletItemData>(items: readonly T[]): T[] =>
  orderCards(items.map((item) => ({ ...item, position: undefined, item }))).map(({ item }) => item);
