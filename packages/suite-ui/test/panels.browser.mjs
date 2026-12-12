// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Run from this package after building suite-i18n. No dev server or host application required.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = createRequire(import.meta.url);
// Resolve build and test tooling already pinned in this workspace, without a package dependency.
const suite = createRequire(new URL("../../../apps/suite/package.json", import.meta.url));
const { chromium } = suite("@playwright/test");
const postcss = createRequire(suite.resolve("@tailwindcss/postcss"))("postcss");
const { css } = await postcss([suite("@tailwindcss/postcss")()]).process(
  `
  @import "tailwindcss" source(none);
  @import "../../packages/suite-ui/src/styles/tokens.css";
  @import "../../packages/suite-ui/src/styles/theme.css";
  @import "../../packages/suite-ui/src/styles/density.css";
  @import "../../packages/suite-ui/src/styles/components.css";
  @import "../../packages/suite-ui/src/styles/sharing.css";
  @source "../../packages/suite-ui/src";
  body { background: var(--background); color: var(--foreground); padding:16px; }
`,
  { from: fileURLToPath(new URL("../../../apps/suite/fixture.css", import.meta.url)) },
);

const bundle = await suite("esbuild").build({
  stdin: {
    contents: `
    import {createRoot} from "react-dom/client";
    import {flushSync} from "react-dom";
    import {I18nProvider} from "@jeswr/suite-i18n/react";
    import {DirectionProvider} from "../src/index.js";
    import {panels} from "./panel-fixtures.js";
    const root=createRoot(document.querySelector("main"));
    window.names=Object.keys(panels);
    window.show=(name,rtl,compact,props={})=>{
      document.documentElement.dir=rtl?"rtl":"ltr";
      document.documentElement.lang=rtl?"ar":"en";
      flushSync(()=>root.render(
        <I18nProvider key={name+compact} locale={document.documentElement.lang}>
          <DirectionProvider dir={document.documentElement.dir}>
            {panels[name].render(props, (rtl?"مستند":"Report").repeat(50),compact)}
          </DirectionProvider>
        </I18nProvider>
      ));
    };
  `,
    resolveDir: import.meta.dirname,
    loader: "tsx",
  },
  bundle: true,
  write: false,
  format: "iife",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(
    '<!doctype html><html lang="en"><head><title>UI panels</title></head><body><main></main></body></html>',
  );
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.addScriptTag({ path: here.resolve("axe-core/axe.min.js") });
  const names = await page.evaluate(() => window.names);
  assert.equal(names.length, 8);
  // Native disabled/inert can blur a button in Chromium even if its node survives.
  const showShare = (saving) =>
    page.evaluate((saving) => window.show("ShareDialog", false, false, { saving }), saving);
  await showShare(false);
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  const alert = page.getByRole("alert");
  const error = await alert.textContent();
  assert.match(error, /Enter a name/);
  const submit = page.getByRole("button", { name: "Add", exact: true });
  await submit.press("Enter");
  assert(await submit.evaluate((button) => document.activeElement === button));
  await showShare(true);
  await page.locator("fieldset[disabled][inert]").waitFor();
  await showShare(false);
  assert(await submit.evaluate((button) => document.activeElement === button));
  assert.equal(await alert.textContent(), error);
  await showShare(true);
  const copy = page.getByRole("button", { name: "Copy link" });
  await copy.focus();
  await showShare(false);
  assert(await copy.evaluate((button) => document.activeElement === button));
  let checks = 0;
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    for (const dark of [false, true]) {
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark);
      const cases = names.map((name) => ({ name, compact: false }));
      if (width < 768) cases.push({ name: "GlobalSearch", compact: true });
      for (const { name, compact } of cases) {
        const rtl = dark !== (width === 375 || width === 1280);
        await page.evaluate(
          ([name, rtl, compact]) => window.show(name, rtl, compact),
          [name, rtl, compact],
        );
        const panel = page.locator(".suite-panel").first();
        await panel.waitFor();
        if (name === "ShareDialog") {
          // Radix focuses the selected person's Remove button first. Open the
          // picker so the empty listbox option has a layout box to measure.
          await panel.locator('input[role="combobox"]').focus();
          await panel.getByRole("listbox").getByRole("option").waitFor({ state: "visible" });
        }
        if (compact) await page.locator("main[inert]").waitFor({ state: "attached" });
        // Radix positions anchored popovers after layout.
        await page.waitForFunction(
          () => !document.querySelector('[data-radix-popper-content-wrapper][style*="-200%"]'),
        );
        const failures = await page.evaluate(async () => {
          const issues = [];
          const root = document.documentElement;
          const longText = (root.dir === "rtl" ? "مستند" : "Report").repeat(50);
          if (!document.querySelector(".suite-panel").innerText.includes(longText))
            issues.push("Missing long text");
          if (root.scrollWidth > root.clientWidth) issues.push("page overflows");
          for (const node of document.querySelectorAll(
            '.suite-panel, .suite-search-results, [cmdk-list], [cmdk-group], [role="option"], [data-panel-row]',
          )) {
            const box = node.getBoundingClientRect();
            if (
              !box.width ||
              box.left < -0.5 ||
              box.right > innerWidth + 0.5 ||
              node.scrollWidth > node.clientWidth + 1
            ) {
              issues.push([
                node.className,
                box.left,
                box.right,
                node.scrollWidth,
                node.clientWidth,
              ]);
            }
          }
          const result = await window.axe.run();
          for (const issue of result.violations.filter((v) =>
            ["critical", "serious"].includes(v.impact),
          )) {
            issues.push([issue.id, issue.nodes.map((n) => n.target)]);
          }
          return issues;
        });
        checks++;
        if (failures.length) errors.push({ name, width, dark, rtl, compact, failures });
      }
    }
  }
  assert.deepEqual(errors, []);
  assert.equal(checks, 68);
  console.log(`${checks} Chromium reflow and axe checks passed.`);
} finally {
  await browser.close();
}
