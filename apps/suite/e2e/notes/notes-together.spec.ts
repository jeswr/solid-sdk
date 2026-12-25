// AUTHORED-BY Claude Opus 5.6
import type { Page } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { audit, capture, expect, openNote, test } from "../fixtures/notes";

const lines = (count: number) => Array.from({ length: count }, (_, i) => `Line ${i + 1}`);
const noteBody = (page: Page) => page.getByRole("textbox", { name: "Note body", exact: true });

test("a change made elsewhere comes in under someone's hands without moving them", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await capture(page, "Long list", lines(60).join("\n"));
  const other = await context.newPage();
  await other.goto("/notes");
  const dialog = await openNote(page, "Long list");
  await openNote(other, "Long list");
  const here = noteBody(page);
  const line = here.getByText("Line 40", { exact: true });
  await line.scrollIntoViewIfNeeded();
  await line.click();
  await page.keyboard.press("End");
  const top = () => here.getByText(/^Line 40/).evaluate((at) => at.getBoundingClientRect().top);
  const before = await top();

  await noteBody(other).getByText("Line 1", { exact: true }).click();
  await other.keyboard.press("End");
  for (const text of ["also", "these", "lines"]) {
    await other.keyboard.press("Enter");
    await other.keyboard.type(text);
  }
  await expect(here).toContainText("Line 1alsotheselines");
  // It says so, where a screen reader hears it, and takes neither the focus nor the place.
  const news = dialog.locator(".notes-news");
  await expect(news).toHaveText(/\S/);
  await expect(news).toHaveAttribute("aria-live", "polite");
  await expect(here).toBeFocused();
  expect(Math.abs((await top()) - before)).toBeLessThan(3);
  // The caret is where it was.
  await page.keyboard.type(" and mine");
  await expect(here).toContainText("Line 40 and mine");
  await expect(noteBody(other)).toContainText("Line 40 and mine");
  await expect(here).toContainText("Line 1alsotheselines");
  await page.screenshot({ path: test.info().outputPath("owner.png") });
  await audit(page, "a change came in");
  await other.close();
});

test("someone reading a shared note sees it change, and is told once it is gone", async ({
  page,
}) => {
  const url = "https://bea.example/notes/trip.ttl";
  let body = "<p>Tent</p>";
  let version = 1;
  let gone = false;
  const asked: string[] = [];
  await page.route("https://bea.example/**", async (route) => {
    const request = route.request();
    asked.push(`${request.method()} ${request.url()}`);
    expect(request.headers().authorization).toBeUndefined();
    if (request.url() !== url || gone)
      return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } });
    await route.fulfill({
      headers: {
        "access-control-allow-origin": "*",
        "access-control-expose-headers": "ETag, WAC-Allow",
        "content-type": "text/turtle",
        etag: `"${version}"`,
        "wac-allow": 'user="read",public="read"',
      },
      body: `<${url}#it> a <https://jeswr.org/ns/pod-docs#Document>;
        <http://purl.org/dc/terms/title> "Trip";
        <https://jeswr.org/ns/pod-docs#body> ${JSON.stringify(body)};
        <https://jeswr.org/ns/pod-docs#format> "text/html".`,
    });
  });
  await page.goto(`/notes/n/${encodeRef(url)}`);
  await expect(page.getByRole("heading", { name: "Trip", exact: true })).toBeVisible();
  await expect(page.getByText("Tent", { exact: true })).toBeVisible();
  const tent = () =>
    page.getByText("Tent", { exact: true }).evaluate((at) => at.getBoundingClientRect().top);
  const before = await tent();
  body = "<p>Tent</p><p>Rope</p>";
  version = 2;
  await expect(page.getByText("Rope", { exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(page.locator(".notes-news")).toHaveText("New changes came in");
  expect(await tent()).toBe(before);
  await page.screenshot({ path: test.info().outputPath("reader.png") });
  await audit(page, "a shared note changed");
  gone = true;
  await expect(page.getByText("Its owner moved or deleted this note.")).toBeVisible({
    timeout: 12_000,
  });
  // Only this note was read, and nothing of its neighbours.
  expect(new Set(asked.filter((line) => line.includes("/notes/")))).toEqual(
    new Set([`GET ${url}`, `HEAD ${url}`]),
  );
});
