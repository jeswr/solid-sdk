// AUTHORED-BY Claude Opus 5.6
/** A short list most households recognise, for a person who doesn't want to start from nothing. */
import type { Category } from "../model";
import { saveCategories } from "./categories";
import { type MoneyClient, storeOf } from "./container";

const STARTER: readonly (readonly [string, readonly string[]])[] = [
  ["Income", ["Salary", "Other income"]],
  ["Bills", ["Rent or mortgage", "Council tax", "Energy and water", "Phone and internet"]],
  ["Food", ["Groceries", "Eating out"]],
  ["Transport", []],
  ["Shopping", []],
  ["Subscriptions", []],
  ["Health", []],
  ["Fun", []],
  ["Travel", []],
  ["Gifts", []],
];
export const newCategoryId = (client: MoneyClient) =>
  `${storeOf(client).resolve("categories.ttl")}#${crypto.randomUUID()}`;

export function starterCategories(client: MoneyClient): Category[] {
  return STARTER.flatMap(([label, children]) => {
    const parent = newCategoryId(client);
    return [
      { id: parent, label },
      ...children.map((child) => ({ id: newCategoryId(client), label: child, parent })),
    ];
  });
}
/** Saves them, unless there are categories by now: those are the person's own. */
export const saveStarterCategories = (client: MoneyClient, starter: readonly Category[]) =>
  saveCategories(client, (current) => (current.length ? current : starter));
