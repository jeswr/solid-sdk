// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** The site as readers would see it, made from what is on this device. */
import {
  isSlug,
  type LookData,
  type PageData,
  renderIndex,
  renderPage,
  type SiteData,
  type StoredPage,
} from "@jeswr/solid-publish";
import { working } from "./editor";

const asPublished = (page: PageData): PageData => ({
  ...page,
  status: "published",
  published: page.published ?? page.modified,
});
/**
 * What readers would see with `open` published as it is written now. A site with nothing
 * published yet is shown with its drafts, and an empty one with an example.
 */
export function previewPages(
  pages: readonly StoredPage[],
  open?: { url: string; data: PageData },
): PageData[] {
  const listed = pages
    .filter((page) => page.data.status === "published" && page.url !== open?.url)
    .map((page) => page.data);
  if (open) return [...listed, asPublished(open.data)];
  if (listed.length) return listed;
  return pages.length ? pages.map((page) => asPublished(working(page))) : EXAMPLE;
}
export function previewHtml(
  { look, ...data }: SiteData & { look?: LookData | undefined },
  publicUrl: string,
  pages: readonly PageData[],
  slug?: string,
): string {
  const site = { ...data, publicUrl, ...(look && { look }) };
  const page = slug === undefined ? undefined : pages.find((entry) => entry.slug === slug);
  return page ? renderPage(site, page, pages) : renderIndex(site, pages, pages);
}
export type PreviewTarget =
  | { kind: "front" }
  | { kind: "page"; slug: string }
  | { kind: "place"; id: string }
  | { kind: "away"; url: string }
  | { kind: "none" };
/** Where a link inside the preview leads. Nothing in a preview navigates by itself. */
export function previewTarget(href: string, publicUrl: string): PreviewTarget {
  if (href.startsWith("#")) return { kind: "place", id: href.slice(1) };
  let url: URL;
  try {
    url = new URL(href, publicUrl);
  } catch {
    return { kind: "none" };
  }
  if (url.href.startsWith(publicUrl)) {
    const path = url.pathname.slice(new URL(publicUrl).pathname.length);
    if (path === "" || path === "index.html") return { kind: "front" };
    const slug = path.replace(/\/(?:index\.html)?$/, "");
    return isSlug(slug) ? { kind: "page", slug } : { kind: "none" };
  }
  return /^(?:https?|mailto|tel):$/.test(url.protocol)
    ? { kind: "away", url: url.href }
    : { kind: "none" };
}

const at = new Date("2026-06-14T09:00:00Z");
const example = (slug: string, title: string, summary: string, days: number): PageData => ({
  slug,
  title,
  summary,
  body: summary,
  kind: "post",
  status: "published",
  position: days,
  modified: at,
  published: new Date(at.getTime() - days * 86_400_000),
});
/** Stands in for a site's own writing until there is some. */
export const EXAMPLE: PageData[] = [
  example("a-first-post", "Your first post", "A few words about where it starts.", 0),
  example("another-post", "Something you noticed", "Small things are worth writing down.", 6),
  {
    ...example("about", "About", "Who you are, and what this is.", 9),
    kind: "page",
  },
];
