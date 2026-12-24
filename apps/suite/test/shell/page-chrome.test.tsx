// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { render } from "../../../../packages/suite-ui/node_modules/@testing-library/react";
import { AppHeading } from "../../src/shell/app-frame";

const src = `${import.meta.dirname}/../../src/`;
const shell = readFileSync(`${src}shell/shell.css`, "utf8");

it("marks the page's own name for the suite's one heading size, and no lower heading", () => {
  const { container } = render(
    <>
      <AppHeading>Tasks</AppHeading>
      <AppHeading level={2}>Today</AppHeading>
    </>,
  );
  expect(container.querySelector("h1")?.hasAttribute("data-page-heading")).toBe(true);
  expect(container.querySelector("h2")?.hasAttribute("data-page-heading")).toBe(false);
  expect(shell).toContain("[data-page-heading]");
});

it("draws every app's floating create button the same, with messages clear of it", () => {
  const buttons = new Set(
    globSync("apps/**/*.css", { cwd: src }).flatMap(
      (file) => readFileSync(src + file, "utf8").match(/\.[a-z]+-fab(?![\w-])/g) ?? [],
    ),
  );
  expect(buttons.size).toBeGreaterThan(5);
  // Once in the rule for its shape, once in the rule that lifts messages above it.
  for (const button of buttons)
    expect(shell.split(new RegExp(`\\${button}(?![\\w-])`)).length - 1, button).toBe(2);
});

