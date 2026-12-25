// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
import { describe, expect, it } from "vitest";
import {
  assertSlug,
  CSP,
  escapeHtml,
  escapeXml,
  excerpt,
  homePage,
  isSlug,
  linkTitle,
  pageUrl,
  publicationFingerprint,
  readFingerprint,
  renderFeed,
  renderIndex,
  renderMarkdown,
  renderPage,
  safeContentUrl,
  slugify,
  uniqueSlug,
} from "../src/index.js";
import { at, pageData, root, siteData } from "./fixtures.js";

const site = { ...siteData, publicUrl: `${root}public/sites/field/` };
const post = { ...pageData, status: "published" as const, published: at };
describe("safe standalone output", () => {
  it("shows a cover above the text unless it is already in the text", () => {
    const image = "https://images.example/cover.png";
    const count = (body: string) =>
      renderPage(site, { ...post, image, body }, [post]).split(`<img`).length - 1;
    expect(count("Words")).toBe(1);
    expect(count(`Words\n\n![A gate](${image})`)).toBe(1);
  });
  it("renders complete accessible HTML, metadata, skip link and strict script-free CSP", () => {
    const html = renderPage(site, { ...post, image: "https://images.example/cover.png" }, [post]);
    for (const text of [
      "<!doctype html>",
      '<html lang="en-GB">',
      "<header>",
      '<main id="content"',
      "<footer>",
      "Skip to content",
      '<meta name="description"',
      'property="og:title"',
      'property="og:image"',
      'rel="canonical"',
      "<strong>Hello</strong>",
      "<time datetime=",
    ])
      expect(html).toContain(text);
    expect(renderPage(site, post)).toContain(escapeHtml(CSP));
    expect(html).not.toMatch(/<script\b/i);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(renderPage(site, { ...post, kind: "page" })).not.toContain("<time");
    expect(renderPage(site, pageData)).not.toContain("<time");
  });
  it.each(["paper", "journal", "garden"] as const)("ships a standalone %s stylesheet", (theme) =>
    expect(renderPage({ ...site, theme }, post)).toContain(`<body class="${theme}">`));
  it("escapes interpolated site, page, navigation and XML text", () => {
    const hostile = `"><img src=x onerror=evil()> & ' <script>bad()</script>`;
    const html = renderPage(
      { ...site, name: hostile, author: hostile, description: hostile, inLanguage: hostile },
      { ...post, title: hostile, summary: hostile },
      [{ ...post, kind: "page", title: hostile }],
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain(escapeHtml(hostile));
    const xml = renderFeed({ ...site, name: hostile, description: hostile, inLanguage: hostile }, [
      { ...post, title: hostile, summary: hostile, keywords: [hostile] },
    ]);
    expect(xml).toContain(escapeXml(hostile));
    expect(xml).not.toContain("<img");
    expect(xml).toContain("<category>");
    expect(escapeXml("a\u0000b\ud800c\ufffed😀\n\t\r")).toBe("abcd😀\n\t\r");
    expect(escapeHtml("clean")).toBe("clean");
  });
  it.each([
    "<script>alert(1)</script>",
    '<svg onload="evil()"><a href="javascript:evil()">bad</a></svg>',
    '<iframe src="https://evil.example"></iframe>',
    '<form action="https://evil.example"><input autofocus></form>',
    "<style>body{display:none}</style>",
    '<img src="data:image/svg+xml,evil" onerror="evil()">',
    '<a href="jAvAsCrIpT:evil()">bad</a>',
    '<a href="java&#x73;cript:evil()">bad</a>',
    '<a href="//evil.example/x">bad</a>',
    '<img src="//evil.example/image">',
    '<a href="data:text/html,evil">bad</a>',
    '<img src="mailto:x@example.org">',
    '<a href="https://user:secret@evil.example/">bad</a>',
    '<a href="https://[">bad</a>',
  ])("sanitises adversarial Markdown %s", (markdown) => {
    const html = renderMarkdown(markdown, site.publicUrl);
    expect(html).not.toMatch(
      /<script|<iframe|<style|<form|<input|<svg|onerror=|onload=|href="(?:javascript:|data:|\/\/)|src="(?:data:|mailto:|\/\/)/i,
    );
    expect(html).not.toContain("user:secret");
  });
  it("shows HTTPS pictures and the site's own, and lets each page contact only what it shows", () => {
    expect(
      renderMarkdown(
        "![insecure](http://images.example/a.jpg) ![secure](https://images.example/b.jpg)",
        site.publicUrl,
      ),
    ).not.toContain('src="http:');
    expect(renderMarkdown("![secure](https://images.example/b.jpg)", site.publicUrl)).toContain(
      'src="https://images.example/b.jpg"',
    );
    expect(safeContentUrl("http://images.example/a.jpg", true)).toBeUndefined();
    expect(renderPage(site, { ...post, image: "http://images.example/a.jpg" })).not.toContain(
      'property="og:image"',
    );
    // A site served over plain HTTP (a pod on this computer) can still show its own pictures.
    const local = { ...site, publicUrl: "http://pod.example/site/" };
    expect(renderMarkdown("![relative](cover.jpg)", local.publicUrl)).toContain('src="cover.jpg"');
    expect(renderPage(local, { ...post, image: "cover.jpg" })).toContain('property="og:image"');
    expect(renderPage(local, { ...post, image: "http://other.example/a.jpg" })).not.toContain(
      'property="og:image"',
    );
    expect(renderPage(site, { ...post, image: "https://u:p@images.example/a.jpg" })).not.toContain(
      "images.example",
    );
    expect(renderPage(site, { ...post, image: "cover.jpg" })).toContain('property="og:image"');
    expect(renderPage(site, { ...post, image: "https://[" })).not.toContain("og:image");
    expect(CSP).toContain("img-src 'self' data:;");
    const policy = (html: string) => /Policy" content="([^"]*)"/.exec(html)?.[1];
    const own = renderPage(site, { ...post, body: "![mine](mine.png)" });
    expect(policy(own)).toBe(escapeHtml(CSP));
    const elsewhere = renderPage(site, {
      ...post,
      body: "![a](https://images.example/b.jpg?x=1&y=2) ![b](https://images.example/c.jpg)",
    });
    expect(policy(elsewhere)).toContain("data: https://images.example;");
    // A host may contain ";", which must not add to the policy.
    expect(policy(renderPage(site, { ...post, body: "![a](https://a;b/c.jpg)" }))).toBe(
      escapeHtml(CSP),
    );
  });
  it("allows a narrow Markdown/HTML vocabulary and safe links", () => {
    const html = renderMarkdown(
      '# Heading\n\n[External](https://elsewhere.example/a "Title") [Internal](../about/index.html) [Mail](mailto:writer@example.org)\n\n![Alt](cover.jpg)\n\n<kbd>ignored tag</kbd><b style="color:red">Plain</b>\n\n| A | B |\n|---|---|\n| one | two |',
      site.publicUrl,
    );
    expect(html).toContain("<h2>Heading</h2>");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="../about/index.html"');
    expect(html).toContain('href="mailto:writer@example.org"');
    expect(html).toContain('src="cover.jpg"');
    expect(html).toContain('alt="Alt"');
    expect(html).toContain("<table>");
    expect(html).not.toContain("style=");
    expect(html).not.toContain("<kbd>");
    expect(renderMarkdown('<a title="Greeting">No link</a><img>', site.publicUrl)).toContain(
      'alt=""',
    );
  });
  it.each([
    "",
    "//evil.example",
    "https://a b",
    "a\\b",
    "java\u0000script:x",
    "data:text/plain,x",
    "https://[",
    "https://user@host/",
  ])("rejects unsafe URL %s", (url) => expect(safeContentUrl(url)).toBeUndefined());
  it.each([
    "https://example.org/",
    "http://example.org/",
    "mailto:x@example.org",
    "../page",
    "/page",
    "#section",
    "?query=yes",
  ])("admits URL %s", (url) => expect(safeContentUrl(url)).toBe(url));
  it("rejects image mailto and invalid public site bases/slugs", () => {
    expect(safeContentUrl("mailto:x@y.org", true)).toBeUndefined();
    for (const publicUrl of [
      "/relative/",
      "javascript:evil()",
      "https://pod.example/path",
      `${site.publicUrl}?a`,
      `${site.publicUrl}#b`,
    ])
      expect(() => renderPage({ ...site, publicUrl }, post)).toThrow();
    expect(() => pageUrl(site, { slug: "../evil" })).toThrow();
  });
  it("orders page navigation, excludes drafts and keeps newest posts first", () => {
    const pages = [
      { ...post, kind: "page" as const, title: "Later", slug: "later", position: 4 },
      { ...post, kind: "page" as const, title: "First", slug: "first", position: 1 },
      { ...pageData, title: "Secret draft", slug: "secret" },
    ];
    const html = renderPage(site, post, pages);
    expect(html.indexOf(">First</a>")).toBeLessThan(html.indexOf(">Later</a>"));
    expect(html).not.toContain("Secret draft");
    const posts = [
      { ...post, slug: "older", title: "Older", published: new Date(0) },
      { ...post, slug: "newer", title: "Newer" },
      ...pages,
    ];
    const index = renderIndex(site, posts, pages);
    expect(index.indexOf(">Newer</a>")).toBeLessThan(index.indexOf(">Older</a>"));
    expect(index).not.toContain("Secret draft");
    const feed = renderFeed(site, posts);
    expect(feed.indexOf("<title>Newer</title>")).toBeLessThan(feed.indexOf("<title>Older</title>"));
    expect(feed).not.toContain("<title>Later</title>");
    expect(feed).not.toContain("Secret draft");
    expect(renderIndex(site, [])).toContain("There are no posts");
    expect(renderFeed(site, [])).not.toContain("<item>");
    expect(renderPage(site, { ...post, summary: "", image: "javascript:x" })).toContain(
      site.description.replace("&", "&amp;"),
    );
    expect(renderIndex(site, [{ ...post, published: undefined }])).toContain(post.title);
    expect(renderFeed(site, [{ ...post, published: undefined }])).not.toContain("<pubDate>");
    const undated = [
      { ...post, published: undefined, slug: "undated-a" },
      post,
      { ...post, published: undefined, slug: "undated-b" },
    ];
    expect(renderIndex(site, undated)).toContain("undated-a/index.html");
    expect(renderFeed(site, undated)).toContain("undated-b/index.html");
  });
});
describe("a site of pages, without a post", () => {
  const about = {
    ...post,
    kind: "page" as const,
    title: "About <us>",
    slug: "about",
    position: 2,
    summary: "",
    image: "https://photos.example/hut.jpg",
    body: "Read [the plan](../plan/index.html).\n\n![Hut](images/hut.png)\n\n[Mail](mailto:a@example.org)",
  };
  const first = { ...about, title: "Welcome", slug: "welcome", position: 1, body: "Come in." };
  it("opens on the first page of its menu", () => {
    const html = renderIndex(site, [about, first], [about, first]);
    expect(html).toContain("<h1>Welcome</h1>");
    expect(html).toContain("Come in.");
    expect(html).not.toContain("no posts");
    expect(html).toContain('<meta property="og:image" content="https://photos.example/hut.jpg">');
    expect(html).toContain(">About &lt;us&gt;</a>");
  });
  it("points at what lies beside the page from the front as well", () => {
    const html = renderIndex(site, [about], [about]);
    expect(html).toContain("<h1>About &lt;us&gt;</h1>");
    expect(html).toContain(`href="${site.publicUrl}plan/index.html"`);
    expect(html).toContain(`src="${site.publicUrl}about/images/hut.png"`);
    expect(html).toContain('href="mailto:a@example.org"');
    expect(renderIndex({ ...site, description: "" }, [about])).toContain(
      '<meta name="description" content="Read the plan.',
    );
  });
  it("goes back to a list once there is a post, and never shows a draft", () => {
    expect(renderIndex(site, [about, post], [about, post])).not.toContain("<h1>About");
    expect(renderIndex(site, [{ ...about, status: "draft" }])).toContain("There are no posts");
    const shown = { ...about, image: undefined, body: "x" };
    expect(renderIndex(site, [shown])).not.toContain('class="cover"');
  });
  it("does not show a cover twice, and describes the site with the page's own summary", () => {
    const inText = { ...about, summary: "Who we are", body: `![Hut](${about.image})` };
    const html = renderIndex({ ...site, description: "" }, [inText], [inText]);
    expect(html).not.toContain('class="cover"');
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain('<meta name="description" content="Who we are">');
  });
});
it("lines up the columns of a table, and keeps nothing else of a cell", () => {
  const html = renderMarkdown(
    '| a | b | c |\n|:-:|--:|:--|\n| 1 | 2 | 3 |\n\n<table><tr><th scope="col" align="x" onclick="y">h</th></tr></table>',
    site.publicUrl,
  );
  expect(html).toContain('<th align="center">a</th>');
  expect(html).toContain('<td align="right">2</td>');
  expect(html).toContain("<td>3</td>");
  expect(html).toContain('<th scope="col">h</th>');
});
describe("a site worth reading", () => {
  const posts = [
    { ...post, slug: "one", title: "One", published: new Date("2026-01-02"), keywords: ["Tea"] },
    { ...post, slug: "two", title: "Two", published: new Date("2026-02-02"), keywords: ["Bread"] },
    {
      ...post,
      slug: "three",
      title: "Three",
      published: new Date("2026-03-02"),
      keywords: ["tea", "<b>"],
    },
  ];
  it("links a post to its neighbours, dates it in words and links its topics", () => {
    const html = renderPage(site, posts[1] as typeof post, posts);
    expect(html).toContain(">2 February 2026</time>");
    expect(html).toMatch(/rel="prev" href="[^"]*one\/index.html"><span>Older<\/span>One</);
    expect(html).toMatch(/rel="next" href="[^"]*three\/index.html"><span>Newer<\/span>Three</);
    expect(html).toContain('index.html#topic-bread">Bread</a>');
    expect(html).toContain('<meta property="og:type" content="article">');
    expect(renderPage(site, posts[0] as typeof post, posts)).not.toContain('rel="prev"');
    // A draft being previewed is not in the published list, so it has no neighbours.
    expect(renderPage(site, { ...pageData, slug: "draft" }, posts)).not.toContain("More posts");
    // An unknown language still gets a readable date.
    expect(renderPage({ ...site, inLanguage: "not a language" }, post)).toContain("November 2026");
  });
  it("gathers topics on the front page once there are two, whatever their capitals", () => {
    const index = renderIndex(site, posts);
    expect(index).toContain('<dt id="topic-tea">tea</dt>');
    expect(index).toContain('<dt id="topic-%3Cb%3E">&lt;b&gt;</dt>');
    expect(index).not.toContain("<b>");
    expect(renderIndex(site, posts.slice(0, 1))).not.toContain("Topics</h2>");
    // Text that is not valid Unicode cannot stop a site being published.
    expect(renderIndex(site, [{ ...post, keywords: ["a\ud800", "b"] }])).toContain("topic-a");
  });
  it("marks the page being read in the menu", () => {
    const about = { ...post, kind: "page" as const, slug: "about", title: "About" };
    const html = renderPage(site, about, [about, post]);
    expect(html).toMatch(/about\/index.html" aria-current="page">About/);
    expect(renderIndex(site, [], [about])).toMatch(/index.html" aria-current="page">Home/);
  });
  it("opens with its first page while it has no posts, and lists that page once", () => {
    const about = {
      ...post,
      kind: "page" as const,
      slug: "about",
      title: "About us",
      summary: "",
      body: "Who we are.\n\n![Us](us.png) [Next](../contact/index.html) [Up](#top)",
      position: 1,
    };
    const contact = { ...about, slug: "contact", title: "Contact", position: 2 };
    const pages = [contact, about, { ...about, slug: "draft", status: "draft" as const }];
    expect(homePage(pages)).toBe(about);
    const front = renderIndex({ ...site, description: "" }, pages, pages, "ab12");
    expect(front).toContain("<h1>About us</h1>");
    expect(front.match(/<h1>/g)).toHaveLength(1);
    expect(front).toContain("Who we are.");
    expect(front).not.toContain("no posts to read");
    expect(front).toContain('name="description" content="Who we are.');
    expect(front).toContain("<title>Field notes</title>");
    // Shown at another address, its pictures and links still lead to the same places.
    expect(front).toContain(`src="${site.publicUrl}about/us.png"`);
    expect(front).toContain(`href="${site.publicUrl}contact/index.html"`);
    expect(front).toContain('href="#top"');
    expect(front).toContain(`property="og:image" content="${site.publicUrl}about/us.png"`);
    expect(front).not.toContain("RSS feed</a>");
    expect(readFingerprint(front)).toBe("ab12");
    const menu = /<nav aria-label="Site navigation">.*?<\/nav>/.exec(front)?.[0];
    expect(menu).toContain('aria-current="page">Home</a>');
    expect(menu).toContain(">Contact</a>");
    expect(menu).not.toContain("About us");
    // At its own address it is the same page: Home is current, and the front page is its address.
    const own = renderPage(site, about, pages);
    expect(own).toContain(`<link rel="canonical" href="${site.publicUrl}index.html">`);
    expect(own).toContain('aria-current="page">Home</a>');
    expect(renderPage(site, contact, pages)).toContain('aria-current="page">Contact</a>');
    // The first post takes the front page back, and the page its place in the menu.
    expect(homePage([...pages, post])).toBeUndefined();
    expect(renderIndex(site, [...pages, post], [...pages, post])).toContain(">About us</a>");
  });
  it("writes captions and links beside pictures as they were meant", () => {
    const html = renderMarkdown(
      '![a](a.png?x=1&copy=2 "Fish &amp; <chips> & \\"peas\\"")  \n![b](<b c.png>)\\\n![c](http://x.example/c.png)',
      site.publicUrl,
    );
    expect(html.match(/<figure>/g)).toHaveLength(3);
    expect(html).toContain(
      '<figcaption>Fish &amp; &lt;chips&gt; &amp; "peas"</figcaption>'.replaceAll("'", '"'),
    );
    const [, link] = /<a href="([^"]*)"[^>]*><img src="\1"/.exec(html) ?? [];
    expect(link).toBe("a.png?x=1&amp;copy=2");
    expect(html).toContain('<a href="b%20c.png"');
    // A picture that may not be shown has no way to it either.
    expect(html).not.toContain("x.example");
  });
  it("keeps columns as columns, with ordinary Markdown in each", () => {
    const html = renderMarkdown(
      '<div class="columns">\n<div>\n\n## Left\n\n</div>\n<div onclick="x" class="y">\n\n- right\n\n</div>\n</div>\n\nAfter.',
      site.publicUrl,
    );
    expect(html.replace(/\s*\n\s*/g, "")).toBe(
      '<div class="columns"><div><h2>Left</h2></div><div><ul><li>right</li></ul></div></div><p>After.</p>',
    );
  });
  it("does not say “Home” or the site's name twice", () => {
    for (const title of ["home", " Field notes"]) {
      const front = renderIndex(site, [{ ...post, kind: "page", title }]);
      expect(front.match(/<h1>/g)).toHaveLength(1);
      expect(front).toMatch(/<h1><a [^>]*>Field notes<\/a><\/h1>/);
    }
  });
  it("gives a shared link a picture and some words, whatever the author left out", () => {
    const bare = { ...post, summary: "", body: "![Hill](hill.png?a=1&b=2)\n\nUp we went." };
    const image = `property="og:image" content="${site.publicUrl}${post.slug}/hill.png?a=1&amp;b=2"`;
    expect(renderPage(site, bare, [bare])).toContain(image);
    expect(renderIndex(site, [{ ...post, body: "None" }, bare])).toContain(image);
    expect(renderIndex(site, [{ ...post, body: "None" }])).not.toContain("og:image");
    // A chosen cover comes first, whichever post it is on.
    const covered = { ...post, slug: "old", published: new Date(0), image: "https://x.example/c" };
    expect(renderIndex(site, [bare, covered])).toContain('content="https://x.example/c"');
    expect(renderIndex({ ...site, description: "" }, [bare])).toContain(
      'property="og:description" content="By Robin Fiction"',
    );
  });
  it("puts pictures of one paragraph side by side, each a way to the whole picture", () => {
    const four = [1, 2, 3, 4].map((n) => `![${n}](${n}.png)`);
    const html = (count: number) =>
      renderMarkdown(four.slice(0, count).join("\n"), site.publicUrl).trim();
    expect(html(1)).toMatch(/^<figure><img src="1.png"/);
    expect(html(3)).toMatch(
      /^<div class="row"><figure><a href="1.png" title="Open the whole picture"><img/,
    );
    expect(html(4)).toContain('<div class="row pairs">');
    expect(html(4).match(/<figure>/g)).toHaveLength(4);
    // Nobody can use the class to reach anything else.
    expect(renderMarkdown('<div class="row x" id="content">a</div>', site.publicUrl)).toBe(
      '<div class="row">a</div>',
    );
    expect(renderMarkdown("![a](javascript:x)\n![b](b.png)", site.publicUrl)).not.toContain(
      "javascript",
    );
  });
  it("shows a cover on the post and the front page, and offers it to link previews", () => {
    const covered = { ...post, image: "https://images.example/c.jpg" };
    expect(renderPage(site, covered, [covered])).toContain(
      '<img class="cover" src="https://images',
    );
    const index = renderIndex(site, [covered]);
    expect(index).toContain('<img class="thumb"');
    expect(index).toContain("summary_large_image");
  });
  it("uses a picture's title as its caption and keeps checklists readable", () => {
    const html = renderMarkdown(
      '![A <hut>](a.png "By the <sea>")\n![](b.png)\n\nText ![inline](c.png)\n\n- [x] Pack\n- [ ] Go',
      site.publicUrl,
    );
    expect(html).toContain("<figcaption>By the &lt;sea&gt;</figcaption></figure>");
    expect(html.match(/<figure>/g)).toHaveLength(2);
    expect(html).toContain("<p>Text <img");
    expect(html).toContain("\u2611 Pack");
    expect(html).toContain("\u2610 Go");
  });
  it("describes a page without a summary by its opening words", () => {
    const words = { ...post, summary: "", body: "**Tea & cake**, <3 it.\n\nMore" };
    expect(excerpt(words.body)).toBe("Tea & cake, <3 it. More");
    expect(renderPage(site, words)).toContain(
      'name="description" content="Tea &amp; cake, &lt;3 it. More"',
    );
    expect(renderIndex(site, [words])).toContain("<p>Tea &amp; cake, &lt;3 it. More</p>");
    expect(renderFeed(site, [words])).toContain("<description>Tea &amp; cake, &lt;3 it. More");
    expect(renderIndex(site, [{ ...words, body: "" }])).not.toContain("<p></p>");
    expect(excerpt("word ".repeat(60))).toMatch(/word…$/);
    expect(excerpt("w".repeat(300))).toHaveLength(161);
    expect(renderPage({ ...site, description: "" }, { ...words, body: "" })).toContain(
      'name="description" content=""',
    );
  });
  it("names what a public copy was made from, and nothing about drafts", async () => {
    const mark = await publicationFingerprint(site, posts);
    expect(readFingerprint(renderIndex(site, posts, posts, mark))).toBe(mark);
    expect(readFingerprint(renderIndex(site, posts))).toBeUndefined();
    const same = [...posts].reverse().map((p) => ({ ...p, position: 9 }));
    expect(await publicationFingerprint(site, [...same, pageData])).toBe(mark);
    expect(await publicationFingerprint({ ...site, theme: "garden" }, posts)).not.toBe(mark);
    expect(await publicationFingerprint(site, posts.slice(1))).not.toBe(mark);
    expect(
      await publicationFingerprint(site, [{ ...post, published: undefined, image: "a.png" }]),
    ).toHaveLength(64);
  });
});
describe("URL slugs", () => {
  it.each(["about", "two-words", "123", "a".repeat(80)])("accepts %s", (slug) => {
    expect(isSlug(slug)).toBe(true);
    expect(() => assertSlug(slug)).not.toThrow();
  });
  it.each([
    "",
    "Bad",
    "-bad",
    "bad-",
    "bad--slug",
    "../x",
    "a/b",
    "a%2fb",
    "a".repeat(81),
    "with space",
    "résumé",
  ])("rejects %s", (slug) => {
    expect(isSlug(slug)).toBe(false);
    expect(() => assertSlug(slug)).toThrow();
  });
  it("normalises and makes collision-free bounded slugs", () => {
    expect(slugify("Résumé & Tea!")).toBe("resume-tea");
    expect(slugify("💚")).toBe("untitled");
    expect(slugify(`${"a".repeat(79)}---hello`)).toHaveLength(79);
    expect(uniqueSlug("A title", [])).toBe("a-title");
    expect(uniqueSlug("A title", ["a-title", "a-title-2"])).toBe("a-title-3");
    expect(uniqueSlug("a".repeat(80), ["a".repeat(80)])).toHaveLength(72);
  });
});

it("renders a button as a safe link with readable text and the site's own accent", () => {
  expect(linkTitle(true, "Details")).toBe("{.button} Details");
  expect(linkTitle(true, "")).toBe("{.button}");
  expect(linkTitle(false, "")).toBeNull();
  expect(linkTitle(false, "Details")).toBe("Details");
  const html = renderMarkdown(
    '[Apply now](https://example.org/apply "{.button}") and [Read more](../more "{.button} Details")',
    site.publicUrl,
  );
  expect(html).toContain('class="button"');
  expect(html).toContain('href="https://example.org/apply"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).toContain('title="Details"');
  expect(html).not.toContain("{.button}");
  expect(html).toContain('href="../more"');
  expect(renderMarkdown('[Apply](javascript:alert "{.button}")', site.publicUrl)).not.toContain(
    "button",
  );
  expect(renderMarkdown('[A](https://example.org "{.button}again")', site.publicUrl)).toContain(
    'title="{.button}again"',
  );
  expect(
    renderMarkdown(
      '<a href="https://example.org" class="button" style="visibility:hidden">Plain</a>',
      site.publicUrl,
    ),
  ).not.toContain("class=");
});
