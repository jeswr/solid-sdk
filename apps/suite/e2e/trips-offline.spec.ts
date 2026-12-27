// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { newInlineId, serializeTrip, type Trip } from "@jeswr/solid-trips";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { bookingFiles, disconnectTab, shareWithEditor } from "./trips-demo";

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

const lisbonName = "A long weekend in Lisbon";

test("an open offline form keeps typed text and refuses to overwrite newer notes on reconnect", async ({
  page,
  context,
}) => {
  await lisbon(page);
  const other = await context.newPage();
  await seedDemoSession(other);
  await other.goto("/trips");
  await lisbon(other);
  const reconnect = await disconnectTab(page);
  await expect(message(page)).toBeVisible();
  await choose(page, "More actions for this trip", "Edit trip");
  await field(page, "Trip name").fill("My day by the river");
  expect(await pending(page)).toBe(0);
  await choose(other, "More actions for this trip", "Edit trip");
  await field(other, "Notes").fill("Meet at the new platform");
  await press(other, "Save changes");
  await expect(other.getByText("Meet at the new platform", { exact: true })).toBeVisible();
  await caughtUp(other);
  await other.close();
  await reconnect();
  await caughtUp(page);
  await press(page, "Save changes");
  await expect(page.getByRole("dialog")).toContainText("changed somewhere else");
  await expect(field(page, "Trip name")).toHaveValue("My day by the river");
  await press(page, "Close");
  await press(page, "Discard");
  await page.reload();
  await expect(page.getByText("Meet at the new platform", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: lisbonName, level: 1 })).toBeVisible();
});

test("a single rename on this device keeps neither other trips nor unchanged fields", async ({
  page,
}) => {
  await lisbon(page);
  await disconnect(page);
  await rename(page, "Lisbon by bike");
  await expect.poll(() => pending(page)).toBe(1);
  const entries = await page.evaluate(() =>
    Object.entries(localStorage).filter(([key]) => key.startsWith("trips:changes:")),
  );
  expect(entries).toHaveLength(1);
  const raw = entries[0]?.[1] as string;
  expect(JSON.parse(raw).waiting).toEqual([
    {
      kind: "field",
      field: "name",
      from: lisbonName,
      to: "Lisbon by bike",
      id: expect.any(String),
    },
  ]);
  expect(raw).not.toMatch(/Ghent by train|STAY17|Maya and Bob|EX204|Casa da Aurora/);
  await page.context().setOffline(false);
  await caughtUp(page);
});

async function sampleWithTrain(page: Page) {
  const trip = await page.evaluate((name) => {
    const key = Object.keys(localStorage).find((item) => item.startsWith("trips:saved:"));
    if (!key) throw new Error("Missing trips copy");
    return JSON.parse(localStorage.getItem(key) as string).trips.find(
      (item: Trip) => item.name === name,
    ) as Trip;
  }, lisbonName);
  const id = newInlineId(trip.id);
  const put = async (title: string, writer = page) => {
    const body = await serializeTrip({
      ...trip,
      reservations: [...trip.reservations, id],
      inline: [
        {
          kind: "TrainReservation",
          provider: "Rail",
          reservationNumber: "TRAIN77",
          id,
          title,
          start: trip.startDate,
          trust: "unverified",
        },
      ],
    });
    const status = await writer.evaluate(
      async ({ url, body }) => {
        const pod = window.__suiteDemoPod;
        if (!pod) throw new Error("Missing demo pod");
        const before = await pod.fetch(url);
        const version = before.headers.get("etag");
        if (!version) throw new Error("Missing trip version");
        const result = await pod.fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "text/turtle", "If-Match": version },
          body,
        });
        return result.ok;
      },
      { url: trip.id.split("#")[0] as string, body },
    );
    expect(status).toBe(true);
  };
  await put("Early train");
  await page.reload();
  await lisbon(page);
  await expect(button(page, "Actions for Early train")).toBeVisible();
  return put;
}

test("Copy into Trips offline replaces the inline original and the file survives reload", async ({
  page,
  context,
}) => {
  await sampleWithTrain(page);
  const before = await bookingFiles(page);
  await disconnect(page);
  await choose(page, "Actions for Early train", "Copy into Trips");
  await expect.poll(() => pending(page)).toBe(1);
  await context.setOffline(false);
  await caughtUp(page);
  await page.reload();
  await expect(page.getByRole("article", { name: "Early train", exact: true })).toHaveCount(1);
  await expect(button(page, "Copy confirmation TRAIN77")).toBeVisible();
  expect(await bookingFiles(page)).toBe(before + 1);
  await choose(page, "Actions for Early train", "Edit");
  await expect(field(page, "Confirmation number")).toHaveValue("TRAIN77");
});

