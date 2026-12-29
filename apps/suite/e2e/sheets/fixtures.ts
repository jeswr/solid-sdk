// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page, type TestInfo } from "@playwright/test";
import type { SheetEngine } from "../../src/apps/sheets/lib/contract";
import type { DemoPod } from "../../src/lib/demo-pod/pod";
import { seedDemoSession } from "../demo-session";

declare global {
  interface Window {
    // biome-ignore lint/style/useNamingConvention: explicitly contracted development fixture
    __sheetsEngine?: SheetEngine;
  }
}

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route("**/__sheets-test-reset", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Reset Sheets</title>",
      }),
    );
    await page.goto("/__sheets-test-reset");
    await page.evaluate(async () => {
      localStorage.clear();
      sessionStorage.clear();
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase("solid-suite-demo");
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Demo pod reset blocked"));
      });
    });
    await page.unroute("**/__sheets-test-reset");
    await seedDemoSession(page);
    // Inject failures through the app's existing demo-pod fixture, before the session
    // captures fetch. page.route cannot intercept in-memory pod requests.
    await page.addInitScript(() => {
      let demo: DemoPod | undefined;
      Object.defineProperty(window, "__suiteDemoPod", {
        configurable: true,
        get: () => demo,
        set: (pod: DemoPod) => {
          demo = pod;
          const transport = pod.fetch;
          const fetch: typeof globalThis.fetch = async (input, init) => {
            const url =
              typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            const method = init?.method ?? (input instanceof Request ? input.method : "GET");
            const reading = method === "GET" || method === "HEAD";
            if (reading && url === sessionStorage.getItem("sheets-fail-resource"))
              return new Response(null, { status: 503 });
            const denied = sessionStorage.getItem("sheets-refused-log");
            const list = sessionStorage.getItem("sheets-refused-list");
            if (
              (denied && url.startsWith(denied) && method === "PUT" && !url.endsWith("/")) ||
              (list === url && reading)
            ) {
              const count = Number(sessionStorage.getItem("sheets-refusals") || 0);
              sessionStorage.setItem("sheets-refusals", String(count + 1));
              return new Response(null, { status: 403 });
            }
            const response = await transport(input, init);
            const readOnly = sessionStorage.getItem("sheets-read-only");
            if (
              reading &&
              readOnly &&
              ["index.ttl", "workbook.json"].some((name) => url === `${readOnly}${name}`)
            ) {
              const headers = new Headers(response.headers);
              headers.set("wac-allow", 'user="read",public=""');
              return new Response(response.body, { status: response.status, headers });
            }
            return response;
          };
          Object.defineProperty(pod, "fetch", { configurable: true, value: fetch });
        },
      });
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => sessionStorage.getItem("sheets-offline") !== "1",
      });
    });
    await use(page);
  },
});

export async function waitForEngine(page: Page, editable = true) {
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__sheetsEngine)), { timeout: 30000 })
    .toBe(true);
  // Initial comment discovery locks edits until its anchors have been registered.
  await expect(page.getByRole("region", { name: "Spreadsheet grid" })).toHaveAttribute(
    "data-editable",
    String(editable),
    { timeout: 30000 },
  );
}

