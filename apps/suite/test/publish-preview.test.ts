// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { ACCENTS, type PageData, type SiteData, type StoredPage } from "@jeswr/solid-publish";
import { describe, expect, it } from "vitest";
import {
  fitted,
  isOwnPicture,
  ownPictures,
  pictureProblem,
  withPictures,
} from "../src/apps/publish/lib/pictures";
import { EXAMPLE, previewHtml, previewPages, previewTarget } from "../src/apps/publish/lib/preview";

const at = new Date("2026-11-10T10:00:00Z");
const site: SiteData = {
  name: "Notes",
  description: "",
  author: "Robin Fiction",
  theme: "paper",
  inLanguage: "en-GB",
  created: at,
  modified: at,
};
const root = "https://pod.example/public/sites/notes/";
const siteUrl = "https://pod.example/publish/notes/site.ttl";
const picture = "https://pod.example/publish/notes/images/one.png";
const page = (slug: string, fields: Partial<PageData> = {}): StoredPage => ({
  url: `https://pod.example/publish/notes/pages/${slug}.ttl`,
  etag: "1",
  data: {
    title: slug,
    slug,
    body: "",
    summary: "",
    kind: "post",
    status: "published",
    published: at,
    position: 0,
    modified: at,
    ...fields,
  },
});
const draft = (slug: string) => {
  const made = page(slug, { status: "draft" });
  delete made.data.published;
  return made;
};
const slugs = (pages: PageData[]) => pages.map((entry) => entry.slug);

describe("the preview", () => {
  it("shows only what is public, plus the page being written", () => {
    const pages = [page("live"), draft("secret"), draft("open")];
    expect(slugs(previewPages(pages))).toEqual(["live"]);
    const open = pages[2] as StoredPage;
    const shown = previewPages(pages, { url: open.url, data: { ...open.data, title: "Now" } });
    expect(slugs(shown)).toEqual(["live", "open"]);
    expect(shown[1]).toMatchObject({ title: "Now", status: "published", published: at });
    const live = pages[0] as StoredPage;
    expect(
      previewPages(pages, { url: live.url, data: { ...live.data, title: "Edited" } }),
    ).toMatchObject([{ slug: "live", title: "Edited" }]);
  });
  it("shows a site that has nothing public yet with its drafts, or an example", () => {
    expect(slugs(previewPages([draft("a"), draft("b")]))).toEqual(["a", "b"]);
    expect(previewPages([])).toBe(EXAMPLE);
  });
  it("makes the same pages as publishing does", () => {
    const pages = previewPages([page("live")]);
    expect(previewHtml(site, root, pages)).toContain("<h1>");
    expect(previewHtml(site, root, pages, "live")).toContain("<article");
    expect(previewHtml(site, root, pages, "gone")).toBe(previewHtml(site, root, pages));
  });
  it("knows where each link leads without following it", () => {
    const to = (href: string) => previewTarget(href, root);
    expect(to(`${root}index.html`)).toEqual({ kind: "front" });
    expect(to(root)).toEqual({ kind: "front" });
    expect(to(`${root}live/index.html`)).toEqual({ kind: "page", slug: "live" });
    expect(to(`${root}live/`)).toEqual({ kind: "page", slug: "live" });
    expect(to(`${root}feed.xml`)).toEqual({ kind: "none" });
    expect(to("#content")).toEqual({ kind: "place", id: "content" });
    expect(to("https://example.org/x")).toEqual({ kind: "away", url: "https://example.org/x" });
    expect(to("mailto:a@example.org")).toEqual({ kind: "away", url: "mailto:a@example.org" });
    expect(to("javascript:alert(1)")).toEqual({ kind: "none" });
    expect(to("http://[")).toEqual({ kind: "none" });
  });
});
describe("pictures", () => {
  it("accepts photographs and refuses anything that could run or never load", () => {
    const file = (type: string, size = 10) => pictureProblem({ name: "a", type, size });
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"])
      expect(file(type)).toBeUndefined();
    expect(file("image/svg+xml")).toMatch(/can't be used/);
    expect(file("text/html")).toMatch(/can't be used/);
    expect(file("image/png", 50 * 1024 * 1024)).toMatch(/too large/);
  });
  it("shrinks large pictures without stretching them", () => {
    expect(fitted(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(fitted(640, 480)).toEqual({ width: 640, height: 480 });
    expect(fitted(1, 9000)).toEqual({ width: 1, height: 2000 });
  });
  it("puts private pictures into a preview, so nothing is asked for without signing in", () => {
    const html = `<img src="${picture}"><img src="${picture}"><img src="https://b.example/x.png">`;
    expect(ownPictures(html, siteUrl)).toEqual([picture]);
    expect(ownPictures("none", siteUrl)).toEqual([]);
    expect(isOwnPicture(picture, siteUrl)).toBe(true);
    expect(isOwnPicture("https://b.example/x.png", siteUrl)).toBe(false);
    const ready = withPictures(html, siteUrl, new Map([[picture, 'data:image/png;base64,"']]));
    expect(ready.match(/data:image\/png;base64,&quot;/g)).toHaveLength(2);
    const waiting = withPictures(html, siteUrl, new Map());
    expect(waiting).not.toContain(picture);
    expect(waiting).toContain("data:image/gif");
  });
});

it("reads pictures only at direct raster file addresses in this site", () => {
  const root = new URL("images/", siteUrl).href;
  const refused = [
    "..",
    ".acl",
    "../other.png",
    "%2e%2e/card.png",
    "folder/one.png",
    "one.png/other",
    "one.html",
    "one.png?next=two.png",
    "one.jpg%2fmore",
  ];
  for (const name of refused) expect(isOwnPicture(root + name, siteUrl)).toBe(false);
  expect(ownPictures(refused.map((name) => root + name).join(" "), siteUrl)).toEqual([]);
});

it("keeps the chosen accent and footer in page previews", () => {
  const look = {
    accent: "green" as const,
    modified: at,
    footerLinks: "[About](https://example.org/)",
  };
  const html = previewHtml({ ...site, look }, root, [page("one").data], "one");
  expect(html).toContain(`--accent:${ACCENTS.green[0]}`);
  expect(html).toContain('href="https://example.org/"');
});
