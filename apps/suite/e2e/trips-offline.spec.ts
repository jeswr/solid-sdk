// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { disconnectTab } from "./trips-demo";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const press = (page: Page, name: string) => button(page, name).press("Enter");
const field = (page: Page, name: string) =>
  page.getByRole("dialog").getByLabel(name, { exact: true });
async function choose(page: Page, action: string, item: string) {
  await press(page, action);
  await page.getByRole("menuitem", { name: item, exact: true }).press("Enter");
}
const pending = (page: Page) =>
  page.evaluate(
    () => Object.keys(localStorage).filter((key) => key.startsWith("trips:changes:")).length,
  );
const message = (page: Page) =>
  page.getByText(/^We couldn't reach your pod, so these are your trips/);
async function disconnect(page: Page) {
  await page.context().setOffline(true);
  await expect(message(page)).toContainText("You can make changes here");
}
async function caughtUp(page: Page) {
  await expect(message(page)).toBeHidden();
  await expect.poll(() => pending(page)).toBe(0);
  await expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
}
async function lisbon(page: Page) {
  await page.getByRole("link", { name: "A long weekend in Lisbon", exact: true }).click();
  await expect(page.getByRole("article", { name: "Flight to Lisbon", exact: true })).toBeVisible();
}
async function rename(page: Page, name: string) {
  await choose(page, "More actions for this trip", "Edit trip");
  await field(page, "Trip name").fill(name);
  await press(page, "Save changes");
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/trips");
  await expect(button(page, "New trip")).toBeEnabled();
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});

test("an offline ticket opens after reloading and reaches only the owner's ticket files", async ({
  page,
  context,
}) => {
  await lisbon(page);
  await page.reload();
  await expect(button(page, "Actions for Flight to Lisbon")).toBeVisible();
  await disconnect(page);
  await choose(page, "Actions for Flight to Lisbon", "Edit");
  await field(page, "Confirmation number").fill("WALK91");
  const buffer = readFileSync("public/samples/drive/flight-ex4q8r.pdf");
  await page.getByRole("dialog").locator("input[type=file]").setInputFiles({
    buffer,
    name: "Weekend pass.pdf",
    mimeType: "application/pdf",
  });
  await expect(page.getByRole("dialog")).toContainText("On this device");
  await press(page, "Save changes");
  await expect(message(page)).toContainText("Your changes are on this device");
  await expect.poll(() => pending(page)).toBe(1);
  await page.reload();
  const flight = page.getByRole("article", { name: "Flight to Lisbon", exact: true });
  await expect(flight).toContainText("WALK91");
  const open = async () => {
    await press(page, "Ticket for Flight to Lisbon");
    const pdf = page.getByRole("link", { name: "Open PDF in a new tab" });
    await expect(pdf).toHaveAttribute("href", /^blob:/);
    expect(
      await pdf.evaluate(
        async (link: HTMLAnchorElement) => (await (await fetch(link.href)).blob()).size,
      ),
    ).toBe(buffer.length);
    await page.keyboard.press("Escape");
  };
  await open();
  await context.setOffline(false);
  await caughtUp(page);
  await expect(flight).toContainText("WALK91");
  // Keep using the just-uploaded ticket in this tab before a fresh read of the booking.
  await choose(page, "Actions for Flight to Lisbon", "Edit");
  await field(page, "Confirmation number").fill("WALK92");
  await press(page, "Save changes");
  await expect(flight).toContainText("WALK92");
  await caughtUp(page);
  await page.reload();
  await expect(flight).toContainText("WALK92");
  await open();
  const files = await page.evaluate(() => {
    const items = window.__suiteDemoPod?.snapshot().resources ?? [];
    const read = (part: string) =>
      items
        .filter(([url]) => url.includes("/trips/" + part + "/") && !url.endsWith(".acl"))
        .map(([, file]) => new TextDecoder().decode(file.body));
    return {
      booking: read("reservations").find((text) => text.includes("WALK92")),
      lists: read("ticket-lists"),
      tickets: read("tickets").length,
    };
  });
  expect(files.tickets).toBe(1);
  expect(files.booking).toBeTruthy();
  expect(files.booking).not.toMatch(/Weekend pass|ticketToken|pending-ticket:|\/tickets\//);
  expect(files.lists).toHaveLength(1);
  expect(files.lists[0]).toContain("Weekend pass");
  expect(files.lists[0]).not.toContain("pending-ticket:");
});

test("a new trip, packing list and booking survive offline and are sent once", async ({
  page,
  context,
}) => {
  await disconnect(page);
  await press(page, "New trip");
  await field(page, "Trip name").fill("Alpine walk");
  await field(page, "First day").fill("2035-08-01");
  await field(page, "Last day").fill("2035-08-05");
  await press(page, "Create trip");
  const heading = page.getByRole("heading", { level: 1, name: "Alpine walk" });
  await expect(heading).toBeVisible();
  await page.getByText("Packing list", { exact: true }).click();
  const input = page.getByLabel("Add to the packing list", { exact: true });
  await input.fill("Raincoat");
  await input.press("Enter");
  const coat = page.getByRole("checkbox", { name: "Raincoat", exact: true });
  await coat.press("Space");
  await expect(coat).toBeChecked();
  await choose(page, "Add bookings", "Enter the details");
  await field(page, "To").fill("Zurich");
  await field(page, "Flight number").fill("EX 14");
  await field(page, "Confirmation number").fill("ZRH93");
  await press(page, "Add booking");
  const flight = page.getByRole("article", { name: "Flight to Zurich", exact: true });
  await expect(flight).toContainText("ZRH93");
  await expect(message(page)).toContainText("Your changes are on this device");
  await expect.poll(() => pending(page)).toBe(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await context.setOffline(false);
  await caughtUp(page);
  await expect(heading).toBeVisible();
  await page.reload();
  await expect(flight).toContainText("ZRH93");
  await page.getByText("Packing list", { exact: true }).click();
  await expect(coat).toBeChecked();
  await page.getByRole("link", { name: "Upcoming", exact: true }).first().click();
  await expect(page.getByRole("link", { name: "Alpine walk", exact: true })).toHaveCount(1);
});

test("a refused change can be retried without leaving the trip", async ({ page, context }) => {
  await lisbon(page);
  await disconnect(page);
  await rename(page, "Try Lisbon again");
  await expect(message(page)).toContainText("Your changes are on this device");
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing fixture");
    const send = pod.fetch;
    let next = true;
    const wrapped: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (next && request.method === "PUT" && /\/trips\/[^/]+$/.test(request.url)) {
        next = false;
        return new Response(null, { status: 403 });
      }
      return send(input, init);
    };
    Object.assign(pod, { fetch: wrapped });
  });
  await context.setOffline(false);
  const failed = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /changes you made offline aren't in your pod/ });
  await expect(failed).toBeVisible();
  expect(await pending(page)).toBe(1);
  await failed.getByRole("button", { name: "Try again" }).press("Enter");
  await caughtUp(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Try Lisbon again", level: 1 })).toBeVisible();
});