test("an offline delete asks before removing an inline booking changed under the same ID", async ({
  page,
  context,
}) => {
  const update = await sampleWithTrain(page);
  const other = await context.newPage();
  await seedDemoSession(other);
  await other.goto("/trips");
  await expect(button(other, "New trip")).toBeEnabled();
  const reconnect = await disconnectTab(page);
  await expect(message(page)).toBeVisible();
  await choose(page, "More actions for this trip", "Delete");
  await expect.poll(() => pending(page)).toBe(1);
  await update("Later train", other);
  await other.close();
  await reconnect();
  const conflict = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /changed somewhere else too/ });
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Keep theirs" }).press("Enter");
  await caughtUp(page);
  await page.reload();
  await lisbon(page);
  await expect(button(page, "Actions for Later train")).toBeVisible();
});

test("a private trip deletes its unused manual files after a reload and Undo puts them back", async ({
  page,
}) => {
  await page.reload();
  await lisbon(page);
  const before = await bookingFiles(page);
  await choose(page, "More actions for this trip", "Delete");
  await expect.poll(() => bookingFiles(page)).toBe(before - 3);
  await press(page, "Undo");
  await expect.poll(() => bookingFiles(page)).toBe(before);
  await caughtUp(page);
  await page.reload();
  await lisbon(page);
  await expect(button(page, "Actions for Casa da Aurora (fictional)")).toBeVisible();
});

test("an unreadable booking at Delete stays in Drive when the file becomes readable", async ({
  page,
  context,
}) => {
  const hotel = "Casa da Aurora (fictional)";
  const file = await page.evaluate(
    (name) =>
      window.__suiteDemoPod
        ?.snapshot()
        .resources.find(
          ([url, file]) =>
            url.includes("/trips/reservations/") &&
            new TextDecoder().decode(file.body).includes(name),
        )?.[0],
    hotel,
  );
  if (!file) throw new Error("Missing hotel booking fixture");
  const before = await bookingFiles(page);
  await page.addInitScript((file) => {
    let readable = false;
    window.addEventListener("read-trip-booking", () => {
      readable = true;
    });
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const fetch = next.fetch;
        const read: typeof fetch = async (input, init) => {
          const request = new Request(input, init);
          if (!readable && request.url === file && request.method === "GET")
            return new Response(null, { status: 403 });
          return fetch(request);
        };
        pod = Object.assign(next, { fetch: read });
      },
    });
  }, file);
  await page.reload();
  await lisbon(page);
  await expect(button(page, `Actions for ${hotel}`)).toHaveCount(0);
  await disconnect(page);
  await choose(page, "More actions for this trip", "Delete");
  await expect.poll(() => pending(page)).toBe(1);
  await page.evaluate(() => void dispatchEvent(new Event("read-trip-booking")));
  await context.setOffline(false);
  await caughtUp(page);
  const notice = page.getByRole("region", { name: "Kept bookings" });
  await expect(notice).toContainText(`Kept 1 booking from “${lisbonName}” in Drive`);
  await expect(notice).toContainText(hotel);
  expect(await bookingFiles(page)).toBe(before - 2);
  expect(
    await page.evaluate(
      (file) => window.__suiteDemoPod?.snapshot().resources.some(([url]) => url === file),
      file,
    ),
  ).toBe(true);
});

for (const reply of ["confirmed", "lost"] as const) {
  test(`an Undo in another tab restores the original booking files after a slow delete (reply ${reply})`, async ({
    page,
    context,
  }) => {
    await lisbon(page);
    const another = await context.newPage();
    await seedDemoSession(another);
    await another.goto("/trips");
    await expect(button(another, "New trip")).toBeEnabled();
    const before = await bookingFiles(another);
    const reconnectSender = await disconnectTab(another);
    await expect(message(another)).toBeVisible();
    const reconnect = await disconnectTab(page);
    await expect(message(page)).toBeVisible();
    const held = await holdTripRequest(another, reply === "lost" ? "lost delete" : "delete");
    await choose(page, "More actions for this trip", "Delete");
    await expect.poll(() => pending(page)).toBe(1);
    await reconnectSender();
    try {
      await held.started();
      await press(page, "Undo");
      await expect(
        page.locator("[data-sonner-toast]").filter({ hasText: /Undo for .* on this device/ }),
      ).toBeVisible();
      await expect.poll(() => pending(page)).toBe(1);
    } finally {
      await held.finish();
    }
    if (reply === "lost") {
      await expect(message(another)).toContainText("Your changes are on this device");
      expect(await pending(another)).toBe(1);
      await another.reload();
    }
    await caughtUp(another);
    await another.reload();
    await lisbon(another);
    expect(await bookingFiles(another)).toBe(before);
    await expect(button(another, "Actions for Casa da Aurora (fictional)")).toBeVisible();
    await reconnect();
    await caughtUp(page);
  });
}

