// AUTHORED-BY Codex GPT-6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

test.beforeEach(async ({ page }) => {
  await page.route("**/__connect-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__connect-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod reset blocked"));
    });
  });
  await page.unroute("**/__connect-test-reset");
});

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
  expect(await page.getByRole("heading", { level: 1 }).count()).toBe(1);
  expect(await page.locator(".hm-connect").innerText()).not.toMatch(
    /https?:|\bRDF\b|\bcontainer\b|Type Index/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function connection(page: Page, id: string) {
  return page.evaluate(
    (id) =>
      JSON.parse(
        localStorage.getItem(
          `suite.connectors.v2:${JSON.stringify(["https://alice.demo.pod/profile/card#me", id])}`,
        ) ?? "null",
      ),
    id,
  );
}

test("catalogue filters use the URL, search matches descriptions, n focuses search and cards fit the viewport", async ({
  page,
}, info) => {
  await page.goto("/connect?domain=media");
  await expect(page.getByRole("heading", { level: 1, name: "Connect services" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Media", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("heading", { name: "Spotify", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "GitHub", exact: true })).toHaveCount(0);
  await expect(page.getByText("Coming soon", { exact: true })).toHaveCount(0);
  const media = page.getByRole("button", { name: "Media", exact: true });
  await media.focus();
  await page.evaluate(() => localStorage.setItem("suite.settings.shortcuts", "off"));
  await page.keyboard.press("n");
  await expect(media).toBeFocused();
  await page.evaluate(() => localStorage.setItem("suite.settings.shortcuts", "on"));
  await page.keyboard.press("n");
  const search = page.getByRole("searchbox", { name: "Search services" });
  await expect(search).toBeFocused();
  await search.fill("VIEWING HISTORY");
  await expect(page.locator(".hm-connect-card")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Netflix", exact: true })).toBeVisible();
  await search.fill("n");
  await expect(search).toHaveValue("n");
  await search.fill("");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page).toHaveURL("/connect");
  const columns = await page
    .locator(".hm-connect-grid")
    .first()
    .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
  expect(columns).toBe(
    (info.project.use.viewport?.width ?? 0) >= 1280
      ? 3
      : (info.project.use.viewport?.width ?? 0) >= 768
        ? 2
        : 1,
  );
  await accessible(page);
});

test("sample data is only added when asked for, keeps its URLs when repeated and goes again in one click", async ({
  page,
}) => {
  const add = async () => {
    await page.getByText("See an example with sample data").click();
    await page.getByRole("button", { name: "Add sample data" }).click();
    const added = page.getByRole("heading", { name: "Added 25 items to Music" });
    await expect(added).toBeFocused();
  };
  await page.goto("/connect/spotify");
  await accessible(page);
  await add();
  await expect(page.getByRole("link", { name: "Open Music" })).toHaveAttribute("href", "/music");
  await expect(page.getByRole("link", { name: "See in Media" })).toHaveAttribute(
    "href",
    "/home/media",
  );
  const first = await connection(page, "spotify");
  expect(first).toMatchObject({ mode: "demo", lastOutcome: "ok", resourceUrls: [] });
  expect(first.demoResourceUrls).toHaveLength(10);
  await accessible(page);

  await page.goto("/connect");
  const card = page.getByRole("article", { name: "Spotify", exact: true });
  await expect(card.getByText("Synced just now with sample data")).toBeVisible();
  await card
    .getByRole("link", { name: /Spotify$/ })
    .last()
    .click();
  await page.getByRole("button", { name: "Remove sample data" }).click();
  await expect(page.getByText("Sample data removed.", { exact: true })).toBeFocused();
  await accessible(page);
  expect((await connection(page, "spotify")).demoResourceUrls).toEqual([]);

  await add();
  expect((await connection(page, "spotify")).demoResourceUrls).toEqual(first.demoResourceUrls);
});

test("Netflix accepts its CSV fixture, reports one malformed row and can retry an invalid export", async ({
  page,
}) => {
  await page.goto("/connect/netflix");
  await expect(page.getByRole("link", { name: /^Open Netflix/ })).toBeVisible();
  await accessible(page);
  await page.getByLabel(/Drop your Netflix file here/).setInputFiles({
    name: "NetflixViewingHistory.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Title,Date\nExample Movie,10/25/2026\nExample Episode,10/26/2026\nBad row,10/27/2026,extra\n",
    ),
  });
  await expect(page.getByRole("heading", { name: "Added 2 items to Media" })).toBeVisible();
  await expect(
    page.getByText("1 item couldn't be read and was skipped.", { exact: true }),
  ).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Add another file" }).click();
  await page.getByLabel(/Drop your Netflix file here/).setInputFiles({
    name: "NetflixViewingHistory (1).csv",
    mimeType: "text/csv",
    buffer: Buffer.from('Title,Date\n"unfinished'),
  });
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  expect((await connection(page, "netflix")).lastOutcome).toBe("error");
  await accessible(page);
  await page.goto("/connect");
  await expect(page.getByText("Last sync incomplete", { exact: true })).toBeVisible();
});

test("Calendar-only Takeout reports Calendar and links to its Home domain", async ({ page }) => {
  await page.goto("/connect/google-takeout");
  await page.getByLabel(/Drop your Google Takeout file here/).setInputFiles({
    name: "MyActivity.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([{ header: "Calendar", title: "Meeting", time: "2026-11-01T12:00:00Z" }]),
    ),
  });
  await expect(page.getByRole("heading", { name: "Added 1 item to Calendar" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See in Calendar" })).toHaveAttribute(
    "href",
    "/home/calendar",
  );
  await expect(page.getByRole("link", { name: "See in Documents" })).toHaveCount(0);
  await accessible(page);
});

test("offline catalogue disables every action and the flow is replaced until reconnection", async ({
  page,
  context,
}) => {
  await page.goto("/connect");
  await expect(page.getByRole("heading", { level: 1, name: "Connect services" })).toBeVisible();
  await context.setOffline(true);
  const actions = page.locator(".hm-connect-card-action button");
  expect(await actions.count()).toBeGreaterThan(18);
  for (const action of await actions.all()) await expect(action).toBeDisabled();
  await expect(page.getByLabel(/Drop a file you downloaded/)).toBeDisabled();
  await expect(
    page.getByText("You're offline. Reconnect to connect services.", { exact: true }),
  ).toBeVisible();
  await accessible(page);
  await context.setOffline(false);
  await expect(
    page.getByText("You're offline. Reconnect to connect services.", { exact: true }),
  ).toHaveCount(0);
  await page.goto("/connect/spotify");
  const picker = page.getByLabel(/Drop your Spotify file here/);
  await expect(picker).toBeEnabled();
  await context.setOffline(true);
  await expect(
    page.getByRole("heading", { name: "Connecting services needs a connection" }),
  ).toBeVisible();
  await expect(picker).toHaveCount(0);
  await accessible(page);
  await context.setOffline(false);
  await expect(picker).toBeEnabled();
});

test("unknown connectors are not found", async ({ page }) => {
  const response = await page.goto("/connect/not-a-service");
  expect(response?.status()).toBe(404);
});

test("cancelling a pending file import preserves incomplete status across reload", async ({
  page,
}) => {
  await page.goto("/connect/netflix");
  await page.evaluate(() => {
    // A source that has not produced its first bytes makes cancellation
    // observable without timing sleeps or changing production session code.
    File.prototype.stream = () => new ReadableStream<Uint8Array<ArrayBuffer>>();
  });
  await page.getByLabel(/Drop your Netflix file here/).setInputFiles({
    name: "NetflixViewingHistory.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Title,Date\nExample,10/25/2026\n"),
  });
  await expect(page.getByRole("progressbar", { name: "Import progress" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Adding your data" })).toBeFocused();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Last sync incomplete" })).toBeVisible();
  expect((await connection(page, "netflix")).lastOutcome).toBe("incomplete");
  await accessible(page);
  await page.goto("/connect");
  await expect(page.getByText("Last sync incomplete", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Last sync incomplete", { exact: true })).toBeVisible();
});

test("a service that isn't set up here says so, and its sample lands in Home", async ({ page }) => {
  await page.goto("/connect");
  await page.getByText(/^Not available here yet/).click();
  await page.getByRole("link", { name: /Discord$/ }).click();
  await expect(page.getByRole("heading", { name: "Not available here yet" })).toBeVisible();
  await accessible(page);
  await page.getByText("See an example with sample data").click();
  await page.getByRole("button", { name: "Add sample data" }).click();
  await expect(page.getByRole("heading", { name: "Added 3 items to Socials" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See in Socials" })).toHaveAttribute(
    "href",
    "/home/socials",
  );
  await accessible(page);
});

test("GitHub asks for an access key, refuses anything else and never keeps it", async ({
  page,
}) => {
  const key = `github_pat_${"a1B2".repeat(10)}`;
  const sent: string[] = [];
  await page.route("https://api.github.com/**", (route) => {
    sent.push(route.request().headers().authorization ?? "");
    return route.fulfill({
      status: 401,
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      json: { message: "Bad credentials" },
    });
  });
  await page.goto("/connect/github");
  await accessible(page);
  const field = page.getByLabel("Access key");
  await field.fill("not a key");
  await field.press("Enter");
  await expect(page.getByText(/That isn't a GitHub access key/)).toBeVisible();
  await expect(field).toBeFocused();
  expect(sent).toEqual([]);
  await field.fill(key);
  await field.press("Enter");
  await expect(page.getByRole("heading", { name: "GitHub sync didn't finish" })).toBeFocused();
  await expect(page.locator(".hm-connect-result")).toContainText("GitHub didn't accept");
  await accessible(page);
  expect(sent.length).toBeGreaterThan(0);
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain(key);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(field).toHaveValue("");
});
