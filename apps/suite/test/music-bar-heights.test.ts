// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each([
  "whiteboard",
  "calendar",
  "docs",
  "contacts",
])("%s takes the music bar off every height it works out from the window, once", (app) => {
  const css = readFileSync(
    new URL(`../src/apps/${app}/components/${app}.css`, import.meta.url),
    "utf8",
  );
  // Dialogs (32px all round) open over the bar.
  const heights = (css.match(/height:\s*calc\(\s*100dvh[^;]*;/gu) ?? []).filter(
    (height) => !height.includes("100dvh - 32px"),
  );
  expect(heights.length).toBeGreaterThan(1);
  for (const height of heights) expect(height.match(/var\(--music-bar-h, 0px\)/gu)).toHaveLength(1);
});
