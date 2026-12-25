// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { describe, expect, it } from "vitest";
import { inlineImages, sanitizeMessageHtml, webImageUrl } from "../src/apps/mail/lib/mime";
import { safeLayout, safeStyle } from "../src/apps/mail/lib/mime/style";

const TAGS =
  "a p div span br hr blockquote pre code strong b em i u s sub sup h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table caption thead tbody tfoot tr th td img".split(
    " ",
  );
const ATTRIBUTES =
  "href title alt style width height border cellpadding cellspacing align valign bgcolor colspan rowspan scope data-quoted data-inline-cid data-web-image".split(
    " ",
  );
/** Parses as a browser would, then checks every element and attribute that came out. */
function check(html: string) {
  const root = document.createElement("div");
  const doc = document.implementation.createHTMLDocument("");
  root.innerHTML = "";
  doc.body.innerHTML = sanitizeMessageHtml(html);
  for (const element of doc.body.querySelectorAll("*")) {
    expect(TAGS).toContain(element.localName);
    expect(element.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    for (const { name, value } of element.attributes) {
      expect(ATTRIBUTES).toContain(name);
      if (name === "href") expect(value).toMatch(/^(?:https?:|mailto:|#|$)/i);
      if (name === "data-web-image") expect(value).toMatch(/^\d+$/);
      if (name === "data-quoted") expect(["own", "rest"]).toContain(value);
      if (name === "style")
        for (const declaration of value.split(";"))
          expect(declaration).toMatch(
            /^(?:color|background-color|font-(?:weight|size|style)|text-align|width|(?:padding|border)(?:-(?:top|right|bottom|left))?):(?:[\w#.% -]|rgba?\([\d., %]+\))+$/,
          );
    }
  }
  return doc.body;
}

const HOSTILE = [
  '<p style="background:url(https://t.example/a)">x</p>',
  '<p style="background-color:red url(//t.example/a)">x</p>',
  '<p style="background:\\75rl(https://t.example/a)">x</p>',
  '<p style="background:u/**/rl(https://t.example/a)">x</p>',
  "<p style=\"background:image-set('https://t.example/a' 1x)\">x</p>",
  '<p style="background-color:image(https://t.example/a)">x</p>',
  '<p style="border:1px solid url(https://t.example/a)">x</p>',
  '<p style="border-image:url(https://t.example/a) 30">x</p>',
  '<p style="list-style:url(https://t.example/a)">x</p>',
  '<p style="cursor:url(https://t.example/a),auto">x</p>',
  '<p style="content:url(https://t.example/a)">x</p>',
  '<p style="--x:url(https://t.example/a);background-color:var(--x)">x</p>',
  '<p style="color:attr(title)">x</p>',
  '<p style="width:expression(alert(1))">x</p>',
  '<p style="width:calc(100vw * 99)">x</p>',
  '<p style="behavior:url(#default#time2)">x</p>',
  '<p style="-moz-binding:url(https://t.example/a#x)">x</p>',
  '<p style="position:fixed;inset:0;z-index:9">x</p>',
  '<p style="padding:-999px;margin:-999px;float:left;transform:scale(9)">x</p>',
  '<p style="color:red}</style><img src=x onerror=alert(1)>">x</p>',
  "<p style='color:red\";x:\"'>x</p>",
  '<p style="color:&quot;red&quot;;font-size:1e9px">x</p>',
  '<p style="color:red;/*;color:blue;*/;@import url(https://t.example/a)">x</p>',
  '<p style="color:rgb(1,2,url(x))">x</p>',
  "<p style=\"font-family:'x';src:url(https://t.example/f.woff)\">x</p>",
  "<style>@import 'https://t.example/a'</style><p>x</p>",
  '<table background="https://t.example/a" bgcolor="url(https://t.example/a)"><tr><td>x</td></tr></table>',
  '<table width="100%;x" height="1e9" border="1px solid" align="left;x"><tr><td>x</td></tr></table>',
  '<img src="https://t.example/a" srcset="https://t.example/b 2x" sizes="1px" lowsrc="https://t.example/c" onload="x()">',
  '<img src="JaVaScRiPt:alert(1)"><img src="data:image/svg+xml,<svg onload=x()>"><img src="blob:https://suite.example/1">',
  '<img src="https:/\\t.example/a"><img src="https:t.example"><img src=" https://t.example/a ">',
  '<img src="https://t.example/a&quot; onerror=&quot;alert(1)">',
  '<img src="cid:x&quot; onerror=&quot;alert(1)" data-web-image="javascript:x" data-inline-cid="forged">',
  '<image src="https://t.example/a"><input type="image" src="https://t.example/a">',
  '<picture><source srcset="https://t.example/a"><img src="https://t.example/b"></picture>',
  '<video poster="https://t.example/a"><track src="https://t.example/b"></video><audio src="https://t.example/a">',
  '<a href="https://ok.example" ping="https://t.example/a" target="_top" download onclick="x()">x</a>',
  '<a href="java\tscript:alert(1)">x</a><a href="&#x6a;avascript:alert(1)">x</a><a href=" javascript:x">x</a>',
  '<a href="data:text/html,<script>x()</script>">x</a><a href="blob:https://suite.example/1">x</a>',
  '<base href="https://t.example/"><link rel="stylesheet" href="https://t.example/a"><meta http-equiv="refresh" content="0;url=https://t.example/">',
  '<form action="https://t.example"><input name="password"><button formaction="https://t.example/b">Go</button></form>',
  '<iframe src="https://t.example"></iframe><object data="https://t.example"></object><embed src="https://t.example">',
  '<svg><style><img src=x onerror=alert(1)></style><a xlink:href="javascript:x"><text>x</text></a></svg>',
  '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  '<textarea><img title="</textarea><img src=x onerror=alert(1)>"></textarea>',
  "<title><img title='</title><img src=x onerror=alert(1)>'></title>",
  "<!--><img src=x onerror=alert(1)>--><![CDATA[<img src=x onerror=alert(1)>]]>",
  '<div class="gmail_quote" data-quoted="&quot;><script>" id="top" name="body">x</div>',
  '<blockquote type="cite" cite="https://t.example/a" data-quoted="other">x</blockquote>',
  "<details open ontoggle=x()><summary>Show quoted text</summary>x</details>",
  '<p style style="color:red" STYLE="position:fixed">x</p>',
  "<p title='\"><script>x()</script>'>x</p>",
];

describe("formatted mail", () => {
  it.each(HOSTILE)("keeps only listed elements, attributes and values: %s", (html) => {
    check(html);
    check(`<table><tr><td>${html}</td></tr></table>`);
  });
  it("holds for mixtures of the pieces above, cut at any point", () => {
    let seed = 7;
    const next = (limit: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    for (let round = 0; round < 400; round++) {
      let html = "";
      for (let piece = 0; piece < 3; piece++) {
        const from = HOSTILE[next(HOSTILE.length)] as string;
        const start = next(from.length);
        html += from.slice(next(2) ? 0 : start, next(2) ? from.length : start + next(60));
      }
      check(html);
    }
  });
});

describe("styles", () => {
  it.each([
    ["COLOR: #FFF ; Text-Align:Center", "color:#fff;text-align:center"],
    ["background:#1a7f37;padding:12px 24px", "background-color:#1a7f37;padding:12px 24px"],
    [
      "font-weight:700!important;font-size:11px;font-style:italic",
      "font-weight:700;font-size:11px;font-style:italic",
    ],
    [
      "border:1px solid rgb(0, 0, 0);border-bottom:none",
      "border:1px solid rgb(0, 0, 0);border-bottom:none",
    ],
    [
      "color:rgba(0,0,0,.5);width:50%;padding-left:1.5em",
      "color:rgba(0,0,0,.5);width:50%;padding-left:1.5em",
    ],
    ["margin:0;color:red;display:none", "color:red"],
    ["color:red;color", "color:red"],
  ])("keeps the safe part of %s", (value, kept) => {
    expect(safeStyle(value)).toBe(kept);
  });
  it.each([
    undefined,
    "",
    "position:fixed",
    "color:",
    ":red",
    `color:red;${" ".repeat(5000)}`,
  ])("keeps nothing of %s", (value) => {
    expect(safeStyle(value)).toBeUndefined();
  });
  it("keeps the attributes that lay out tables when their values are plain", () => {
    expect(
      safeLayout({
        width: " 600 ",
        height: "1e9",
        bgcolor: "#f4f4f4",
        align: "center",
        valign: "x",
      }),
    ).toEqual({ width: "600", bgcolor: "#f4f4f4", align: "center" });
  });
  it("still shows a button as a button", () => {
    expect(
      sanitizeMessageHtml(
        '<table border=1 width="1200"><tr><td style="background:#1a7f37;padding:12px 24px"><a href="https://shop.example/sale" style="color:#fff;text-decoration:none">Shop</a></td></tr></table>',
      ),
    ).toBe(
      '<table width="1200" border="1"><tr><td style="background-color:#1a7f37;padding:12px 24px"><a href="https://shop.example/sale" title="https://shop.example/sale" style="color:#fff">Shop</a></td></tr></table>',
    );
  });
});

describe("links", () => {
  it.each([
    [
      '<a href="https://real.example/x" title="https://bank.example/">Go</a>',
      '<a href="https://real.example/x" title="https://real.example/x">Go</a>',
    ],
    ['<a href="/mail/settings">Go</a>', "<a>Go</a>"],
    ['<a href="#part" title="x">Go</a>', "<a>Go</a>"],
    ['<a href="//x.example/">Go</a>', "<a>Go</a>"],
    ['<a href="java\tscript:x()">Go</a>', "<a>Go</a>"],
    ["<a name=top>Go</a>", "<a>Go</a>"],
  ])("say where they go and leave the suite's own pages alone: %s", (html, safe) =>
    expect(sanitizeMessageHtml(html)).toBe(safe));
});
describe("quoted history", () => {
  it.each([
    ['<div class="gmail_quote gmail_quote_container">x</div>', '<div data-quoted="own">x</div>'],
    ['<blockquote type="CITE">x</blockquote>', '<blockquote data-quoted="own">x</blockquote>'],
    ['<div class="moz-cite-prefix">x</div>', '<div data-quoted="rest">x</div>'],
    ['<div id="divRplyFwdMsg">x</div>', '<div data-quoted="rest">x</div>'],
    ["<blockquote>x</blockquote>", "<blockquote>x</blockquote>"],
    ['<p class="gmail_quote">x</p>', "<p>x</p>"],
  ])("is marked in %s", (html, marked) => {
    expect(sanitizeMessageHtml(html)).toBe(marked);
  });
});

describe("images", () => {
  it("accepts an https address without a login", () => {
    expect(webImageUrl(" HTTPS://shop.example/a.png?u=1 ")).toBe("https://shop.example/a.png?u=1");
    for (const url of ["http://shop.example/a", "https://a:b@shop.example/", "https://", "//x", ""])
      expect(webImageUrl(url)).toBeUndefined();
  });
  it("finds a message's own pixel images by Content-ID", async () => {
    const part = (id: string, type: string, body: string) => [
      `Content-Type: ${type}`,
      `Content-ID: <${id}>`,
      "Content-Disposition: inline",
      "",
      body,
    ];
    const images = await inlineImages(
      [
        'Content-Type: multipart/related; boundary="b"',
        "",
        "--b",
        "Content-Type: text/html",
        "",
        '<img src="cid:logo">',
        "--b",
        ...part("logo", "image/PNG", "first"),
        "--b",
        ...part("logo", "image/png", "second"),
        "--b",
        ...part("drawing", "image/svg+xml", "<svg/>"),
        "--b",
        "Content-Type: image/png",
        "Content-Disposition: attachment",
        "",
        "no name",
        "--b--",
        "",
      ].join("\r\n"),
    );
    expect([...images.keys()]).toEqual(["logo"]);
    expect(images.get("logo")?.type).toBe("image/png");
    expect(await images.get("logo")?.text()).toContain("first");
  });
});
