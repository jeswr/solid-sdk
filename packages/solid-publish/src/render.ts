// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { Marked, type Tokens } from "marked";
import sanitizeHtml from "sanitize-html";
import { footerLinks, type LookData } from "./look.js";
import type { PageData, SiteData } from "./model.js";
import { assertSlug } from "./slugs.js";
import { INITIAL_COLOURS, themeStyle } from "./themes.js";

// A private parser: extensions registered on marked's shared one must not change this output.
const marked = new Marked({
  renderer: {
    // A picture on a line of its own is a figure, and its Markdown title is the caption. Several in
    // one paragraph stand side by side.
    paragraph(token: Tokens.Paragraph) {
      const parts = token.tokens.filter(
        (part) => part.type !== "br" && (part.type !== "text" || part.raw.trim()),
      );
      if (!parts.length || parts.some((part) => part.type !== "image")) return false;
      const images = parts as Tokens.Image[];
      const beside = images.length > 1;
      const figures = images
        .map((image) => {
          const picture = this.parser.parseInline([{ ...image, title: null }]);
          // Pictures side by side are cut to one height, so each opens to be seen whole.
          const address = /^<img src="([^"]*)"/.exec(picture)?.[1];
          const shown =
            beside && address
              ? `<a data-picture href="${address}" title="Open the whole picture">${picture}</a>`
              : picture;
          return `<figure>${shown}${image.title ? `<figcaption>${escapeOnce(image.title)}</figcaption>` : ""}</figure>`;
        })
        .join("");
      // Four look better as two and two than as three and one.
      return beside
        ? `<div class="row${images.length === 4 ? " pairs" : ""}">${figures}</div>\n`
        : `${figures}\n`;
    },
    // Form controls are never published, so a checklist keeps its state as text.
    checkbox: ({ checked }) => (checked ? "\u2611 " : "\u2610 "),
  },
});

export type RenderSite = SiteData & { publicUrl: string; look?: LookData };
/**
 * No scripts, frames, forms or fonts. Pictures come from the site itself (`data:` is the tab
 * icon); any other website is allowed only when this very page shows a picture from it.
 */
function policy(pictures: readonly string[] = []): string {
  return `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src ${["'self'", "data:", ...pictures].join(" ")}; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'`;
}
export const CSP = policy();

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ] as string,
  );
}
/** For words that Markdown may have written with entities already. */
const escapeOnce = (value: string) =>
  escapeHtml(value).replace(/&amp;(?=(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]*);)/gi, "&");
export function escapeXml(value: string): string {
  return escapeHtml(
    [...value]
      .filter((c) => {
        const n = c.codePointAt(0) as number;
        return (
          n === 9 ||
          n === 10 ||
          n === 13 ||
          (n >= 32 && n <= 0xd7ff) ||
          (n >= 0xe000 && n <= 0xfffd) ||
          (n >= 0x10000 && n <= 0x10ffff)
        );
      })
      .join(""),
  );
}
/** In saved Markdown a button is still a portable link. The marker is never a tooltip. */
const BUTTON = "{.button}";
export function linkPresentation(title: string | null | undefined) {
  const button = title === BUTTON || !!title?.startsWith(`${BUTTON} `);
  return { button, title: button ? (title as string).slice(BUTTON.length + 1) : (title ?? "") };
}
export function linkTitle(button: boolean, title: string): string | null {
  return button ? (title ? `${BUTTON} ${title}` : BUTTON) : title || null;
}
/** Refuse protocol-relative references, backslashes, credentials and hidden schemes. */
export function safeContentUrl(value: string, image = false): string | undefined {
  if (!value || /[\s\p{Cc}\\]/u.test(value) || value.startsWith("//")) return undefined;
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value)?.[1]?.toLowerCase();
  if (!scheme) return value;
  if (scheme === "mailto" && !image) return value;
  if (image && scheme === "http") return undefined;
  if (scheme !== "http" && scheme !== "https") return undefined;
  try {
    const url = new URL(value);
    return !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}
