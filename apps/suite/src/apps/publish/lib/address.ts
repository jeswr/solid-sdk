// AUTHORED-BY Claude Opus 5.6
/** The open site and page, as the address bar names them, so reload, Back and a link all work. */
import { isSlug, type PageData } from "@jeswr/solid-publish";

export interface PublishPlace {
  site?: string;
  page?: string;
  /** A page that is open but has nothing in it yet, so nothing is stored for it. */
  fresh?: PageData["kind"];
  /** Not a site: what was deleted. */
  view?: "trash";
}
/** The short name of a stored site or page: the part of its address that tells it apart. */
export const siteKeyOf = (url: string) => new URL("./", url).pathname.split("/").at(-2) as string;
export const pageIdOf = (url: string) => url.slice(url.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
export const siteUrlFor = (root: string, key: string) =>
  new URL(`publish/${key}/site.ttl`, root).href;
export const pageUrlFor = (siteUrl: string, id: string) => new URL(`pages/${id}.ttl`, siteUrl).href;

/** Only names Publish itself could have given are followed. */
export function readPlace(query: { get(name: string): string | null }): PublishPlace {
  const site = query.get("site");
  if (!site || !isSlug(site)) return query.get("view") === "trash" ? { view: "trash" } : {};
  const page = query.get("page");
  if (!page || !isSlug(page)) return { site };
  const fresh = query.get("new");
  return { site, page, ...(fresh === "post" || fresh === "page" ? { fresh } : {}) };
}
export function placeHref({ site, page, fresh, view }: PublishPlace): string {
  if (!site) return view ? `/publish?view=${view}` : "/publish";
  const query = new URLSearchParams({ site });
  if (page) {
    query.set("page", page);
    if (fresh) query.set("new", fresh);
  }
  return `/publish?${query}`;
}
