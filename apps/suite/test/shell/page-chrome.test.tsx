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

it("draws every app's floating create button the same on phones, with messages clear of it", () => {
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
  // The slots move, not the buttons in them, and Music's keeps its own place above the player.
  document.body.innerHTML =
    '<i class="tsk-fab"></i><i class="drv-fab-slot"><i class="drv-fab"></i></i><i class="mus-fab-slot"><i class="mus-fab"></i></i>';
  const moved = short.match(/\[class\*="-fab"\]:not\((?:[^()]|\([^)]*\))*\)/)?.[0] as string;
  expect([...document.querySelectorAll(moved)].map((button) => button.className)).toEqual([
    "tsk-fab",
    "drv-fab-slot",
  ]);
});
