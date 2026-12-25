// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { isOwnPodIri } from "@jeswr/suite-sdk/pod-scoped-fetch";
import type { AppSlug } from "@jeswr/suite-ui";
import { primarySubject } from "@/apps/home/lib/model/rdf";
import { recentHref } from "@/shell/lib/recent-items";
import { appForPath } from "@/shell/lib/registry";
import { appItemPage } from "./app-item";
import { decodeRef } from "./refs";
import type { PodSession } from "./session/pod-session";

/** An address of the suite, pasted into one of its apps. */
export interface SuiteLink {
  app: AppSlug;
  /** The page, without this site's own origin. */
  href: string;
  /** The app's name, until `nameSuiteLink` has read the item's. */
  title: string;
  /** The item's address in a pod, when the page shows one. */
  iri?: string;
}

function decoded(value: string): string | undefined {
  try {
    return decodeRef(value);
  } catch {
    return undefined;
  }
}
/** The item a page's address names: whole, as a reference, or by its file name in the app's folder. */
function itemOf(url: URL, app: AppSlug, storageUrl: string): string | undefined {
  for (const segment of url.pathname.split("/").slice(2).reverse()) {
    const iri = decoded(segment);
    if (iri) return iri;
  }
  const page = recentHref(url.pathname, url.search);
  for (const value of new URLSearchParams(page.split("?")[1]).values()) {
    if (/^https?:\/\//.test(value)) return value;
    const iri = decoded(value);
    if (iri) return iri;
    const found = [value, `${value}.ttl`, `${value}/site.ttl`, `${app}/${value}.ttl`]
      .map((path) => `${storageUrl}${app}/${path}`)
      .find((candidate) => appItemPage(candidate, storageUrl)?.href === page);
    if (found) return found;
  }
  return undefined;
}

/** What a pasted address opens in this suite; undefined for any other address. */
export function suiteLink(
  pasted: string,
  storageUrl: string,
  origin = window.location.origin,
): SuiteLink | undefined {
  const text = pasted.trim();
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  const app = url.origin === origin ? appForPath(url.pathname) : undefined;
  if (!app) return undefined;
  const iri = itemOf(url, app.slug, storageUrl);
  return {
    app: app.slug,
    href: `${url.pathname}${url.search}${url.hash}`,
    title: app.name,
    ...(iri ? { iri } : {}),
  };
}

/**
 * The link with its item's own title. Only the signed-in pod is asked, so pasting an address never
 * tells another server; a title that can't be read leaves the app's name.
 */
export async function nameSuiteLink(
  link: SuiteLink,
  { fetch, storageUrl }: Pick<PodSession, "fetch" | "storageUrl">,
): Promise<SuiteLink> {
  const iri = link.iri?.split("#")[0];
  if (!iri || !isOwnPodIri(iri, storageUrl)) return link;
  // A spreadsheet and a chat room are folders, named by their first file.
  const url = iri.endsWith("/") ? `${iri}index.ttl` : iri;
  try {
    const { dataset } = await fetchRdf(url, {
      fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
      maxBytes: 256 * 1024,
    });
    const title = primarySubject(dataset, url)?.name?.trim();
    return title ? { ...link, title } : link;
  } catch {
    return link;
  }
}
