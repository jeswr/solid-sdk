// AUTHORED-BY Claude Opus 5.6
// The first visit of someone who has never used the suite: their first open of each app on a phone,
// with nothing in the pod yet, and changing their mind on their provider's page.
import { markKnownGap } from "./known-gaps";
import { createPerson, expect, newContext, pageErrors, settled, signIn, test } from "./people";

test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const FIRST_VISITS = [
  ["home", "drive/my", "docs", "sheets", "slides", "notes", "tasks/inbox"],
  ["calendar", "contacts", "photos", "bookmarks", "journal", "whiteboard", "places"],
  ["health", "money", "wallet", "music", "recipes", "trips", "insights"],
];
for (const apps of FIRST_VISITS)
  test(`a new pod on a phone opens ${apps.join(", ")} ready to use`, async ({ browser }) => {
    test.setTimeout(150_000);
    const person = await createPerson(browser, "Fern");
    const context = await newContext(browser, { width: 375 });
    const page = await context.newPage();
    await signIn(page, person);
    for (const app of apps)
      await test.step(app, async () => {
        await page.goto(`/${app}`);
        const main = page.getByRole("main").first();
        await expect(main).toBeVisible();
        await settled(page);
        // Nothing has gone wrong on a pod that only lacks things, so nothing may say it has.
        await expect(main).not.toContainText(
          /couldn.t|can.t (be )?(read|open|load|reach)|went wrong|failed|error/i,
        );
        await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
        await expect(main.getByRole("progressbar")).toHaveCount(0);
        const wider = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(wider, "the page scrolls sideways").toBeLessThanOrEqual(0);
      });
    await context.close();
  });

for (const [what, status] of [
  ["can't be reached", 503],
  ["is full", 507],
] as const)
  test(`a new pod that ${what} says so on a phone, with a way on`, async ({ browser }) => {
    const person = await createPerson(browser, "Fern");
    const context = await newContext(browser, { width: 375 });
    const page = await context.newPage();
    await signIn(page, person);
    await settled(page);
    await context.route(`${person.storage}**`, (route) =>
      status === 503 || !["GET", "HEAD", "OPTIONS"].includes(route.request().method())
        ? route.fulfill({
            status,
            headers: { "access-control-allow-origin": new URL(page.url()).origin },
            body: "",
          })
        : route.fallback(),
    );
    const said = status === 503 ? /Can.t (reach|open|look up) your/ : /Your pod is full/;
    for (const app of ["tasks/inbox", "drive/my"]) {
      await page.goto(`/${app}`);
      const main = page.getByRole("main").first();
      await expect(main.getByText(said).first()).toBeVisible();
      await expect(main.getByRole("button", { name: /^(Retry|Try again)$/ }).first()).toBeVisible();
      // The notice about the sign-in ran past the right edge of a phone.
      if (status !== 503) continue;
      const hide = page.getByRole("button", { name: "Hide", exact: true });
      await expect(hide).toBeVisible();
      const [left, right] = await hide.evaluate((button) => {
        let box: Element = button;
        while (getComputedStyle(box).position !== "fixed" && box.parentElement)
          box = box.parentElement;
        const { left, right } = box.getBoundingClientRect();
        return [left, right];
      });
      expect(left).toBeGreaterThan(0);
      expect(right).toBeLessThan(375);
    }
    await context.close();
  });

test("a new pod gets contacts and bookmarks from files dropped on Connect", async ({ browser }) => {
  const person = await createPerson(browser, "Fern");
  const context = await newContext(browser, { width: 375 });
  const page = await context.newPage();
  await signIn(page, person);
  const choose = async (name: string, text: string) => {
    await page.goto("/connect");
    await page
      .getByLabel(/Drop a file you downloaded from another service/)
      .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  };
  const main = page.getByRole("main").first();

  await choose("all.vcf", "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Robin Marsh\r\nEND:VCARD\r\n");
  await main.getByRole("link", { name: "Open Contacts" }).click();
  const create = main.getByRole("button", { name: "Create address book" });
  const add = main.getByRole("button", { name: "Import 1 contact" });
  await expect(create.or(add)).toBeVisible();
  if (await create.isVisible()) await create.click();
  await add.click();
  await expect(main.getByText(/^1 contact imported\./)).toBeVisible();
  await page.goto("/contacts");
  await expect(main.getByText("Robin Marsh").first()).toBeVisible();

  await choose(
    "bookmarks.html",
    '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://moss.example/">Moss</A></DL>',
  );
  await main.getByRole("link", { name: "Open Bookmarks" }).click();
  const dialog = page.getByRole("dialog", { name: "Import bookmarks" });
  await expect(dialog).toContainText("1 bookmark to import.");
  await dialog.getByRole("button", { name: "Import bookmarks" }).click();
  await expect(main.getByText("Moss").first()).toBeVisible();
  await settled(page);
  await page.reload();
  await expect(main.getByText("Moss").first()).toBeVisible();
  await context.close();
});

test("cancelling on the provider's page says so, and signing in still works", async ({
  browser,
}) => {
  const person = await createPerson(browser, "Fern");
  const context = await newContext(browser);
  const page = await context.newPage();
  await page.goto("/signin");
  const provider = page.getByRole("button", { name: "Test pods" }).first();
  await expect(provider).toBeEnabled();
  const [popup] = await Promise.all([context.waitForEvent("page"), provider.click()]);
  await popup.locator("#email").fill(person.email);
  await popup.locator("#password").fill(person.password);
  const login = popup.getByRole("button", { name: "Log in", exact: true });
  await expect(login).toBeEnabled();
  await login.click();
  // The consent page ignores its buttons until its script has loaded what it lists.
  await expect(popup.getByRole("radio").first()).toBeVisible();
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  // This used to read "We couldn't sign you in", as if something had broken.
  await expect(page.getByText(/cancelled/i).first()).toBeVisible();
  await expect(page.getByText(/couldn.t sign you in/i)).toHaveCount(0);
  await signIn(page, person);
  await expect(page.getByRole("main").first()).toBeVisible();
  await context.close();
});
