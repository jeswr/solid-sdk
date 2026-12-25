// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/styles/shell.css", "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
/** Everything between the braces that follow `start`. */
function block(start: string): string {
  const open = css.indexOf("{", css.indexOf(start));
  expect(css.indexOf(start), start).toBeGreaterThan(-1);
  let depth = 1;
  let end = open + 1;
  while (depth > 0) depth += { "{": 1, "}": -1 }[css[end++] ?? "}"] ?? 0;
  return css.slice(open + 1, end - 1).replace(/\s+/gu, " ");
}

it("marks the current item and fills bars in high-contrast mode", () => {
  const forced = block("@media (forced-colors: active)");
  for (const state of ["aria-current", 'aria-pressed="true"', 'aria-selected="true"'])
    expect(forced).toContain(`[${state}]`);
  expect(forced).toContain("outline: 2px solid Highlight");
  expect(forced).toMatch(
    /\.su-progress-fill \{ forced-color-adjust: none; background: Highlight; \}/u,
  );
});

it("lets the header and tab bar scroll away where the screen is very short", () => {
  const short = block("@media (max-width: 767px) and (max-height: 480px)");
  expect(short).toMatch(
    /\.suite-shell \{ grid-template-rows: auto 100dvh auto; overflow-y: auto; \}/u,
  );
  expect(short).toMatch(/\.suite-bottom-tabs \{ position: static; \}/u);
});

it("gives every app's sidebar links one height, corner, gap and text size", () => {
  const links = block(".suite-nav-section a,");
  for (const rule of [
    "min-height: var(--control-h)",
    "border-radius: var(--radius-md)",
    "gap: var(--space-3)",
    "font-size: var(--text-base)",
  ])
    expect(links).toContain(rule);
});

it("draws a sidebar's ghost buttons and loose items like its links", () => {
  const start = css.indexOf(".suite-nav-section a,");
  const selector = css.slice(start, css.indexOf("{", start));
  for (const item of ['nav > button[data-variant="ghost"]', '[class*="-nav-item"]'])
    expect(selector).toContain(item);
});

it("starts every page's content at one edge, closer on phones", () => {
  expect(block(".suite-main {")).toContain("padding: var(--page-top) var(--page-inline)");
  expect(css.match(/--page-inline: var\(--space-\d\)/gu)).toEqual([
    "--page-inline: var(--space-6)",
    "--page-inline: var(--space-4)",
  ]);
});

it("keeps a phone form's Save row in view, above the keyboard", () => {
  const phone = block("@media (max-width: 767px), (max-height: 480px)");
  expect(phone).toMatch(
    /\[data-form-actions\] \{ position: sticky; bottom: var\(--keyboard-inset, 0px\);/u,
  );
  expect(phone).toContain('[data-slot="dialog-content"]:has([data-form-actions])');
});

it("scrolls the rail's apps on a screen that is too short, and keeps the bell and account", () => {
  const navigation = readFileSync("src/styles/navigation.css", "utf8");
  expect(navigation).not.toContain("min-height: 100dvh");
  expect(navigation).toMatch(/\.suite-rail \{[^}]*overflow-y: auto;/u);
  expect(navigation).toMatch(/\.suite-rail-bottom \{[^}]*position: sticky;\s+bottom: 0;/u);
  expect(block(".suite-rail-slot > .suite-rail")).toContain("height: 100%");
});
