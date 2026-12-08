// AUTHORED-BY Claude Opus 5.5
import { ThemeProvider } from "next-themes";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { themeScriptProps } from "../src/app/native-theme-script";

const render = (target: string | undefined) =>
  renderToStaticMarkup(
    createElement(ThemeProvider, {
      attribute: "class",
      defaultTheme: "system",
      enableSystem: true,
      enableColorScheme: true,
      scriptProps: themeScriptProps(target),
    }),
  );

it("keeps next-themes' bootstrap inert on native, where the CSP cannot hash it", () => {
  const script = /<script([^>]*)>/.exec(render("native"))?.[1] ?? "";
  expect(script).toContain('type="text/plain"');
});

it("keeps the executable bootstrap on the web", () => {
  const script = /<script([^>]*)>/.exec(render(undefined))?.[1];
  expect(script).toBeDefined();
  expect(script).not.toContain("type=");
});