test("a second tab can change the name back while the first rename is being sent", async ({
  page,
  context,
}) => {
  await lisbon(page);
  const sender = await context.newPage();
  await seedDemoSession(sender);
  await sender.goto("/trips");
  await expect(button(sender, "New trip")).toBeEnabled();
  const start = await disconnectTab(sender);
  await expect(message(sender)).toBeVisible();
  const reconnect = await disconnectTab(page);
  await expect(message(page)).toBeVisible();
  await rename(page, "This name should be replaced");
  await expect.poll(() => pending(page)).toBe(1);
  const held = await holdTripRequest(sender, "update");
  await start();
  try {
    await held.started();
    await rename(page, lisbonName);
    await expect(message(page)).toContainText("Your changes are on this device");
  } finally {
    await held.finish();
  }
  await caughtUp(sender);
  await sender.reload();
  await lisbon(sender);
  await reconnect();
  await caughtUp(page);
  await expect(page.getByRole("heading", { level: 1, name: lisbonName })).toBeVisible();
});

test("a refused move holds the source trip and its bookings until the retry succeeds", async ({
  page,
  context,
}) => {
  const hotel = "Casa da Aurora (fictional)";
  const destination = "Ghent by train";
  await lisbon(page);
  const before = await bookingFiles(page);
  await disconnect(page);
  await press(page, `Actions for ${hotel}`);
  await page.getByRole("menuitem", { name: "Move to another trip" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: destination, exact: true }).press("Enter");
  await expect(page.getByRole("article", { name: hotel, exact: true })).toHaveCount(0);
  await choose(page, "More actions for this trip", "Delete");
  await expect(page.getByRole("link", { name: lisbonName, exact: true })).toHaveCount(0);
  await expect.poll(() => pending(page)).toBe(1);
  const held = await holdTripRequest(page, "refuse update");
  await context.setOffline(false);
  try {
    await held.started();
  } finally {
    await held.finish();
  }
  const retry = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /changes you made offline aren't in your pod/ })
    .getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("link", { name: lisbonName, exact: true })).toBeVisible();
  expect(await bookingFiles(page)).toBe(before);
  await retry.press("Enter");
  await caughtUp(page);
  await expect(page.getByRole("link", { name: lisbonName, exact: true })).toHaveCount(0);
  await page.goto("/trips?view=past");
  await page.getByRole("link", { name: destination, exact: true }).click();
  await expect(button(page, `Actions for ${hotel}`)).toBeVisible();
  expect(await bookingFiles(page)).toBe(before - 2);
});

/** Pause only the demo trip request participating in the race, after navigation is ready. */
async function holdTripRequest(
  page: Page,
  when: "delete" | "lost delete" | "update" | "refuse update" | "refuse archive" | "after update",
) {
  await page.evaluate((when) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo pod");
    const send = pod.fetch;
    const resume = new Promise<void>((resolve) =>
      window.addEventListener("finish-trip-request", () => resolve(), { once: true }),
    );
    let updated = "";
    let next = true;
    const held: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const { method, url } = request;
      const itinerary = /\/trips\/[^/]+$/.test(url) && !url.endsWith(".acl");
      if (itinerary && when === "refuse archive" && !next && method === "PUT" && url !== updated)
        return new Response(null, { status: 403 });
      if (next && itinerary) {
        if (method === "PUT") updated = url;
        if (
          when === "delete" || when === "lost delete"
            ? method === "DELETE"
            : when === "after update"
              ? method === "GET" && url === updated
              : method === "PUT"
        ) {
          next = false;
          document.body.dataset.requestHeld = "yes";
          await resume;
          if (when === "refuse update") return new Response(null, { status: 403 });
          if (when === "lost delete") {
            const response = await send(request);
            if (response.ok) throw new TypeError("Lost delete reply");
            return response;
          }
        }
      }
      return send(request);
    };
    Object.assign(pod, { fetch: held });
    window.addEventListener("allow-trip-writes", () => Object.assign(pod, { fetch: send }), {
      once: true,
    });
  }, when);
  return {
    started: () => expect(page.locator("body")).toHaveAttribute("data-request-held", "yes"),
    finish: () => page.evaluate(() => void dispatchEvent(new Event("finish-trip-request"))),
    allow: () => page.evaluate(() => void dispatchEvent(new Event("allow-trip-writes"))),
  };
}