function baseUrl(site: RenderSite): string {
  const safe = safeContentUrl(site.publicUrl);
  if (!safe || !/^https?:\/\//.test(safe))
    throw new TypeError("A public HTTP(S) site URL is required.");
  const base = new URL(safe);
  if (base.search || base.hash || !base.pathname.endsWith("/"))
    throw new TypeError("The public site URL must be a container.");
  return base.href;
}
export function pageUrl(site: RenderSite, page: Pick<PageData, "slug">): string {
  assertSlug(page.slug);
  return new URL(`${page.slug}/index.html`, baseUrl(site)).href;
}
/** A picture's address: HTTPS anywhere, or whatever protocol the site itself is served over. */
function pictureUrl(value: string | undefined, publicUrl: string): string | undefined {
  if (value === undefined || /[\s\p{Cc}\\]/u.test(value) || value.startsWith("//"))
    return undefined;
  const own = new URL(publicUrl).origin;
  try {
    const url = new URL(value, publicUrl);
    if (!value || url.username || url.password) return undefined;
    return url.origin === own || url.protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}
/** Which column its Markdown lined a cell up with; nothing else about a cell is kept. */
const aligned = (_tag: string, { align, scope }: Record<string, string>) => ({
  ...(scope ? { scope } : {}),
  ...(align === "center" || align === "right" ? { align } : {}),
});
/** `from`: write relative addresses out in full, for text shown at another address than its own. */
export function renderMarkdown(
  markdown: string,
  publicUrl: string,
  { from }: { from?: string } = {},
): string {
  const placed = (address: string) =>
    from && !address.startsWith("#") ? new URL(address, from).href : address;
  return sanitizeHtml(marked.parse(markdown, { async: false, gfm: true }), {
    allowedTags: [
      "p",
      "br",
      "hr",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "blockquote",
      "ul",
      "ol",
      "li",
      "strong",
      "em",
      "s",
      "del",
      "pre",
      "code",
      "a",
      "img",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "caption",
      "figure",
      "figcaption",
      "div",
    ],
    allowedClasses: { div: ["row", "pairs", "columns"], a: ["button"] },
    allowedAttributes: {
      a: ["href", "title", "rel"],
      img: ["src", "alt", "title", "loading"],
      th: ["scope", "align"],
      td: ["align"],
      ol: ["start"],
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowedSchemesByTag: { img: ["https", "http"] },
    allowProtocolRelative: false,
    transformTags: {
      h1: "h2",
      a: (_tag, attributes) => {
        // The way to a whole picture goes with the picture, when that isn't one to show.
        const href =
          "data-picture" in attributes
            ? pictureUrl(attributes.href, publicUrl)
            : safeContentUrl(attributes.href ?? "");
        const { button, title } = linkPresentation(attributes.title);
        const external = href && new URL(href, publicUrl).origin !== new URL(publicUrl).origin;
        return {
          tagName: "a",
          attribs: {
            ...(href ? { href: placed(href) } : {}),
            ...(title ? { title } : {}),
            ...(href && button ? { class: "button" } : {}),
            ...(external ? { rel: "noopener noreferrer" } : {}),
          },
        };
      },
      img: (_tag, attributes) => {
        const src = pictureUrl(attributes.src, publicUrl);
        return {
          tagName: "img",
          attribs: {
            ...(src ? { src: placed(src) } : {}),
            alt: attributes.alt ?? "",
            loading: "lazy",
          },
        };
      },
      th: (tagName, attributes) => ({ tagName, attribs: aligned(tagName, attributes) }),
      td: (tagName, attributes) => ({ tagName, attribs: aligned(tagName, attributes) }),
    },
  });
}
/** The words of a page without their formatting, for a page that has no summary. */
export function excerpt(markdown: string, length = 160): string {
  const words = sanitizeHtml(marked.parse(markdown, { async: false, gfm: true }), {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replace(/&(lt|gt|amp);/g, (_match, name: "lt" | "gt" | "amp") => ENTITY[name])
    .replace(/\s+/g, " ")
    .trim();
  if (words.length <= length) return words;
  const cut = words.slice(0, length);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > length / 2 ? space : length)}…`;
}
const ENTITY = { lt: "<", gt: ">", amp: "&" } as const;
/** Published pages in menu order. */
function publishedPages(pages: readonly PageData[]): PageData[] {
  return pages
    .filter((p) => p.status === "published")
    .slice()
    .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug));
}
/** Published posts, newest first. */
function publishedPosts(pages: readonly PageData[]): PageData[] {
  return publishedPages(pages)
    .filter((p) => p.kind === "post")
    .sort((a, b) => (b.published?.getTime() ?? 0) - (a.published?.getTime() ?? 0));
}
/**
 * The page that a site opens with: the first in its menu, while it has no posts to list. Such a
 * site is about its pages, and a list of nothing would be the first thing its readers see.
 */
export function homePage(pages: readonly PageData[]): PageData | undefined {
  const [first] = publishedPages(pages);
  return publishedPosts(pages).length ? undefined : first;
}
function dateLine(site: RenderSite, date: Date): string {
  const options = { dateStyle: "long", timeZone: "UTC" } as const;
  let words: string;
  try {
    words = new Intl.DateTimeFormat(site.inLanguage, options).format(date);
  } catch {
    words = new Intl.DateTimeFormat("en-GB", options).format(date);
  }
  return `<time datetime="${escapeHtml(date.toISOString())}">${escapeHtml(words)}</time>`;
}
/** Every tag of the published posts, with its posts; readers get a list once there are two. */
function topics(posts: readonly PageData[]): Map<string, { label: string; posts: PageData[] }> {
  const found = new Map<string, { label: string; posts: PageData[] }>();
  for (const post of posts)
    for (const label of post.keywords ?? []) {
      const entry = found.get(topicId(label)) ?? { label, posts: [] };
      entry.posts.push(post);
      found.set(topicId(label), entry);
    }
  return found.size > 1 ? found : new Map();
}
const topicId = (label: string) =>
  `topic-${encodeURIComponent(label.toLowerCase().replace(/\p{Cs}/gu, ""))}`;
function meta(site: RenderSite, post: PageData, known: ReturnType<typeof topics>): string {
  const index = new URL("index.html", baseUrl(site)).href;
  const tags = (post.keywords ?? [])
    .map((label) =>
      known.has(topicId(label))
        ? `<li><a href="${escapeHtml(`${index}#${topicId(label)}`)}">${escapeHtml(label)}</a></li>`
        : `<li>${escapeHtml(label)}</li>`,
    )
    .join("");
  const date = post.published ? dateLine(site, post.published) : "";
  if (!date && !tags) return "";
  return `<div class="meta">${date}${tags ? `<ul class="tags" aria-label="Topics">${tags}</ul>` : ""}</div>`;
}
/** The picture that stands for a page where its link is shared: its cover, or its first picture. */
function sharedPicture(page: PageData, body: string): string | undefined {
  const [, first] = /<img\b[^>]*? src="([^"]*)"/.exec(body) ?? [];
  return page.image ?? first?.replaceAll("&amp;", "&");
}
interface Shell {
  title: string;
  description: string;
  url: string;
  content: string;
  pages: readonly PageData[];
  image?: string | undefined;
  /** The front page. A list of posts is headed by the site's name, and a page by its own title. */
  front?: { fingerprint?: string | undefined; titled?: boolean };
  article?: PageData;
}
function document(site: RenderSite, shell: Shell): string {
  const e = escapeHtml;
  const base = baseUrl(site);
  const { title, description, url, content, front, article } = shell;
  const home = e(new URL("index.html", base).href);
  const feed = e(new URL("feed.xml", base).href);
  const item = (href: string, label: string, here: boolean) =>
    `<li><a href="${href}"${here ? ' aria-current="page"' : ""}>${e(label)}</a></li>`;
  const opening = homePage(shell.pages);
  const atHome = front !== undefined || (opening !== undefined && pageUrl(site, opening) === url);
  // The front page and the page it shows are one page to a search engine, and one menu item.
  const canonical = atHome ? new URL("index.html", base).href : url;
  const navigation = publishedPages(shell.pages)
    .filter((p) => p.kind === "page" && p.slug !== opening?.slug)
    .map((p) => item(e(pageUrl(site, p)), p.title, pageUrl(site, p) === url))
    .join("");
  const banner = pictureUrl(site.look?.picture, url);
  // A header may appear on every page. It is never a request to a third party.
  const header =
    banner && new URL(banner, url).origin === new URL(url).origin
      ? `<img class="banner" src="${e(banner)}" alt="">`
      : "";
  const links = footerLinks(site.look?.footerLinks)
    .map(
      ({ label, href }) =>
        `<li><a href="${e(href)}" rel="noopener noreferrer">${e(label)}</a></li>`,
    )
    .join("");
  const footer = links ? `<nav aria-label="Footer"><ul>${links}</ul></nav>` : "";
  const picture = pictureUrl(shell.image, url);
  const [back, ink] = INITIAL_COLOURS[site.theme];
  const initial = [...site.name.trim()][0] as string;
  const icon = `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${back}"/><text x="32" y="45" font-family="Georgia,serif" font-size="38" text-anchor="middle" fill="${ink}">${escapeXml(initial.toUpperCase())}</text></svg>`,
  )}`;
  const name = `<a href="${home}">${e(site.name)}</a>`;
  const properties: [string, string][] = [
    ["og:title", title],
    ["og:description", description],
    ["og:type", article ? "article" : "website"],
    ["og:url", canonical],
    ["og:site_name", site.name],
    ["og:locale", site.inLanguage.replace("-", "_")],
  ];
  if (article?.published)
    properties.push(["article:published_time", article.published.toISOString()]);
  for (const label of article?.keywords ?? []) properties.push(["article:tag", label]);
  if (picture) properties.push(["og:image", new URL(picture, url).href]);
  // Only the websites this page really shows pictures from may be contacted by it.
  const own = new URL(url).origin;
  const elsewhere = new Set<string>();
  for (const [, source] of content.matchAll(/<img\b[^>]*? src="([^"]*)"/g)) {
    const { origin } = new URL((source as string).replaceAll("&amp;", "&"), url);
    // A host may legally hold ";", which would end the directive; such a picture is not shown.
    if (origin !== own && /^https:\/\/[\w.:[\]-]+$/.test(origin)) elsewhere.add(origin);
  }
  return `<!doctype html><html lang="${e(site.inLanguage)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${e(policy([...elsewhere]))}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(front ? site.name : `${title} · ${site.name}`)}</title><meta name="description" content="${e(description)}"><meta name="author" content="${e(site.author)}">${properties.map(([property, value]) => `<meta property="${property}" content="${e(value)}">`).join("")}<meta name="twitter:card" content="${picture ? "summary_large_image" : "summary"}">${front?.fingerprint ? `<meta name="${FINGERPRINT}" content="${e(front.fingerprint)}">` : ""}<link rel="canonical" href="${e(canonical)}"><link rel="icon" href="${e(icon)}"><link rel="alternate" type="application/rss+xml" title="${e(site.name)}" href="${feed}"><style>${themeStyle(site.theme, site.look?.accent)}</style></head><body class="${site.theme}"><a class="skip" href="#content">Skip to content</a><header>${header}${front && !front.titled ? `<h1>${name}</h1>` : `<p class="name">${name}</p>`}${site.description ? `<p>${e(site.description)}</p>` : ""}<nav aria-label="Site navigation"><ul>${item(home, "Home", atHome)}${navigation}</ul></nav></header><main id="content" tabindex="-1">${content}</main><footer><p>Written by ${e(site.author)}</p>${opening ? "" : `<a href="${feed}">RSS feed</a>`}${footer}</footer></body></html>`;
}
function pictureTag(site: RenderSite, page: PageData, name: "cover" | "thumb"): string {
  const src = pictureUrl(page.image, pageUrl(site, page));
  return src
    ? `<img class="${name}" src="${escapeHtml(src)}" alt=""${name === "thumb" ? ' loading="lazy"' : ""}>`
    : "";
}
export function renderPage(
  site: RenderSite,
  page: PageData,
  pages: readonly PageData[] = [],
): string {
  const url = pageUrl(site, page);
  const posts = publishedPosts(pages);
  const post = page.kind === "post";
  let more = "";
  if (post) {
    const at = posts.findIndex((p) => p.slug === page.slug);
    const link = (other: PageData | undefined, rel: "prev" | "next", label: string) =>
      other
        ? `<a rel="${rel}" href="${escapeHtml(pageUrl(site, other))}"><span>${label}</span>${escapeHtml(other.title)}</a>`
        : "";
    // Posts are newest first, so the older neighbour is the one after.
    const links =
      at < 0 ? "" : link(posts[at + 1], "prev", "Older") + link(posts[at - 1], "next", "Newer");
    if (links) more = `<nav class="more" aria-label="More posts">${links}</nav>`;
  }
  const body = renderMarkdown(page.body, url);
  return document(site, {
    title: page.title,
    description: page.summary || excerpt(page.body) || site.description,
    url,
    content:
      article(site, page, body, { about: post ? meta(site, page, topics(posts)) : "" }) + more,
    pages,
    image: sharedPicture(page, body),
    ...(post ? { article: page } : {}),
  });
}
function article(
  site: RenderSite,
  page: PageData,
  body: string,
  { about = "", titled = true }: { about?: string; titled?: boolean } = {},
): string {
  // A cover chosen from the pictures in the text is not shown twice on the page.
  const shown = page.image !== undefined && page.body.includes(page.image);
  return `<article class="post">${titled ? `<h1>${escapeHtml(page.title)}</h1>` : ""}${about}${shown ? "" : pictureTag(site, page, "cover")}<div class="body">${body}</div></article>`;
}
/** The newest cover, or the newest picture in a post when none has a cover. */
function frontPicture(site: RenderSite, posts: readonly PageData[]): string | undefined {
  const covered = posts.find((post) => post.image);
  if (covered) return covered.image;
  for (const post of posts) {
    const url = pageUrl(site, post);
    const picture = sharedPicture(post, renderMarkdown(post.body, url, { from: url }));
    if (picture) return picture;
  }
  return undefined;
}
export function renderIndex(
  site: RenderSite,
  pages: readonly PageData[],
  navigation: readonly PageData[] = [],
  fingerprint?: string,
): string {
  const url = new URL("index.html", baseUrl(site)).href;
  const home = homePage(pages);
  if (home) {
    const body = renderMarkdown(home.body, url, { from: pageUrl(site, home) });
    // "Home", or the site's own name again, says nothing under the site's name.
    const named = [site.name, "Home"].some(
      (name) => name.trim().toLowerCase() === home.title.trim().toLowerCase(),
    );
    return document(site, {
      title: site.name,
      description: site.description || home.summary || excerpt(home.body),
      url,
      content: article(site, home, body, { titled: !named }),
      pages: navigation,
      image: sharedPicture(home, body),
      front: { fingerprint, titled: !named },
    });
  }
  const posts = publishedPosts(pages);
  const known = topics(posts);
  const link = (p: PageData) =>
    `<a href="${escapeHtml(pageUrl(site, p))}">${escapeHtml(p.title)}</a>`;
  const entries = posts
    .map((p) => {
      const words = p.summary || excerpt(p.body);
      return `<article class="entry"><div>${pictureTag(site, p, "thumb")}<h2>${link(p)}</h2>${words ? `<p>${escapeHtml(words)}</p>` : ""}</div>${meta(site, p, known)}</article>`;
    })
    .join("");
  const list = [...known]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([id, topic]) =>
        `<dt id="${escapeHtml(id)}">${escapeHtml(topic.label)}</dt><dd>${topic.posts.map(link).join(", ")}</dd>`,
    )
    .join("");
  return document(site, {
    title: site.name,
    // A link shared in a chat shows this, so a site without a tagline still says something.
    description: site.description || `By ${site.author}`,
    url,
    content: `${entries ? `<div class="entries">${entries}</div>` : '<p class="empty">There are no posts to read yet.</p>'}${list ? `<section class="topics" aria-labelledby="topics"><h2 id="topics">Topics</h2><dl>${list}</dl></section>` : ""}`,
    pages: navigation,
    image: frontPicture(site, posts),
    front: { fingerprint },
  });
}
export function renderFeed(site: RenderSite, pages: readonly PageData[]): string {
  const x = escapeXml;
  const self = x(new URL("feed.xml", baseUrl(site)).href);
  const items = publishedPosts(pages)
    .map((p) => {
      const url = pageUrl(site, p);
      return `<item><title>${x(p.title)}</title><link>${x(url)}</link><guid isPermaLink="true">${x(url)}</guid><description>${x(p.summary || excerpt(p.body))}</description>${p.published ? `<pubDate>${x(p.published.toUTCString())}</pubDate>` : ""}${(p.keywords ?? []).map((keyword) => `<category>${x(keyword)}</category>`).join("")}<content:encoded>${x(renderMarkdown(p.body, url))}</content:encoded></item>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>${x(site.name)}</title><link>${x(new URL("index.html", baseUrl(site)).href)}</link><atom:link href="${self}" rel="self" type="application/rss+xml"/><description>${x(site.description)}</description><language>${x(site.inLanguage)}</language>${items}</channel></rss>`;
}
const FINGERPRINT = "publish-version";
/** Raised whenever the published HTML changes, so that existing sites are brought up to date. */
const RENDER_VERSION = 8;
/**
 * Names everything the public files are made from: the site's settings, its published pages and
 * this renderer. The front page carries it and is written last, so a public copy whose
 * fingerprint differs was made from something else, or was only partly written.
 */
export async function publicationFingerprint(
  site: RenderSite,
  pages: readonly PageData[],
): Promise<string> {
  const { name, description, author, theme, inLanguage, publicUrl } = site;
  const source = JSON.stringify([
    RENDER_VERSION,
    [name, description, author, theme, inLanguage, publicUrl],
    [site.look?.accent, site.look?.picture, site.look?.footerLinks],
    // Menu order counts, but not the numbers behind it; posts are ordered by date.
    [...publishedPosts(pages), ...publishedPages(pages).filter((p) => p.kind === "page")].map(
      (p) => [
        p.slug,
        p.title,
        p.body,
        p.summary,
        p.kind,
        p.image ?? null,
        p.published?.toISOString() ?? null,
        (p.keywords ?? []).toSorted(),
      ],
    ),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
/**
 * Stands in for the fingerprint while a page is being unpublished, naming that page's private
 * source and nothing readers knew it by. It matches no fingerprint, so an unpublish that stopped
 * is noticed, and can be told from an update.
 */
export const leavingMark = (id: string) => `leaving ${id}`;
export function readLeaving(html: string): string | undefined {
  return new RegExp(`<meta name="${FINGERPRINT}" content="leaving ([0-9a-z-]+)">`).exec(html)?.[1];
}
export function readFingerprint(html: string): string | undefined {
  return new RegExp(`<meta name="${FINGERPRINT}" content="([0-9a-f]+)">`).exec(html)?.[1];
}
