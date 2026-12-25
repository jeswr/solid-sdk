// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import AxeBuilder from "@axe-core/playwright";
import { serializeTrip } from "@jeswr/solid-trips";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const file = "https://friends.demo.pod/trips/coast.ttl";
const invite = "/trips?" + new URLSearchParams({ trip: file });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page, name: string) => dialog(page).getByLabel(name, { exact: true });
const select = async (page: Page, command: string) => {
  await button(page, "More actions for this trip").click();
  await page.getByRole("menuitem", { name: command, exact: true }).click();
};
const sharing = async (page: Page) => {
  if (await button(page, "Share").isVisible()) await button(page, "Share").click();
  else await select(page, "Share");
  return dialog(page);
};

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

test("restores the named editor on Undo and lets the owner remove them", async ({ page }) => {
  const guest = "https://guest.demo.pod/profile#me";
  await page.goto("/trips");
  const link = page.getByRole("link", { name: "A long weekend in Lisbon", exact: true });
  await link.click();
  await expect(button(page, "Actions for Flight to Lisbon")).toBeVisible();
  const share = await sharing(page);
  const picker = share.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(guest);
  await picker.press("Enter");
  await share.getByRole("radio", { name: "Editor", exact: true }).check();
  await share.getByRole("button", { name: /^Share( anyway)?$/ }).click();
  const role = share.getByRole("listitem", { name: guest, exact: true }).getByRole("combobox");
  await expect(role).toContainText("Editor");
  await share.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();
  await select(page, "Delete");
  await expect(link).toHaveCount(0);
  await button(page, "Undo").click();
  await link.click();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();
  await page.reload();
  await expect(button(page, "Actions for Flight to Lisbon")).toBeVisible();
  await sharing(page);
  await expect(role).toContainText("Editor");
  await role.click();
  await page.getByRole("option", { name: "Remove access", exact: true }).click();
  await expect(role).toHaveCount(0);
  await share.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await expect(button(page, "Actions for Flight to Lisbon")).toBeVisible();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toHaveCount(0);
});

type Permission = "edit" | "view" | "none" | "refuse";
const permission = (page: Page, role: Permission) =>
  page.evaluate((role) => sessionStorage.setItem("editor-fixture-role", role), role);
const writes = (page: Page) =>
  page.evaluate(() => Number(sessionStorage.getItem("editor-fixture-writes")));

/** Change only what the other demo account returns. Use the SDK's trip and real conditional writes. */
async function editor(page: Page) {
  const turtle = await serializeTrip({
    id: file + "#it",
    name: "Along the coast",
    startDate: "2035-07-01",
    endDate: "2035-07-07",
    reservations: [],
  });
  await page.addInitScript(
    ({ file, turtle }) => {
      let pod: typeof window.__suiteDemoPod;
      Object.defineProperty(window, "__suiteDemoPod", {
        get: () => pod,
        set(next: NonNullable<typeof pod>) {
          if (next === pod) return;
          const fetch = next.fetch;
          const offered: typeof fetch = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            if (url !== file) return fetch(input, init);
            if (!navigator.onLine) throw new TypeError("Offline");
            const request = new Request(input, init);
            const role = sessionStorage.getItem("editor-fixture-role") ?? "edit";
            const n = Number(sessionStorage.getItem("editor-fixture-writes"));
            const etag = '"trip-' + n + '"';
            if (request.method === "PUT") {
              sessionStorage.setItem("editor-fixture-writes", String(n + 1));
              if (role !== "edit") return new Response(null, { status: 403 });
              if (request.headers.get("if-match") !== etag)
                return new Response(null, { status: 412 });
              sessionStorage.setItem("editor-fixture-trip", await request.text());
              return new Response(null, { status: 204 });
            }
            if (role === "none") return new Response(null, { status: 403 });
            const canWrite = role === "edit" || role === "refuse";
            return new Response(
              request.method === "HEAD"
                ? null
                : (sessionStorage.getItem("editor-fixture-trip") ?? turtle),
              {
                headers: {
                  etag,
                  "content-type": "text/turtle",
                  "wac-allow": canWrite ? 'user="read write",public=""' : 'user="read",public=""',
                },
              },
            );
          };
          pod = Object.assign(next, { fetch: offered });
        },
      });
    },
    { file, turtle },
  );
  await page.goto(invite);
  await expect(button(page, "Edit trip")).toBeEnabled();
}
async function offline(page: Page) {
  await page.context().setOffline(true);
  await expect(page.getByText(/^Offline copy/)).toBeVisible();
}
const changes = (page: Page) => page.getByLabel("Your changes", { exact: true });

