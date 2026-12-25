// AUTHORED-BY Claude Opus 5.6
import { entities, type ShoppingListData as GeneratedList } from "./generated/model.js";

/** What a household keeps about its shopping. What the planned meals need is worked out, not kept. */
export interface ShoppingListData {
  /** Things typed in by hand, each once, in alphabetical order. */
  ownItems: string[];
  /** Keys of the things that were ticked off. */
  got: string[];
  /** How much of a meal to shop for, by its key. 0 leaves it out, and no entry is up to the app. */
  amounts: Record<string, number>;
  modified?: Date | undefined;
}
/**
 * Changes to the list. Plain JSON, so an app can keep them while it is offline. The same changes
 * applied twice give the same list. A key is a scope, a space and the rest: "2026-12-21 banana|".
 */
export type ShoppingListOperation =
  | { op: "addItem"; text: string }
  | { op: "removeItem"; text: string }
  /** The new text is on the list afterwards, whatever happened to the old one. */
  | { op: "renameItem"; from: string; to: string }
  | { op: "tick"; key: string }
  | { op: "untick"; key: string }
  /** null goes back to no entry. */
  | { op: "setAmount"; key: string; amount: number | null }
  /** Drops the ticks and amounts of one scope, such as a week that has passed. */
  | { op: "forget"; scope: string };

export const SHOPPING_LIST_CLASS = "https://jeswr.org/ns/recipe#ShoppingList";
export const SHOPPING_LIST_LIMITS = {
  items: 500,
  itemLength: 200,
  /** Of ticks, and again of amounts. */
  keys: 2000,
  keyLength: 1000,
  amount: 1000,
} as const;
export const EMPTY_SHOPPING_LIST: ShoppingListData = { ownItems: [], got: [], amounts: {} };

/** The changes would make the list longer than it can be. None of them was saved. */
export class ShoppingListFullError extends RangeError {
  constructor() {
    super("The shopping list is full. Remove some items first.");
    this.name = "ShoppingListFullError";
  }
}

const LIMITS = SHOPPING_LIST_LIMITS;
const isText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= limit;
const isKey = (value: unknown): value is string => isText(value, LIMITS.keyLength);
/** An own item as it is kept: on one line, without stray spaces. */
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const isItem = (value: unknown): value is string =>
  typeof value === "string" && isText(tidy(value), LIMITS.itemLength);
const isAmount = (value: unknown): value is number =>
  value === 0 || (typeof value === "number" && value >= 0.001 && value <= LIMITS.amount);

function isOperation(value: unknown): value is ShoppingListOperation {
  if (typeof value !== "object" || value === null) return false;
  const { op, text, from, to, key, amount, scope } = value as Record<string, unknown>;
  switch (op) {
    case "addItem":
    case "removeItem":
      return isItem(text);
    case "renameItem":
      return isItem(from) && isItem(to);
    case "tick":
    case "untick":
      return isKey(key);
    case "setAmount":
      return isKey(key) && (amount === null || isAmount(amount));
    case "forget":
      return isKey(scope);
    default:
      return false;
  }
}
/** The changes in something an app kept on the device. Anything else in it is left out. */
export const parseShoppingListOperations = (stored: unknown): ShoppingListOperation[] =>
  Array.isArray(stored) ? stored.filter(isOperation) : [];

/** The document's own values, including any this version doesn't understand. */
export type StoredShoppingList = Required<Omit<GeneratedList, "modified">>;
export const storedList = (data: GeneratedList | undefined): StoredShoppingList => ({
  ownItems: data?.ownItems ?? [],
  gotItems: data?.gotItems ?? [],
  mealAmounts: data?.mealAmounts ?? [],
});

