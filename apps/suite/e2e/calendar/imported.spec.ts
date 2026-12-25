// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { accessible, eventEditor, prepareCalendar, saved } from "./fixtures";

// The clock stands at 12:00 on Sunday 1 November 2026.
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const INDEX = "settings/privateTypeIndex.ttl";
const when = (time: string) => `"${time}"^^<http://www.w3.org/2001/XMLSchema#dateTime>`;
const event = (id: string, name: string, start: string, end: string, more = "") =>
  `<#event-${id}> a <https://schema.org/Event>; <https://schema.org/name> "${name}"; <https://schema.org/startDate> ${when(start)}; <https://schema.org/endDate> ${when(end)}${more}.\n`;
/** One document that holds every event, registered as the Google Calendar import registers it. */
async function importFromGoogle(page: Page) {
  await page.goto("/calendar/week?d=2026-11-01");
  await expect(page.getByText(/events loaded/)).toBeAttached();
  const events =
    event("c", "Bins out", "2026-10-28T20:00:00Z", "2026-10-28T20:00:00Z") +
    event("a", "Choir rehearsal", "2026-11-01T17:00:00Z", "2026-11-01T18:30:00Z") +
    event(
      "b",
      "Pottery class",
      "2026-10-28T18:00:00Z",
      "2026-10-28T19:00:00Z",
      `; <https://schema.org/location> "Mill Lane studio"`,
    );
  await page.evaluate(
    async ({ index, events }) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Demo pod fixture is unavailable");
      const put = async (url: string, body: string) => {
        const headers = { "Content-Type": "text/turtle" };
        const response = await pod.fetch(url, { method: "PUT", headers, body });
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
      };
      const root = "https://alice.demo.pod/";
      await put(`${root}integrations/google-calendar/calendar/events.ttl`, events);
      const registered = await (await pod.fetch(root + index)).text();
      await put(
        root + index,
        `${registered}\n<#google> a <http://www.w3.org/ns/solid/terms#TypeRegistration>; <http://www.w3.org/ns/solid/terms#forClass> <https://schema.org/Event>; <http://www.w3.org/ns/solid/terms#instanceContainer> <../integrations/google-calendar/calendar/>.`,
      );
    },
    { index: INDEX, events },
  );
  // Shown at once, as after an import in another tab, and still there on another page.
  await expect(page.getByText(/^Choir rehearsal/).first()).toBeAttached();
  await page.goto("/calendar/agenda?d=2026-10-28");
  await expect(page.getByRole("button", { name: /^Choir rehearsal,/ })).toBeVisible();
}
const details = (page: Page) => page.locator(".cal-details");
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 640;
/** The sidebar is a drawer below 1024 px. */
const drawer = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;

test("events imported from Google are shown, open from their address and can't be changed", async ({
  page,
}) => {
  await importFromGoogle(page);
  await page.getByRole("button", { name: /^Pottery class,/ }).click();
  await expect(details(page)).toContainText("Mill Lane studio");
  await expect(details(page)).toContainText("Imported from Google. Change it there");
  await expect(details(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(details(page).getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await accessible(page);
  await page.reload();
  await expect(details(page).getByRole("heading", { name: "Pottery class" })).toBeVisible();
});

test("an imported calendar is listed apart and can be hidden", async ({ page }) => {
  await importFromGoogle(page);
  if (drawer(page)) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Imported from Google" })).toBeVisible();
  // No menu: it can't be renamed, exported to or deleted.
  const sidebar = page.locator(".cal-sidebar");
  await expect(sidebar.getByRole("button", { name: /Work/ })).toHaveCount(1);
  await expect(sidebar.getByRole("button", { name: /Google Calendar/ })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Show Google Calendar calendar" }).click();
  if (drawer(page)) await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Choir rehearsal,/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Team stand-up,/ }).first()).toBeVisible();
});

test("an imported event is duplicated into a calendar of one's own", async ({ page }) => {
  await importFromGoogle(page);
  const choir = page.getByRole("button", { name: /^Choir rehearsal,/ });
  await choir.click();
  await details(page).getByRole("button", { name: "Duplicate", exact: true }).click();
  const form = eventEditor(page);
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Choir rehearsal");
  const target = form.getByRole("combobox", { name: "Calendar", exact: true });
  await expect(target).not.toHaveValue("");
  await expect(target.getByRole("option", { name: "Google Calendar" })).toHaveCount(0);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(choir).toHaveCount(2);
});

test("an imported event can't be dragged", async ({ page }) => {
  test.skip(
    (page.viewportSize()?.width ?? 1280) < 640,
    "events are dragged with a mouse on a wide window",
  );
  await importFromGoogle(page);
  await page.goto("/calendar/week?d=2026-11-01");
  // One that ends as it starts, which Google allows, still has a place in the day.
  await expect(page.getByRole("button", { name: /^Bins out, 20:00/ })).toBeVisible();
  const chip = page.getByRole("button", { name: /^Choir rehearsal, 17:00–18:30,/ });
  await chip.scrollIntoViewIfNeeded();
  await expect(chip.locator(".cal-resize-handle")).toHaveCount(0);
  const box = await chip.boundingBox();
  if (!box) throw new Error("Nothing to drag");
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 106, { steps: 8 });
  await expect(page.locator(".cal-drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expect(chip).toBeVisible();
});