for (const choice of ["Use mine", "Keep theirs"]) {
  test(`offers ${choice} when a second device also renamed the trip`, async ({ page, context }) => {
    await lisbon(page);
    const other = await context.newPage();
    await seedDemoSession(other);
    await other.goto("/trips");
    await lisbon(other);
    const reconnect = await disconnectTab(page);
    await expect(message(page)).toContainText("You can make changes here");
    await rename(page, "My Lisbon trip");
    await expect.poll(() => pending(page)).toBe(1);
    await rename(other, "Lisbon together");
    await expect(other.getByText("Saving to your pod…", { exact: true })).toBeHidden();
    await other.close();
    await reconnect();
    const conflict = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: /changed somewhere else too/ });
    await expect(conflict).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: "Lisbon together", exact: true }),
    ).toBeVisible();
    expect(await pending(page)).toBe(1);
    const action = conflict.getByRole("button", { name: choice, exact: true });
    await expect(action).toBeInViewport();
    await action.press("Enter");
    await caughtUp(page);
    const expected = choice === "Use mine" ? "My Lisbon trip" : "Lisbon together";
    await expect(
      page.getByRole("heading", { level: 1, name: expected, exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: expected, exact: true }),
    ).toBeVisible();
  });
}

test("opening Trips in another tab while creation is awaiting a reply saves one trip", async ({
  page,
  context,
}) => {
  await disconnect(page);
  await press(page, "New trip");
  await field(page, "Trip name").fill("Railway weekend");
  await field(page, "First day").fill("2035-09-05");
  await field(page, "Last day").fill("2035-09-07");
  await press(page, "Create trip");
  await expect(page.getByRole("heading", { name: "Railway weekend", level: 1 })).toBeVisible();
  await expect.poll(() => pending(page)).toBe(1);
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing fixture");
    const send = pod.fetch;
    const reply = new Promise<void>((resolve) =>
      window.addEventListener("finish-trip-save", () => resolve(), { once: true }),
    );
    const wrapped: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method !== "PUT" ||
        !/\/trips\/[^/]+\.ttl$/.test(request.url) ||
        !(await request.clone().text()).includes("Railway weekend")
      )
        return send(request);
      const result = await send(request);
      if (result.ok) {
        document.body.dataset.tripWritten = "yes";
        await reply;
      }
      return result;
    };
    Object.assign(pod, { fetch: wrapped });
  });
  await context.setOffline(false);
  await expect(page.locator("body")).toHaveAttribute("data-trip-written", "yes");
  const second = await context.newPage();
  try {
    await seedDemoSession(second);
    await second.goto("/trips");
    await expect
      .poll(() =>
        second.evaluate(async () => {
          const { pending } = await navigator.locks.query();
          return pending?.some(({ name }) => name?.startsWith("suite-trips-changes:"));
        }),
      )
      .toBe(true);
  } finally {
    await page.evaluate(() => void dispatchEvent(new Event("finish-trip-save")));
  }
  await caughtUp(page);
  const links = second.getByRole("link", { name: "Railway weekend", exact: true });
  await expect(links).toHaveCount(1);
  await second.reload();
  await expect(links).toHaveCount(1);
  expect(
    await second.evaluate(
      () =>
        window.__suiteDemoPod
          ?.snapshot()
          .resources.filter(
            ([url, file]) =>
              /\/trips\/[^/]+\.ttl$/.test(url) &&
              new TextDecoder().decode(file.body).includes("Railway weekend"),
          ).length,
    ),
  ).toBe(1);
});