async function archiveGhent(page: Page) {
  await page.getByRole("link", { name: "Upcoming", exact: true }).first().click();
  await page.getByRole("link", { name: "Past trips", exact: true }).first().click();
  await page.getByRole("link", { name: "Ghent by train", exact: true }).click();
  await choose(page, "More actions for this trip", "Archive");
}

test("a matching archive on screen cannot confirm a queued archive after a refusal", async ({
  page,
  context,
}) => {
  await lisbon(page);
  await disconnect(page);
  const name = "Lisbon before our train";
  await rename(page, name);
  await archiveGhent(page);
  await expect(page.getByText("Trip archived", { exact: true })).toBeVisible();
  const held = await holdTripRequest(page, "refuse archive");
  await context.setOffline(false);
  try {
    await held.started();
    // Reconnection keeps the detail page open. The link now reflects the
    // unarchived version read from the pod while the other trip is saving.
    await expect(page.getByRole("heading", { name: "Ghent by train", level: 1 })).toBeVisible();
    await expect(
      page.locator("#main-content").getByRole("link", { name: "Past trips", exact: true }),
    ).toBeVisible();
    await choose(page, "More actions for this trip", "Archive");
    await press(page, "More actions for this trip");
    await expect(page.getByRole("menuitem", { name: "Restore from archive" })).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    await held.finish();
  }
  const retry = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /changes you made offline aren't in your pod/ })
    .getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  expect(await pending(page)).toBe(1);
  await held.allow();
  await retry.press("Enter");
  await caughtUp(page);
  await page.goto("/trips?view=archive");
  await expect(page.getByRole("link", { name: "Ghent by train", exact: true })).toBeVisible();
  await page.goto("/trips");
  await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
});

test("a refused rename stays on this device when an archive on a different trip succeeds", async ({
  page,
  context,
}) => {
  await lisbon(page);
  await disconnect(page);
  const name = "Waiting for my name";
  await rename(page, name);
  await expect.poll(() => pending(page)).toBe(1);
  const held = await holdTripRequest(page, "refuse update");
  await context.setOffline(false);
  try {
    await held.started();
    await archiveGhent(page);
    await expect(page.getByText("Trip archived", { exact: true })).toBeVisible();
  } finally {
    await held.finish();
  }
  const retry = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /changes you made offline aren't in your pod/ })
    .getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
  expect(await pending(page)).toBe(1);
  await retry.press("Enter");
  await caughtUp(page);
  await page.goto("/trips?view=archive");
  await expect(page.getByRole("link", { name: "Ghent by train", exact: true })).toBeVisible();
  await page.goto("/trips");
  await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
});

test("a booking deleted elsewhere cannot move, stays available to copy and does not block a rename", async ({
  page,
  context,
}) => {
  const hotel = "Casa da Aurora (fictional)";
  await lisbon(page);
  const other = await context.newPage();
  await seedDemoSession(other);
  await other.goto("/trips");
  await lisbon(other);
  const before = await bookingFiles(other);
  const reconnect = await disconnectTab(page);
  await expect(message(page)).toBeVisible();
  await press(page, `Actions for ${hotel}`);
  await page.getByRole("menuitem", { name: "Move to another trip" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Ghent by train", exact: true }).press("Enter");
  await expect.poll(() => pending(page)).toBe(1);
  await choose(other, `Actions for ${hotel}`, "Delete");
  await expect.poll(() => bookingFiles(other)).toBe(before - 1);
  await other.close();
  await reconnect();
  const recovery = page.getByLabel("Changes to deleted trips or bookings");
  await expect(recovery).toHaveValue(/Casa da Aurora/);
  await rename(page, "Still going to Lisbon");
  await expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Still going to Lisbon" }),
  ).toBeVisible();
  await expect(recovery).toHaveValue(/Casa da Aurora/);
  await press(page, "Discard these changes");
  await press(page, "Discard");
  await caughtUp(page);
  await page.goto("/trips?view=past");
  await page.getByRole("link", { name: "Ghent by train", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ghent by train" })).toBeVisible();
  await expect(page.getByRole("article", { name: hotel, exact: true })).toHaveCount(0);
});

test("a live refresh protects an unseen edit before the first delete", async ({ page }) => {
  const update = await sampleWithTrain(page);
  await shareWithEditor(page);
  const held = await holdTripRequest(page, "after update");
  try {
    await update("Later train");
    await held.started();
    await expect(button(page, "Actions for Early train")).toBeVisible();
    await choose(page, "More actions for this trip", "Delete");
    await expect(page.getByText(/Removing 'A long weekend/)).toBeVisible();
  } finally {
    await held.finish();
  }
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Couldn't save this change because it was edited somewhere else" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: lisbonName, exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/trips$/);
  await page.reload();
  await lisbon(page);
  await expect(button(page, "Actions for Later train")).toBeVisible();
});