it("lets the create button scroll with the page on a very short screen", () => {
  const short = shell.slice(shell.indexOf("(max-width: 767px) and (max-height: 480px)"));
  expect(short).toMatch(/\[class\*="-fab"\]:not\([^{]*\{\s*position: absolute;/);
  expect(short.split(".hlt-main-action").length - 1).toBe(2);
  // The slots move, not the buttons in them, and Music's keeps its own place above the player.
  document.body.innerHTML =
    '<i class="tsk-fab"></i><i class="drv-fab-slot"><i class="drv-fab"></i></i><i class="mus-fab-slot"><i class="mus-fab"></i></i>';
  const moved = short.match(/\[class\*="-fab"\]:not\((?:[^()]|\([^)]*\))*\)/)?.[0] as string;
  expect([...document.querySelectorAll(moved)].map((button) => button.className)).toEqual([
    "tsk-fab",
    "drv-fab-slot",
  ]);
});

it("keeps Photos' button, which the header draws, off the header on a very short screen", () => {
  const short = shell.slice(shell.indexOf("(max-width: 767px) and (max-height: 480px)"));
  expect(short).toMatch(
    /\.suite-topbar \.pho-upload-mobile \{\s*inset-block: calc\(100dvh - 40px - var\(--space-2\)\) auto;/,
  );
  // Messages leave room for the smaller button.
  expect(short).toMatch(/\[data-sonner-toaster\][^{]*\{\s*bottom: calc\(40px \+ 2 \* var/);
});

/** What a rule in the shell's stylesheet says, by the media query it is in and a word in it. */
const ruleOf = (media: string, word: string) => {
  const from = shell.indexOf(word, shell.indexOf(media));
  expect(from, `${media} ${word}`).toBeGreaterThan(-1);
  return shell.slice(shell.lastIndexOf("}", from), shell.indexOf("}", from)).replace(/\s+/g, " ");
};

it("offers the round create button wherever the sidebar is a closed drawer, instead of a second New", () => {
  const place = ruleOf("screen and (max-width: 1023px)", "position: fixed");
  for (const button of ["-fab", ".create-button-phone", ".con-new-contact", ".pho-upload-mobile"])
    expect(place).toContain(button);
  // Above the tab bar and the music bar; under a sheet's scrim (40).
  expect(place).toMatch(/--create-tabs.*z-index: 30;.*--music-bar-h/);
  expect(ruleOf("screen and (max-width: 1023px)", ".suite-in-sidebar")).toContain("display: none");
  expect(ruleOf("print, (min-width: 1024px)", ".create-button-phone")).toContain("display: none");
});

it("leaves the button's place and visibility to the shell's stylesheet", () => {
  const own =
    /\.(?:[a-z]+-fab(?:-slot)?|create-button-phone|con-new-contact|mail-compose-button)(?:\[data-slot\])?\s*\{([^}]*)\}/g;
  const sheets = globSync(["apps/**/*.css", "components/create-button.css"], { cwd: src });
  // These also stand in for a desktop sidebar that was closed; Music's has its own place.
  for (const file of sheets)
    for (const [rule, body] of readFileSync(src + file, "utf8").matchAll(own))
      if (!/^\.(?:bkm|jn|mus)-/.test(rule))
        expect(body, file).not.toMatch(/position: fixed|bottom:/);
});

it("doesn't pad a page twice inside the frame", () => {
  const edges = ruleOf("one size for the page's own name", ".wallet-page");
  expect(edges).toMatch(/:not\(\[data-flush\]\)/);
  expect(edges).toContain("padding-inline: 0");
});

it("keeps a chart's bars in high-contrast mode, with money in told from money out", () => {
  expect(ruleOf("(forced-colors: active)", ".mon-bar-out")).toContain("forced-color-adjust: none");
  expect(ruleOf("(forced-colors: active)", ".hlt-bar[data-partial]")).toContain(".mon-bar-in");
});

it("takes every message from the shared place at the bottom", () => {
  const apps = globSync("apps/**/*.tsx", { cwd: src });
  for (const file of apps)
    expect(readFileSync(src + file, "utf8"), file).not.toMatch(/<Toaster[^>]*\sposition=/);
});

it("keeps messages off the round button on tablets too, and at the bottom of a very short screen", () => {
  const lifted = ruleOf("screen and (max-width: 1023px) {\n  html:has(", ".tsk-fab");
  expect(lifted).toContain("[data-sonner-toaster]");
  expect(lifted).toMatch(/--create-tabs, 0px\) \+ var\(--space-4\) \+ 56px/);
  // Where a tab bar takes no room, it isn't counted; the messages are outside the frame.
  expect(shell).toMatch(/:root \{\s*--create-tabs: 56px/);
});

it("draws the round buttons in high-contrast mode, and leaves them off paper", () => {
  expect(ruleOf("screen and (max-width: 1023px)", "width: 56px")).toContain(
    "border: 1px solid transparent",
  );
  // A smaller size from the top bar, where Photos' button is made, doesn't win.
  expect(ruleOf("screen and (max-width: 1023px)", "width: 56px")).toContain("min-width: 56px");
  const paper = ruleOf("@media print {\n  /* Nothing", ".suite-in-sidebar");
  for (const button of [
    ".con-new-contact",
    ".media-add",
    ".pho-upload-mobile",
    ".sld-new",
    ".notes-capture-collapsed",
    ".tsk-add-row > .tsk-ghost",
    ".tsk-add-section",
    ".tsk-empty-add",
  ])
    expect(paper).toContain(button);
  expect(paper).toContain("display: none");
});

it("lets the last row of Calendar and Media scroll clear of the button on tablets", () => {
  const room = ruleOf("(min-width: 768px) and (max-width: 1023px)", ".cal-screen");
  expect(room).toContain(".media-page");
  expect(room).toContain("padding-bottom: 88px");
});

it("gives an iPhone 16px text in every field, whatever an app says", () => {
  const rule = ruleOf("-webkit-touch-callout", "font-size: 16px");
  // Three classes' weight on top of the element: more than any app's own rule for a field.
  expect(rule).toContain("html:root:root:root");
  const [selector] = rule.replace(/^.*?(?=html)/, "").split(" {") as [string];
  document.body.innerHTML =
    '<div class="ish-search"><input id="search"></div><input type="checkbox" id="tick"><select id="choice"></select><input class="jn-title" id="title">';
  expect([...document.querySelectorAll(selector)].map(({ id }) => id)).toEqual([
    "search",
    "choice",
  ]);
});