test("declining an offline move after someone gained access leaves the original booking alone", async ({
  page,
  context,
}) => {
  const destination = "Ghent by train";
  const hotel = () =>
    page.getByRole("article", { name: "Casa da Aurora (fictional)", exact: true });
  await lisbon(page);
  const other = await context.newPage();
  await seedDemoSession(other);
  await other.goto("/trips?view=past");
  await other.getByRole("link", { name: destination, exact: true }).click();
  await expect(other.getByRole("heading", { level: 1, name: destination })).toBeVisible();
  const reconnect = await disconnectTab(page);
  await expect(message(page)).toContainText("You can make changes here");
  await press(page, "Actions for Casa da Aurora (fictional)");
  await page.getByRole("menuitem", { name: "Move to another trip" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: destination, exact: true }).press("Enter");
  await expect(hotel()).toHaveCount(0);
  await expect.poll(() => pending(page)).toBe(1);
  if (await button(other, "Share").isVisible()) await press(other, "Share");
  else await choose(other, "More actions for this trip", "Share");
  const guest = "https://guest.demo.pod/profile#me";
  const dialog = other.getByRole("dialog", { name: new RegExp(destination) });
  const people = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await people.fill(guest);
  await people.press("Enter");
  await dialog.getByRole("button", { name: /^Share( anyway)?$/ }).click();
  await expect(
    dialog.getByRole("listitem", { name: guest, exact: true }).getByRole("combobox"),
  ).toContainText("Viewer");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(other.getByText("Shared with 1 person", { exact: true })).toBeVisible();
  await other.close();
  await reconnect();
  const prompt = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /More people can now open/ });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Keep theirs", exact: true }).press("Enter");
  await caughtUp(page);
  await page.reload();
  await expect(hotel()).toBeVisible();
  await page.goto("/trips?view=past");
  await page.getByRole("link", { name: destination, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: destination })).toBeVisible();
  await expect(hotel()).toHaveCount(0);
});

test("a new booking reconnects to the only copy of its ticket after losing the first save reply", async ({
  page,
  context,
}) => {
  await lisbon(page);
  await disconnect(page);
  await choose(page, "Add bookings", "Enter the details");
  await field(page, "To").fill("Porto");
  await field(page, "Flight number").fill("EX 47");
  await field(page, "Confirmation number").fill("PORT47");
  await page
    .getByRole("dialog")
    .locator("input[type=file]")
    .setInputFiles({
      buffer: readFileSync("public/samples/drive/flight-ex4q8r.pdf"),
      name: "Balcony pass.pdf",
      mimeType: "application/pdf",
    });
  await expect(page.getByRole("dialog")).toContainText("On this device");
  await press(page, "Add booking");
  await expect(message(page)).toContainText("Your changes are on this device");
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing fixture");
    const send = pod.fetch;
    let first = true;
    const wrapped: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (
        first &&
        request.method === "PUT" &&
        /\/trips\/reservations\/[^/]+\.ttl$/.test(request.url) &&
        (await request.clone().text()).includes("PORT47")
      ) {
        const result = await send(request);
        if (result.ok) {
          first = false;
          document.body.dataset.firstBooking = request.url;
          return new Response(null, { status: 502 });
        }
        return result;
      }
      return send(request);
    };
    Object.assign(pod, { fetch: wrapped });
  });
  await context.setOffline(false);
  await expect(page.locator("body")).toHaveAttribute("data-first-booking", /\.ttl$/);
  const address = await page.locator("body").getAttribute("data-first-booking");
  const failed = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /changes you made offline aren't in your pod/ });
  await expect(failed).toBeVisible();
  expect(await pending(page)).toBe(1);
  await failed.getByRole("button", { name: "Try again" }).press("Enter");
  await caughtUp(page);
  await page.reload();
  const flight = page.getByRole("article", { name: "Flight to Porto", exact: true });
  await expect(flight).toHaveCount(1);
  await expect(flight).toContainText("PORT47");
  await press(page, "Ticket for Flight to Porto");
  await expect(page.getByRole("dialog", { name: "Balcony pass" })).toBeVisible();
  expect(
    await page.evaluate(() => {
      const files = window.__suiteDemoPod?.snapshot().resources ?? [];
      return {
        bookings: files.flatMap(([url, file]) =>
          url.includes("/trips/reservations/") &&
          new TextDecoder().decode(file.body).includes("PORT47")
            ? [url]
            : [],
        ),
        tickets: files.filter(([url]) => /\/trips\/tickets\/[^/]+\.pdf$/.test(url)).length,
      };
    }),
  ).toEqual({ bookings: [address], tickets: 1 });
});
