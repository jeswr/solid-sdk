// AUTHORED-BY Claude Opus 5.6
/** Things to buy that no recipe asks for. On this device, like the ticks. */
import { aisleOf, type ShoppingItem, shoppingList } from "@jeswr/solid-recipe";

export interface OwnItem {
  id: string;
  text: string;
  /** When it was ticked. */
  done?: number | undefined;
}
const LONGEST = 200;
const MOST = 300;
/** A ticked item stays to be seen until the shop is well over. */
const KEEP_DONE = 12 * 3_600_000;

export function parseOwnItems(stored: unknown, now = Date.now()): OwnItem[] {
  return (Array.isArray(stored) ? stored : [])
    .filter(
      (item): item is OwnItem =>
        typeof item === "object" &&
        item !== null &&
        typeof item.id === "string" &&
        typeof item.text === "string" &&
        (item.done === undefined || (typeof item.done === "number" && now - item.done < KEEP_DONE)),
    )
    .slice(0, MOST);
}
/** Add what was typed or pasted, one item to a line. One that is there already is needed again. */
export function addOwnItems(
  items: readonly OwnItem[],
  typed: string,
  newId = () => crypto.randomUUID() as string,
): OwnItem[] {
  let next = [...items];
  for (const line of typed.split(/\r?\n/)) {
    const text = line.replace(/\s+/g, " ").trim().slice(0, LONGEST);
    if (!text) continue;
    const same = next.find((item) => item.text.toLowerCase() === text.toLowerCase());
    if (!same) next.push({ id: newId(), text });
    else next = next.map((item) => (item === same ? { id: item.id, text: item.text } : item));
  }
  return next.slice(0, MOST);
}
export const tickOwnItems = (
  items: readonly OwnItem[],
  ids: ReadonlySet<string>,
  ticked: boolean,
  now = Date.now(),
): OwnItem[] =>
  items.map(({ id, text, done }) =>
    ids.has(id) ? { id, text, ...(ticked && { done: now }) } : { id, text, ...(done && { done }) },
  );

export interface OwnShoppingItem extends ShoppingItem {
  own: OwnItem;
}
/** "2 l milk" goes to the dairy shelf with its amount, as a recipe's milk does. */
export function ownShopping(own: OwnItem): OwnShoppingItem {
  const [read] = shoppingList([{ line: own.text, from: "" }]);
  return {
    name: read?.name ?? own.text,
    amount: read?.amount ?? "",
    aisle: read?.aisle ?? aisleOf(own.text),
    key: `own:${own.id}`,
    from: [],
    own,
  };
}
