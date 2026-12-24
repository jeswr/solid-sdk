// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { SearchResult as SdkResult, SearchPage } from "@jeswr/suite-sdk/search";
import { resolveSuiteResource } from "@jeswr/suite-sdk/shared";
import { type AppSlug, suiteApps } from "@jeswr/suite-ui";
import { encodeContactRef } from "../../apps/contacts/state/data";
import { deckHref } from "../../apps/slides/lib/deck-link";
import { encodeRef } from "../../lib/refs";
import type { SearchResponse, SearchResult } from "../lib/search-results";

/** A search row; the suite's own index knows every type of an item, a search service one. */
export type PodResult = SdkResult & { readonly types?: readonly string[] };
/** The account whose storage was searched. */
export interface ResultAccount {
  readonly storageUrl: string;
  readonly webId?: string;
}

/** Apps whose items `resolveSuiteResource` recognises by type. The others go by their folder. */
const TYPED_APPS = new Set(["calendar", "contacts", "docs", "drive", "music", "notes", "tasks"]);
const appBySlug = new Map<string, AppSlug>(suiteApps.map(({ slug }) => [slug, slug]));

/** The page for an item that an app keeps in its own folder of the pod. */
function appItem(iri: string, storageUrl: string): Partial<SearchResult> | undefined {
  const url = iri.split("#")[0] as string;
  const [folder = "", section, item] = url.slice(storageUrl.length).split("/");
  const app = appBySlug.get(folder);
  if (!app || app === "drive" || !section) return undefined;
  const page = { app, href: `/${app}` };
  switch (app) {
    case "chat":
      return section === "rooms" && item
        ? { ...page, href: `/chat/r/${encodeRef(new URL(".", url).href)}` }
        : page;
    case "mail":
      return item === "threads" ? { ...page, href: `/mail/t/${encodeRef(iri)}` } : page;
    case "money":
      return section === "accounts" ? { ...page, href: `/money/a/${encodeRef(iri)}` } : page;
    case "photos":
      return section === "albums"
        ? { ...page, href: `/photos/a/${encodeRef(url)}` }
        : { ...page, type: "file", href: `/photos/p/${encodeRef(iri)}` };
    // Both apps open at their own list when they can't read the item's address.
    case "places":
      return section === "places" && item
        ? {
            ...page,
            href: `/places?${new URLSearchParams({ place: item.replace(/\.ttl$/u, "") })}`,
          }
        : page;
    case "recipes":
      return item ? page : { ...page, href: `/recipes?recipe=${encodeRef(url)}` };
    case "sheets": {
      // A workbook is its folder; links and mentions use the folder's address.
      const workbook = new URL(`${folder}/${section}/`, storageUrl).href;
      return {
        ...page,
        type: "document",
        id: workbook,
        href: `/sheets/s/${encodeRef(workbook)}`,
      };
    }
    case "slides":
      return { ...page, type: "document", href: deckHref(url) };
    default:
      return page;
  }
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
    ...(result.snippet ? { detail: result.snippet } : {}),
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
  return {
    results: page.results
      .map((result) => podSearchResult(result, account))
      .filter((result) => !scope || result.app === scope),
    source: page.source,
    serverSearch: page.source === "server",
  };
}
