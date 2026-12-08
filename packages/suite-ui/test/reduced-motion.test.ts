// AUTHORED-BY Claude Opus 5.5
/**
 * 01-design-system §2.6: under `prefers-reduced-motion: reduce` every duration becomes 0ms
 * except opacity fades at 80ms, and nothing moves. jsdom cannot evaluate media queries, so
 * these tests read the shipped stylesheets.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error Root script is intentionally a dependency-free ESM module.
import { declarations } from "../../../scripts/token-css.mjs";

const stylesDir = new URL("../src/styles/", import.meta.url);
const sheets = Object.fromEntries(
  readdirSync(stylesDir)
    .filter((file) => file.endsWith(".css"))
    .map((file) => [file, readFileSync(new URL(file, stylesDir), "utf8")]),
);

/** The bodies of every `@media (prefers-reduced-motion: reduce)` block, brace-matched. */
function reducedBlocks(css: string): string[] {
  const blocks: string[] = [];
  const marker = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g;
  for (const match of css.matchAll(marker)) {
    let depth = 1;
    let index = (match.index ?? 0) + match[0].length;
    const start = index;
    while (depth > 0 && index < css.length) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") depth -= 1;
      index += 1;
    }
    blocks.push(css.slice(start, index - 1));
  }
  return blocks;
}

function keyframes(css: string, name: string): string | undefined {
  const start = css.indexOf(`@keyframes ${name} {`);
  if (start < 0) return undefined;
  const end = css.indexOf("\n}", start);
  return css.slice(start, end);
}

const allCss = Object.values(sheets).join("\n");

describe("reduced motion (§2.6)", () => {
  it("zeroes every duration token and defines the 80ms fade", () => {
    const [block] = reducedBlocks(sheets["tokens.css"] ?? "");
    const root = declarations(block?.match(/:root\s*\{([^}]+)\}/)?.[1] ?? "");
    expect(root).toEqual({
      "--duration-fast": "0ms",
      "--duration-base": "0ms",
      "--duration-slow": "0ms",
      "--duration-xslow": "0ms",
      "--duration-fade": "80ms",
    });
  });

  it("keeps --duration-fade out of the normal token set", () => {
    const normalRoot = sheets["tokens.css"]?.match(/:root\s*\{([^}]+)\}/)?.[1] ?? "";
    expect(normalRoot).not.toContain("--duration-fade");
  });

  const motion = Object.entries(sheets).flatMap(([file, css]) =>
    reducedBlocks(css).flatMap((block) =>
      [...block.matchAll(/\b(animation|transition)\s*:\s*([^;]+);/g)].map(
        ([, property, value]) => [file, property, (value ?? "").trim()] as const,
      ),
    ),
  );

  it("finds the reduced-motion declarations to check", () => {
    expect(motion.length).toBeGreaterThan(10);
  });

  it.each(
    motion.filter(([, , value]) => value !== "none"),
  )("%s: %s %s is an 80ms opacity fade", (_file, property, value) => {
    expect(value).toMatch(/var\(--duration-fade, 80ms\) linear/);
    if (property === "transition") {
      expect(value).toMatch(/^opacity /);
    } else {
      const name = value.split(/\s+/)[0] ?? "";
      const frames = keyframes(allCss, name);
      expect(frames, `@keyframes ${name}`).toBeDefined();
      // Opacity only: nothing translates or scales.
      const properties = [...(frames ?? "").matchAll(/([\w-]+)\s*:/g)].map(([, p]) => p);
      expect(new Set(properties)).toEqual(new Set(["opacity"]));
    }
  });

  it("fades every overlay surface instead of removing its entrance", () => {
    const block = reducedBlocks(sheets["components.css"] ?? "").join("\n");
    for (const slot of [
      "dialog-overlay",
      "dialog-content",
      "alert-dialog-content",
      "sheet-content",
      "popover-content",
      "dropdown-menu-content",
      "context-menu-content",
      "select-content",
      "hover-card-content",
      "tooltip-content",
    ]) {
      expect(block).toContain(`[data-slot="${slot}"]`);
    }
    expect(block).toMatch(
      /:not\(\[data-state="closed"\]\)\s*\{\s*animation: suite-reduced-fade-in var\(--duration-fade, 80ms\) linear;/,
    );
    expect(reducedBlocks(sheets["shell.css"] ?? "").join("\n")).toMatch(
      /\.suite-sheet-overlay\s*\{\s*animation: suite-fade-in var\(--duration-fade, 80ms\) linear;/,
    );
  });
});
