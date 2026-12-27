// AUTHORED-BY GPT-6.3 Astra
"use client";

import {
  type Catalog,
  createI18n,
  type I18nOptions,
  type Locale,
  type PartialCatalog,
} from "@jeswr/suite-i18n";
import { useLocale } from "@jeswr/suite-i18n/react";
import { useMemo } from "react";

/** Route-specific copy stays out of the catalog downloaded by every app. */
export type PageCatalogs<C extends Catalog> = Readonly<
  Record<Exclude<Locale, "en">, Required<PartialCatalog<C>>>
>;

export function usePageText<C extends Catalog>(
  messages: Pick<I18nOptions<C>, "english" | "catalogs">,
) {
  const locale = useLocale();
  return useMemo(() => createI18n({ ...messages, locale }).t, [messages, locale]);
}
