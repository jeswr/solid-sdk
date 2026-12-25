// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { expect, type Page, test } from "@playwright/test";

/**
 * What somebody on a slow line sees before any script has arrived, and how much script a page
 * asks for first. With scripts off, the page is exactly what the server sent.
 */
test.describe("before any script has arrived", () => {
  test.use({ javaScriptEnabled: false });

  test("the sign-in page shows the ways to sign in", async ({ page }) => {
    await page.goto("/signin");
    await expect(
      page.getByRole("heading", { name: "Sign in to Solid Suite" }).last(),
    ).toBeVisible();
    // Nothing can be typed that the page would lose once its scripts are here.
    await expect(page.getByRole("textbox", { name: "Account ID" })).toBeDisabled();
  });

  test("the welcome page shows its text and links", async ({ page }) => {
    await page.goto("/welcome");
    await expect(
      page.getByRole("heading", { name: "Everyday apps that keep your data yours" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
      "href",
      "/signin",
    );
  });

  for (const path of [
    "/home",
    "/tasks",
    "/docs",
    "/settings/account",
    "/search",
    "/notifications",
    "/onboarding",
  ])
    test(`${path} shows the outline of the app`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("status", { name: /^Loading/ })).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(1);
    });

  test("the outline has a sidebar only where the app has one", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/tasks");
    await expect(page.locator(".shell-boot-sidebar")).toBeVisible();
    await page.goto("/slides");
    await expect(page.locator(".shell-boot-topbar")).toBeVisible();
    await expect(page.locator(".shell-boot-sidebar")).toHaveCount(0);
  });

  for (const path of ["/events/view", "/recipes/view", "/forms/f"])
    test(`${path} keeps a main landmark while opening a public link`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("main#main-content")).toBeVisible();
      await expect(page.getByRole("status").first()).toBeVisible();
    });
});

test("somebody who has never signed in here goes straight from / to the welcome page", async ({
  page,
}) => {
  // Held back, so only the page's own first script can have sent them on.
  await page.route("**/_next/static/chunks/**", () => {});
  await page.goto("/", { waitUntil: "commit" });
  await expect(page).toHaveURL("/welcome");
  await expect(
    page.getByRole("heading", { name: "Everyday apps that keep your data yours" }),
  ).toBeVisible();
});

test("a signed-out visit to a private app reaches sign-in before the scripts arrive", async ({
  page,
}) => {
  await page.route("**/_next/static/chunks/**", () => {});
  const path = "/tasks/inbox?q=family&view=list";
  await page.goto(path, { waitUntil: "commit" });
  await expect(page).toHaveURL(`/signin?next=${encodeURIComponent(path)}`);
  await expect(page.getByRole("textbox", { name: "Account ID" })).toBeVisible();
});

test("the sign-in card stays where it was when the scripts arrive", async ({ browser, page }) => {
  // Signed out and settled in both, so any difference in place is a jump.
  const still = await browser.newContext({
    javaScriptEnabled: false,
    viewport: page.viewportSize(),
  });
  const before = await still.newPage();
  await before.goto(new URL("/signin", test.info().project.use.baseURL).href);
  await page.goto("/signin");
  const field = (of: Page) => of.getByRole("textbox", { name: "Account ID" });
  await expect(field(page)).toBeEnabled();
  const [then, now] = [await field(before).boundingBox(), await field(page).boundingBox()];
  expect(Math.abs((then?.y ?? 0) - (now?.y ?? Number.NaN))).toBeLessThanOrEqual(2);
  await still.close();
});

/** The scripts and fonts that a page's own HTML asks for. */
async function firstLoad(page: Page, path: string) {
  const html = await (await page.request.get(path)).text();
  const scripts = [...new Set(html.match(/\/_next\/static\/chunks\/[^"'\\ ]+?\.js/g))];
  const sizes = await Promise.all(
    scripts.map(async (url) => (await (await page.request.get(url)).body()).length),
  );
  const fonts = new Set(html.match(/\/_next\/static\/media\/[^"'\\ ]+?\.woff2/g));
  return { kb: Math.round(sizes.reduce((sum, size) => sum + size, 0) / 1024), fonts: fonts.size };
}

/**
 * Kilobytes of script before compression. Over budget? Load what the first view does not show
 * with `import()`: an editor, a file format, a dialog. In a server component, import a
 * component from a "use client" file, never from the `@jeswr/suite-ui` index, which would send
 * all of it. Raise a number only for something that every visit to the page needs.
 */
for (const [path, budget] of Object.entries({
  "/signin": 2_800,
  "/home": 3_900,
  "/tasks": 4_400,
  "/docs": 4_000,
  "/notes": 4_200,
}))
  test(`${path} loads no more script than it needs, and one font`, async ({ page }) => {
    const { kb, fonts } = await firstLoad(page, path);
    test.info().annotations.push({ type: "script", description: `${kb} KB` });
    expect(kb).toBeLessThan(budget);
    expect(fonts).toBe(1);
  });