test("a refused save offers the editor's exact typing for copying", async ({ page }) => {
  await editor(page);
  await button(page, "Edit trip").press("Enter");
  const name = field(page, "Trip name");
  await name.fill("  Coast by train  ");
  await field(page, "Notes").fill("Find the platform\nAsk about bags");
  await permission(page, "refuse");
  await button(page, "Save changes").press("Enter");
  await button(page, "Open what you typed").press("Enter");
  await expect(name).toHaveValue("  Coast by train  ");
  await expect(field(page, "Notes")).toHaveValue("Find the platform\nAsk about bags");
  await expect(button(page, "Save changes")).toBeDisabled();
  await expect(dialog(page)).toContainText("Copy what you want to keep");
  expect(await writes(page)).toBe(1);
});

test("an offline editor can add a booking but never attach the owner's private tickets", async ({
  page,
  context,
}) => {
  await editor(page);
  await offline(page);
  await button(page, "Add booking").press("Enter");
  await field(page, "Flight number").fill("EX 28");
  await field(page, "To").fill("Porto");
  await field(page, "Confirmation number").fill("EDIT21");
  await expect(dialog(page).getByRole("button", { name: "Add a ticket" })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Add booking", exact: true }).press("Enter");
  const flight = page.getByRole("article", { name: "Flight to Porto", exact: true });
  await expect(flight).toContainText("EDIT21");
  await expect(page.getByText(/^Your changes are on this device/)).toBeVisible();
  expect(await writes(page)).toBe(0);
  await context.setOffline(false);
  await expect(page.getByText(/^Your changes are on this device/)).toHaveCount(0);
  await expect.poll(() => writes(page)).toBe(1);
  await page.reload();
  await expect(flight).toContainText("EDIT21");
  await expect(flight).toContainText("Not checked by its owner");
});

for (const role of ["view", "none"] as const)
  test(
    "offline typing survives a change of access to " + role + " and needs an explicit retry",
    async ({ page, context }) => {
      await editor(page);
      await offline(page);
      await button(page, "Edit trip").click();
      await field(page, "Trip name").fill("Western coast");
      await field(page, "Notes").fill("Keep a paper map");
      await button(page, "Save changes").click();
      await expect(page.getByText(/^Your changes are on this device/)).toBeVisible();
      await permission(page, role);
      await context.setOffline(false);
      await expect(changes(page)).toHaveValue(/Western coast/);
      await expect(changes(page)).toHaveValue(/Keep a paper map/);
      await expect(button(page, "Edit trip")).toHaveCount(0);
      await expect(button(page, "Retry my changes")).toHaveCount(0);
      const before = page.getByRole("heading", { name: "Along the coast", level: 1 });
      if (role === "none") await expect(before).toHaveCount(0);
      else await expect(before).toBeVisible();
      expect(await writes(page)).toBe(0);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.reload();
      await expect(changes(page)).toHaveValue(/Western coast/);
      await permission(page, "edit");
      await page.reload();
      await expect(before).toBeVisible();
      const retry = button(page, "Retry my changes");
      await expect(retry).toBeEnabled();
      expect(await writes(page)).toBe(0);
      await retry.press("Enter");
      await expect(page.getByRole("heading", { name: "Western coast", level: 1 })).toBeVisible();
      await expect(changes(page)).toHaveCount(0);
      expect(await writes(page)).toBe(1);
    },
  );

test("returns the editor’s packing text if the owner closes the trip during entry", async ({
  page,
}) => {
  await editor(page);
  await page.getByText("Packing list", { exact: true }).click();
  const input = page.getByLabel("Add to the packing list", { exact: true });
  const line = "  Tickets for the ferry  ";
  await input.fill(line);
  await permission(page, "none");
  await input.press("Enter");
  await expect(page.getByLabel("Unsaved packing items")).toHaveValue(line);
  await expect(page.getByRole("heading", { name: "Along the coast" })).toHaveCount(0);
  expect(await writes(page)).toBe(0);
  await button(page, "Discard packing text").press("Enter");
  await button(page, "Keep editing").press("Enter");
  await expect(page.getByLabel("Unsaved packing items")).toHaveValue(line);
});
