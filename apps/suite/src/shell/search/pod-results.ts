// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { SearchResult as SdkResult, SearchPage } from "@jeswr/suite-sdk/search";
import { resolveSuiteResource } from "@jeswr/suite-sdk/shared";
import type { AppSlug } from "@jeswr/suite-ui";
import { encodeContactRef } from "../../apps/contacts/state/data";
import { appItemPage } from "../../lib/app-item";
import { inLeftOutApp } from "../../lib/left-out-apps";
import { encodeRef } from "../../lib/refs";
import type { SearchResponse, SearchResult } from "../lib/search-results";

/** A search row; the suite's own index knows every type of an item, a search service one. */
export type PodResult = SdkResult & { readonly types?: readonly string[]; readonly due?: Date };
/** The account whose storage was searched. */
export interface ResultAccount {
  readonly storageUrl: string;
  readonly webId?: string;
}

/** Apps whose items `resolveSuiteResource` recognises by type. The others go by their folder. */
const TYPED_APPS = new Set(["calendar", "contacts", "docs", "drive", "music", "notes", "tasks"]);

/** The page for an item that an app keeps in its own folder of the pod. */
function appItem(iri: string, storageUrl: string): Partial<SearchResult> | undefined {
  const page = appItemPage(iri, storageUrl);
  if (!page) return undefined;
  if (page.app === "sheets" || page.app === "slides" || page.app === "forms")
    return { ...page, type: "document" };
  return page.app === "photos" && page.href.startsWith("/photos/p/")
    ? { ...page, type: "file" }
    : page;
}

/** "My Drive / Work": the folders between the storage and a file. */
function folderName(parent: string, storageUrl: string): string {
  return parent
    .slice(storageUrl.length)
    .split("/")
    .filter(Boolean)
    .map((segment, index) => {
      if (!index && segment === "drive") return "My Drive";
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join(" / ");
}

/** RDF subjects retain their identity; document editors receive the containing document. */
export function podSearchResult(result: PodResult, account?: ResultAccount): SearchResult {
  const rdfTypes = result.types ?? (result.type ? [result.type] : []);
  const { app, group, href } = resolveSuiteResource(
    {
      url: result.url,
      parent: result.parent,
      ...(rdfTypes.length ? { rdfTypes } : {}),
      ...(result.contentType ? { contentType: result.contentType } : {}),
    },
    // Only RDF types choose the app: untyped files keep Drive scope and containers stay folders.
    { encodeRef, encodeContactRef, hints: false },
  );
  const row: SearchResult = {
    id: result.url,
    title: result.title,
    href,
    type: group,
    app,
    parent: result.parent,
    ...(result.modified ? { modified: result.modified } : {}),
    ...(result.due ? { due: result.due } : {}),
  };
  if (!account || !result.url.startsWith(account.storageUrl)) return row;
  const { parent, ...known } = row;
  const owned = account.webId ? { ...known, owner: account.webId } : known;
  const described =
    result.url.includes("#") || rdfTypes.some((type) => !/\/ns\/(?:ldp#|iana\/)/u.test(type));
  if (!described) {
    const folder = folderName(parent as string, account.storageUrl);
    return folder ? { ...owned, parent: folder } : owned;
  }
  const item = appItem(result.url, account.storageUrl);
  return {
    ...owned,
    // A card's words are its number, its notes and its code, which Wallet itself shows only when
    // asked.
    ...(result.snippet && item?.app !== "wallet" ? { detail: result.snippet } : {}),
    // Contacts opens the people in its own address book; it can look others up by name.
    ...(app === "contacts" && href === "/contacts"
      ? { href: `/contacts?${new URLSearchParams({ q: result.title })}` }
      : {}),
    ...(item && (app === "drive" || !TYPED_APPS.has(item.app as string)) ? item : {}),
  };
}

export function podSearchResponse(
  page: Omit<SearchPage, "results"> & { readonly results: readonly PodResult[] },
  scope?: AppSlug,
  account?: ResultAccount,
): SearchResponse {
  // A pod's own search service also looks in the folders of apps this build leaves out.
  const hasPage = ({ url }: PodResult) =>
    !account ||
    !url.startsWith(account.storageUrl) ||
    !inLeftOutApp(url.slice(account.storageUrl.length));
  return {
    results: page.results
      .filter(hasPage)
      .map((result) => podSearchResult(result, account))
      .filter((result) => !scope || result.app === scope),
    source: page.source,
    serverSearch: page.source === "server",
  };
}