/** Capture the same page that passed the checks for a visual review of each layout. */
export async function reviewSurface(page: Page, info: TestInfo, surface: string) {
  if (!process.env.SHEETS_REVIEW) return;
  const shot = (project: string) =>
    page.screenshot({
      path: `e2e/screenshots/sheets/${project}/${surface}.png`,
      animations: "disabled",
    });
  await shot(info.project.name);
  if (
    !info.project.name.endsWith("-light") ||
    !/^(answers-|area-|combined-|trend-|chart-options|chart-unavailable-|cell-history|custom-margins|editing-by-touch|file-star|filter-view|header|presence|recovery-|sort-several|version-)/.test(
      surface,
    )
  )
    return;
  // Review the identical selection, menu or dialog in both themes in this run.
  const theme = async (colorScheme: "light" | "dark") => {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction(
      (colour) => document.documentElement.classList.contains(colour),
      colorScheme,
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  };
  try {
    await theme("dark");
    await shot(info.project.name.replace("-light", "-dark"));
  } finally {
    await theme("light");
  }
}

export async function accessible(page: Page, info: TestInfo, surface: string) {
  // Univer's canvas, ribbon and sheet bar are third-party DOM we cannot fix here (main's
  // spec excluded them too), nor can we in a version's preview, which is Univer's as well.
  // The app's own chrome, menus, dialogs and states are scanned.
  // A dialog halfway through fading in has colours that nobody reads.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  await reviewSurface(page, info, surface);
  const { violations } = await new AxeBuilder({ page })
    .exclude('[data-testid="univer-container"]')
    .exclude(".sht-version-grid")
    .analyze();
  const severe = violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical",
  );
  await info.attach(`axe-${surface}`, {
    body: JSON.stringify({ viewport: page.viewportSize(), violations }, null, 2),
    contentType: "application/json",
  });
  expect(severe, `Serious/critical axe violations on ${surface}`).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Open one of the editor's menus: its own button on a wide screen, a section of one on a phone. */
export async function openMenu(page: Page, menu: string) {
  const menus = page.getByRole("navigation", { name: "Spreadsheet menus" });
  const all = page.getByRole("button", { name: "Menu", exact: true });
  const own = menus.getByRole("button", { name: menu, exact: true });
  await all.or(own).first().waitFor();
  if (await all.isVisible()) {
    await all.click();
    await page.getByRole("menuitem", { name: menu, exact: true }).click();
  } else await own.click();
}

/** One entry of an open menu, whether or not it is something that is on or off. */
export const menuEntry = (page: Page, name: string) =>
  page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("menuitemcheckbox", { name, exact: true }))
    .last();

/** The smaller menus that hold some of the commands. */
const INSIDE: Record<string, Record<string, readonly (string | RegExp)[]>> = {
  Edit: {
    "Paste special": [/ only$/],
    Delete: ["Values", /^(\d+ )?(Row|Column|row|column)s?$/, /^Cells, /],
  },
  View: { Freeze: [/reeze/], Zoom: [/%$/] },
  Insert: {
    Cells: [/^Move /],
    Functions: ["Sum", "Average", "Count", /value$/, "More functions…"],
  },
  Format: {
    "Number format": [
      /^(Automatic|Plain text|Number|Whole number|Percent|Scientific|Currency \(.+\)|Date.*|Time|Duration)$/,
      /decimal places$/,
      "More number formats…",
    ],
    Text: ["Bold", "Italic", "Underline", "Strikethrough"],
    "Font size": [/^\d+$/],
    Align: [/^Align /],
    Wrapping: [/text$|text overflow$/],
    Rotation: [/^(No rotation|Tilt|Stack|Turn)/],
    "Merge cells": [/^(Merge|Unmerge)/],
    Rows: ["Row height…", /^Hide .*rows?$/, "Show hidden rows"],
    Columns: ["Column width…", /^Hide .*columns?$/, "Show hidden columns"],
  },
};

/** Choose a command by its name, opening the smaller menu that holds it if there is one. */
export async function chooseFrom(page: Page, menu: string, name: string, inside?: string) {
  await openMenu(page, menu);
  const holder =
    inside ??
    Object.entries(INSIDE[menu] ?? {}).find(([, names]) =>
      names.some((each) => (typeof each === "string" ? each === name : each.test(name))),
    )?.[0];
  // By key: a mouse that jumps from one menu to the next in no time closes the second.
  if (holder) await page.getByRole("menuitem", { name: holder, exact: true }).press("Enter");
  await menuEntry(page, name).press("Enter");
}

export const fileMenu = (page: Page, name: string) => chooseFrom(page, "File", name);
