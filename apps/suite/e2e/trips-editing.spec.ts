// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { readAccessModes } from "@jeswr/pod-access/roles";
import { readSharedTrip, serializeTrip, type Trip } from "@jeswr/solid-trips";
import { expect, type Page, test } from "@playwright/test";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { seedDemoSession } from "./demo-session";
import { bookingFiles, disconnectTab, shareWithEditor } from "./trips-demo";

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
async function editor(page: Page, original?: Trip) {
  const turtle = await serializeTrip(
    original
      ? { ...original, id: file + "#it" }
      : {
          id: file + "#it",
          name: "Along the coast",
          startDate: "2035-07-01",
          endDate: "2035-07-07",
          reservations: [],
        },
  );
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
            const guest = window as Window & { currentTripRole?(): Promise<Permission> };
            const role =
              (await guest.currentTripRole?.()) ??
              sessionStorage.getItem("editor-fixture-role") ??
              "edit";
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

/** The SDK in this test can read only the browser's own demo pod. */
function demoReader(page: Page): typeof fetch {
  return async (input, init) => {
    const { url, method, headers } = new Request(input, init);
    if (!url.startsWith(DEMO_ROOT) || !["GET", "HEAD"].includes(method))
      throw new Error("Expected a read of the owner's demo pod");
    const data = await page.evaluate(
      async ({ url, method, headers }) => {
        const pod = window.__suiteDemoPod;
        if (!pod) throw new Error("Missing demo pod");
        const result = await pod.fetch(url, { method, headers });
        return {
          status: result.status,
          headers: Object.fromEntries(result.headers),
          text: result.body ? await result.text() : null,
        };
      },
      { url, method, headers: Object.fromEntries(headers) },
    );
    return new Response(data.text, { status: data.status, headers: data.headers });
  };
}

test("removing an offline editor keeps their draft and sends only the owner's private ticket", async ({
  page,
  context,
}) => {
  const guest = "https://guest.demo.pod/profile#me";
  await page.goto("/trips");
  await page.getByRole("link", { name: "A long weekend in Lisbon", exact: true }).click();
  await expect(button(page, "Actions for Flight to Lisbon")).toBeEnabled();
  const name = new URL(page.url()).searchParams.get("trip");
  if (!name) throw new Error("Expected the trip's file name");
  const trip = new URL("trips/" + name, DEMO_ROOT).href;
  const settings = await sharing(page);
  const people = settings.getByRole("combobox", { name: "Add people", exact: true });
  await people.fill(guest);
  await people.press("Enter");
  await settings.getByRole("button", { name: /^Share( anyway)?$/ }).click();
  const guestRole = (page: Page) =>
    page.getByRole("listitem", { name: guest, exact: true }).getByRole("combobox");
  await expect(guestRole(page)).toContainText("Viewer");
  await guestRole(page).click();
  await page.getByRole("option", { name: "Editor", exact: true }).click();
  await expect(guestRole(page)).toContainText("Editor");
  await button(page, "Done").click();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();

  // A second device stays connected. Its ACLs decide what the invited browser may do.
  const owner = await context.newPage();
  await seedDemoSession(owner);
  await owner.goto(page.url());
  await expect(button(owner, "Actions for Flight to Lisbon")).toBeEnabled();
  const fetch = demoReader(owner);
  const others = async (url: string) =>
    (await readAccessModes(url, { fetch, root: DEMO_ROOT })).resource.filter(
      ({ agent }) => agent.type !== "webid" || agent.id !== DEMO_WEBID,
    );
  const currentRole = async (): Promise<Permission> => {
    const person = (await others(trip)).find(
      ({ agent }) => agent.type === "webid" && agent.id === guest,
    );
    if (!person?.modes.includes("read")) return "none";
    return person.modes.includes("write") ? "edit" : "view";
  };
  expect(await currentRole()).toBe("edit");
  const original = await readSharedTrip(fetch, trip);
  // Both legs share the same confirmation number. Check the flight the owner edits.
  const flight = original.bookings.find((item) => item.number === "EX204");
  if (!flight) throw new Error("Expected the Lisbon booking");
  expect(flight.reservationNumber).toBe("EX4Q8R");
  const booking = new URL(flight.id);
  booking.hash = "";
  expect(await others(booking.href)).toEqual([
    { agent: { type: "webid", id: guest }, modes: ["read"] },
  ]);
  const invited = await context.newPage();
  await seedDemoSession(invited);
  await invited.exposeFunction("currentTripRole", currentRole);
  await editor(invited, original.trip);
  const reconnectGuest = await disconnectTab(invited);
  await expect(invited.getByText(/^Offline copy/)).toBeVisible();
  await button(invited, "Add booking").press("Enter");
  await field(invited, "To").fill("Porto");
  await field(invited, "Confirmation number").fill("WAIT42");
  await dialog(invited).getByRole("button", { name: "Add booking", exact: true }).press("Enter");
  await expect(invited.getByText(/^Your changes are on this device/)).toBeVisible();

  const reconnectOwner = await disconnectTab(page);
  const notice = page.getByText(/^We couldn't reach your pod, so these are your trips/);
  await expect(notice).toContainText("You can make changes here");
  await button(page, "Actions for Flight to Lisbon").press("Enter");
  await page.getByRole("menuitem", { name: "Edit", exact: true }).press("Enter");
  await field(page, "Confirmation number").fill("ROOM97");
  await dialog(page)
    .locator("input[type=file]")
    .setInputFiles({
      name: "Window seat.pdf",
      mimeType: "application/pdf",
      buffer: readFileSync("public/samples/drive/flight-ex4q8r.pdf"),
    });
  await expect(dialog(page)).toContainText("On this device");
  await button(page, "Save changes").press("Enter");
  await expect(notice).toContainText("Your changes are on this device");

  await sharing(owner);
  await guestRole(owner).click();
  await owner.getByRole("option", { name: "Remove access", exact: true }).click();
  await expect(guestRole(owner)).toHaveCount(0);
  await button(owner, "Done").click();
  expect(await currentRole()).toBe("none");
  expect(await others(booking.href)).toEqual([]);
  await reconnectGuest();
  await expect(changes(invited)).toHaveValue(/WAIT42/);
  expect(await writes(invited)).toBe(0);
  await reconnectOwner();
  await expect(notice).toBeHidden();
  await expect
    .poll(async () => (await (await fetch(booking)).text()).includes("ROOM97"))
    .toBe(true);
  await page.reload();
  await expect(button(page, "Ticket for Flight to Lisbon")).toBeVisible();
  await expect(changes(invited)).toHaveValue(/WAIT42/);
  expect(await currentRole()).toBe("none");
  expect(await others(booking.href)).toEqual([]);
  expect(await (await fetch(booking)).text()).not.toMatch(
    /Window seat|ticketToken|pending-ticket:|\/tickets\//,
  );
  const ticketFiles = await page.evaluate(
    () =>
      window.__suiteDemoPod
        ?.snapshot()
        .resources.flatMap(([url]) =>
          /\/trips\/(tickets|ticket-lists)\/[^/]+\.(pdf|ttl)$/.test(url) ? [url] : [],
        ) ?? [],
  );
  expect(ticketFiles).toHaveLength(2);
  for (const url of ticketFiles) expect(await others(url)).toEqual([]);
});

test("after reload a shared trip reports the files it keeps and checks before deleting a selected one", async ({
  page,
}) => {
  await page.goto("/trips");
  const name = "A long weekend in Lisbon";
  await page.getByRole("link", { name, exact: true }).click();
  await expect(button(page, "Actions for Flight to Lisbon")).toBeVisible();
  await shareWithEditor(page);
  await page.reload();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();
  await select(page, "Delete");
  const notice = page.getByRole("region", { name: "Kept bookings" });
  await expect(notice).toContainText("Kept 3 bookings");
  await expect(notice).toContainText("trips/reservations");
  const hotel = notice.getByRole("button", { name: "Delete Casa da Aurora (fictional)" });
  await hotel.press("Enter");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Casa da Aurora (fictional)");
  await expect(confirm.getByRole("button", { name: "Keep booking" })).toBeFocused();
  await confirm.getByRole("button", { name: "Keep booking" }).press("Enter");
  await expect(notice).toContainText("Kept 3 bookings");
  await hotel.press("Enter");
  await confirm.getByRole("button", { name: "Delete booking" }).press("Enter");
  await expect(notice).toContainText("Kept 2 bookings");
  await expect(hotel).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await notice.getByRole("button", { name: "Dismiss" }).press("Enter");
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(button(page, "New trip")).toBeEnabled();
  expect(await bookingFiles(page)).toBe(5);
});