function decodeAmount(value: string): [key: string, amount: number] | undefined {
  const [, number, key] = /^(\d+(?:\.\d+)?) ([\s\S]+)$/.exec(value) ?? [];
  const amount = Number(number);
  return isKey(key) && isAmount(amount) ? [key, amount] : undefined;
}
/** The usable values, within the limits. One bad value never hides the others. */
export function readableList(stored: StoredShoppingList, modified?: Date): ShoppingListData {
  const amounts = new Map<string, number>();
  for (const value of [...stored.mealAmounts].sort()) {
    const [key, amount] = decodeAmount(value) ?? [];
    if (key !== undefined && amount !== undefined && amounts.size < LIMITS.keys)
      amounts.set(key, amount);
  }
  return {
    ownItems: [...new Set(stored.ownItems.filter(isItem).map(tidy))]
      .sort((a, b) => a.localeCompare(b, "en"))
      .slice(0, LIMITS.items),
    got: stored.gotItems.filter(isKey).sort().slice(0, LIMITS.keys),
    amounts: Object.fromEntries(amounts),
    ...(modified && { modified }),
  };
}

/** Undefined when nothing changes, so that nothing has to be written. */
export function changeStoredList(
  before: StoredShoppingList,
  operations: readonly ShoppingListOperation[],
): StoredShoppingList | undefined {
  if (!operations.every(isOperation)) throw new TypeError("Unknown change to the shopping list");
  const items = new Set(before.ownItems);
  const got = new Set(before.gotItems);
  const amounts = new Set(before.mealAmounts);
  const keyOf = (value: string) => decodeAmount(value)?.[0];
  const drop = (values: Set<string>, test: (value: string) => boolean) => {
    for (const value of values) if (test(value)) values.delete(value);
  };
  const removeItem = (text: string) => drop(items, (item) => tidy(item) === tidy(text));
  for (const operation of operations) {
    switch (operation.op) {
      case "addItem":
        items.add(tidy(operation.text));
        break;
      case "removeItem":
        removeItem(operation.text);
        break;
      case "renameItem":
        removeItem(operation.from);
        items.add(tidy(operation.to));
        break;
      case "tick":
        got.add(operation.key);
        break;
      case "untick":
        got.delete(operation.key);
        break;
      case "setAmount":
        drop(amounts, (value) => keyOf(value) === operation.key);
        if (operation.amount !== null) amounts.add(`${operation.amount} ${operation.key}`);
        break;
      case "forget": {
        const scope = `${operation.scope} `;
        drop(got, (key) => key.startsWith(scope));
        drop(amounts, (value) => keyOf(value)?.startsWith(scope) === true);
      }
    }
  }
  const after = { ownItems: [...items], gotItems: [...got], mealAmounts: [...amounts] };
  const grew = (field: keyof StoredShoppingList, limit: number) =>
    after[field].length > Math.max(limit, before[field].length);
  if (
    grew("ownItems", LIMITS.items) ||
    grew("gotItems", LIMITS.keys) ||
    grew("mealAmounts", LIMITS.keys)
  )
    throw new ShoppingListFullError();
  const same = (now: Set<string>, then: string[]) =>
    now.size === then.length && then.every((value) => now.has(value));
  return same(items, before.ownItems) &&
    same(got, before.gotItems) &&
    same(amounts, before.mealAmounts)
    ? undefined
    : after;
}

/** What the list looks like after some changes. `store.changeShoppingList` saves them. */
export function applyShoppingListOperations(
  list: ShoppingListData,
  operations: readonly ShoppingListOperation[],
): ShoppingListData {
  const changed = changeStoredList(
    {
      ownItems: list.ownItems,
      gotItems: list.got,
      mealAmounts: Object.entries(list.amounts).map(([key, amount]) => `${amount} ${key}`),
    },
    operations,
  );
  return changed ? readableList(changed, list.modified) : list;
}

export const serializeShoppingList = (
  url: string,
  list: StoredShoppingList,
  modified: Date,
): Promise<string> => entities.ShoppingList.serialize(url, { ...list, modified });
export const parseShoppingList = (
  url: string,
  body: string,
  contentType: string | null,
): Promise<GeneratedList | undefined> =>
  entities.ShoppingList.parseDocument(url, body, contentType);
