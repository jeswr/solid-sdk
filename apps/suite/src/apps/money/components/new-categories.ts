// AUTHORED-BY Claude Opus 5.6
import { useMemo } from "react";
import { withIncomeStated } from "../lib/data/budget";
import { saveCategories } from "../lib/data/categories";
import {
  newCategoryId,
  saveStarterCategories,
  starterCategories,
} from "../lib/data/starter-categories";
import { useMoney } from "../state/money-context";

/** Making categories where they are needed, rather than only on the Categories page. */
export function useNewCategories() {
  const { mutate, session } = useMoney();
  return useMemo(
    () => ({
      /** Resolves with the new category's id, or nothing when it wasn't saved. */
      create: async (label: string) => {
        const category = { id: newCategoryId(session), label: label.trim() };
        const saved = await mutate(
          () => saveCategories(session, (current) => [...current, category]),
          (snapshot) => ({
            ...snapshot,
            categories: withIncomeStated(snapshot.categories, [...snapshot.categories, category]),
          }),
        );
        return saved ? category.id : undefined;
      },
      addStarter: () => {
        const starter = starterCategories(session);
        return mutate(
          () => saveStarterCategories(session, starter),
          (snapshot) =>
            snapshot.categories.length ? snapshot : { ...snapshot, categories: starter },
        );
      },
    }),
    [mutate, session],
  );
}
