// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
// @ts-expect-error The shared WCAG script is a dependency-free ESM module.
import { contrast } from "../../../scripts/contrast.mjs";
// @ts-expect-error The token parser is a dependency-free ESM module.
import { parseTokens } from "../../../scripts/token-css.mjs";

const css = readFileSync("src/styles/components.css", "utf8");
const panels = css.slice(css.indexOf("/* Shared document,"));
const themes = parseTokens(readFileSync("src/styles/tokens.css", "utf8"));

it.each([
  "light",
  "dark",
])("uses AA text, focus, selection, and input tokens in %s panels", (theme) => {
  const tokens = themes[theme];
  function pair(fg: string, bg: string, min = 4.5) {
    expect(contrast(tokens[fg], tokens[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
  }
  for (const bg of ["--background", "--surface", "--surface-2", "--surface-3"]) {
    pair("--foreground", bg);
    pair("--foreground-muted", bg);
    pair("--ring", bg, 3);
  }
  pair("--primary-soft-foreground", "--primary-soft");
  pair("--primary-soft-foreground", "--surface", 3);
  expect(panels).toMatch(
    /aria-selected="true"\][^{]*\{[^}]*box-shadow: inset 0 0 0 2px currentColor/,
  );
  pair("--primary-foreground", "--primary");
  pair("--destructive-foreground", "--destructive");
  pair("--input", "--surface", 3);
  expect(panels).toMatch(
    /aria-selected="true"\][^{]*\{\s*background: var\(--primary-soft\);\s*color: var\(--primary-soft-foreground\)/,
  );
  expect(panels).toMatch(
    /:focus-visible\s*\{\s*outline: 2px solid var\(--ring\);\s*outline-offset: 2px/,
  );
  expect(panels).toContain("border: 1px solid var(--input)");
  expect(panels).not.toMatch(/#[0-9a-f]{3,8}\b|oklch\(|rgb\(/i);
});

it("keeps dialogs, popovers and text constrained with logical dimensions at 320px", () => {
  expect(panels).toMatch(
    /\.suite-panel-dialog\[data-slot="dialog-content"\]\s*\{\s*inline-size: min\(560px, calc\(100vw - 32px\)\)/,
  );
  expect(panels).toMatch(
    /\.suite-panel-popover\[data-slot="popover-content"\]\s*\{\s*inline-size: min\(320px, calc\(100vw - 32px\)\)/,
  );
  expect(panels).toMatch(/\.suite-panel,[^{]*\{[^}]*minmax\(0, 1fr\)[^}]*overflow-wrap: anywhere/);
  expect(panels).toMatch(
    /\.suite-search-sheet\[data-slot="dialog-content"\]\s*\{[^}]*block-size: 100dvh/,
  );
  expect(panels).not.toMatch(/\b(?:left|right)\s*:/);
});

it("reserves space for the role checkmark on the inline end in either direction", () => {
  const sharing = readFileSync("src/styles/sharing.css", "utf8");
  expect(sharing).toMatch(/\.su-role-indicator\s*\{[^}]*inset-inline-end: var\(--space-2\)/);
  expect(sharing).toMatch(
    /\.su-role-option\s*\{[^}]*padding-inline: var\(--space-3\) var\(--space-8\)/,
  );
});
