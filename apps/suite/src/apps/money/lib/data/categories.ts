// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import {
  type Category,
  categoryTree,
  isTransactionWritable,
  MoneyDocument,
  putCategories,
  type Transaction,
  V,
} from "@jeswr/solid-money";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { assertIncomeKept, withIncomeStated } from "./budget";
import { type MoneyClient, storeOf } from "./container";
import { allTransactions, bulkCategorise, documentOf } from "./ledger";
import { reconcileMutation } from "./mutations";
import type { MovedTransaction } from "./refiled";
export async function loadCategories(client: MoneyClient) {
  try {
    const result = await fetchRdf(storeOf(client).resolve("categories.ttl"), {
      fetch: refuseRedirects(client.fetch),
    });
    const upgraded = [...result.dataset].some(
      (q) =>
        q.object.value === `${NS.POD_MONEY}Category` ||
        q.predicate.value === `${NS.POD_MONEY}parent`,
    );
    const categories = new MoneyDocument(result.dataset).categories();
    return { categories, upgraded };
  } catch (error) {
    if (error instanceof RdfFetchError && error.status === 404)
      return { categories: [], upgraded: false };
    throw error;
  }
}
/** Read/validate before touching any shards. Keep unrelated RDF on category saves. */
export async function saveCategories(
  client: MoneyClient,
  change: (categories: Category[]) => readonly Category[],
  createOnly = false,
) {
  const store = storeOf(client);
  const loaded = await store.read("categories.ttl");
  if (createOnly && loaded.exists) return;
  const before = loaded.document.categories();
  const categories = withIncomeStated(before, change([...before]));
  categoryTree(categories);
  await writeCategories(client, loaded, categories);
}
async function writeCategories(
  client: MoneyClient,
  loaded: Awaited<ReturnType<ReturnType<typeof storeOf>["read"]>>,
  categories: readonly Category[],
) {
  await reconcileMutation(
    loaded,
    (value) => {
      const current = value.document.categories();
      return (
        current.length === categories.length &&
        categories.every((category) =>
          current.some(
            (saved) =>
              saved.id === category.id &&
              saved.label === category.label &&
              saved.parent === category.parent &&
              (category.income === undefined || saved.income === category.income),
          ),
        )
      );
    },
    async () => {
      for (const old of loaded.document.categories()) {
        const gone = !categories.some((category) => category.id === old.id);
        for (const predicate of [V.type, V.label, V.parent, ...(gone ? [V.concept] : [])]) {
          for (const quad of [
            ...loaded.document.dataset.match(
              DataFactory.namedNode(old.id),
              DataFactory.namedNode(predicate),
            ),
          ]) {
            // What another app says about it, by a type or concept of its own, stays.
            if (
              ![V.type, V.concept].includes(predicate as typeof V.type) ||
              [V.categoryClass, V.income, V.expense].includes(
                quad.object.value as typeof V.categoryClass,
              )
            )
              loaded.document.dataset.delete(quad);
          }
        }
      }
      putCategories(loaded.document, categories);
      await storeOf(client).write(loaded.url, loaded.document, loaded.condition);
    },
    () => storeOf(client).read(loaded.url),
    // Explicit saves also persist the model's in-memory legacy vocabulary migration.
    false,
  );
}
/** A listed record that also carries the categories its unreadable category or parts name. */
export type CategoryLinked = Transaction & { readonly categoryLinks?: readonly string[] };
/**
 * Lists a record with every category IRI it names when its category link is unreadable (for
 * example two `pm:category` values): it lists as uncategorised but still uses each of them. So
 * do parts that don't add up, some of which can't be listed.
 */
export function withCategoryLinks(document: MoneyDocument, row: Transaction): CategoryLinked {
  const named = [
    ...(row.unreadableLinks?.includes("category") ? document.linkIris(row.id, "category") : []),
    ...(row.brokenParts
      ? document.partNodes(row.id).flatMap((part) => document.linkIris(part, "category"))
      : []),
  ];
  return named.length ? { ...row, categoryLinks: named } : row;
}
/** True when the record or one of its parts files under the category, or names it unreadably. */
export function usesCategory(row: CategoryLinked, id: string): boolean {
  return (
    row.category === id ||
    Boolean(row.parts?.some((part) => part.category === id)) ||
    Boolean(row.categoryLinks?.includes(id))
  );
}
export const CATEGORY_IN_UNREADABLE_RECORD =
  "A transaction that uses this category holds links Money can't read. Repair it in the pod first.";
export const CATEGORY_IN_USE = "This category is in use. Choose a replacement category.";
/** Everything filed under the category, or an error when some of it can't be filed elsewhere. */
export async function assertCategoryMovable(client: MoneyClient, id: string) {
  const store = storeOf(client);
  const rows: CategoryLinked[] = [];
  for (const row of await allTransactions(client))
    rows.push(
      row.brokenParts
        ? withCategoryLinks((await store.read(documentOf(row.id))).document, row)
        : row,
    );
  const affected = rows.filter((row) => usesCategory(row, id));
  // A record using this category that Money can't rewrite, or whose category link is
  // unreadable but still names it, would either block the re-file with a selection
  // message or be left pointing at a deleted category (int6 money F1).
  if (affected.some((row) => !isTransactionWritable(row)))
    throw new Error(CATEGORY_IN_UNREADABLE_RECORD);
  for (const row of rows.filter((row) => row.unreadableLinks?.includes("category"))) {
    const { document } = await store.read(row.id.slice(0, row.id.indexOf("#")));
    if (document.linkIris(row.id, "category").includes(id))
      throw new Error(CATEGORY_IN_UNREADABLE_RECORD);
  }
  return affected;
}
export async function deleteCategory(
  client: MoneyClient,
  id: string,
  replacement?: string,
  moving?: (moved: MovedTransaction) => void,
) {
  const loaded = await storeOf(client).read("categories.ttl");
  const categories = loaded.document.categories();
  await reconcileMutation(
    categories,
    (current) => !current.some((category) => category.id === id),
    async () => {
      if (
        replacement === id ||
        (replacement !== undefined && !categories.some((c) => c.id === replacement))
      )
        throw new Error("Choose another category");
      assertIncomeKept(categories, id);
      const affected = await assertCategoryMovable(client, id);
      if (affected.length && !replacement) throw new Error(CATEGORY_IN_USE);
      const next = categories
        .filter((c) => c.id !== id)
        .map((c) =>
          c.parent === id ? reparent(c, categories.find((old) => old.id === id)?.parent) : c,
        );
      categoryTree(next);
      if (affected.length)
        await bulkCategorise(
          client,
          affected.map((row) => row.id),
          replacement,
          id,
          moving,
        );
      await writeCategories(client, loaded, withIncomeStated(categories, next));
    },
    async () => (await storeOf(client).read("categories.ttl")).document.categories(),
  );
}

export function reparent(category: Category, parent: string | undefined): Category {
  const result = { ...category };
  if (parent === undefined) delete result.parent;
  else result.parent = parent;
  return result;
}

/** Deleted or unknown category references remain editable as Uncategorised. */
export function resolveCategory(id: string | undefined, categories: readonly Category[]) {
  return categories.some((category) => category.id === id) ? id : undefined;
}
