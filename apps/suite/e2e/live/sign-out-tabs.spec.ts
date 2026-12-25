// AUTHORED-BY Claude Opus 5.6
// Signing out in one tab while a document is open in another: nothing of it may stay on that
// screen or on the device, except an edit the pod never got, which waits for the same person.

import { type Page, test } from "@playwright/test";
import {
  createPerson,
  expect,
  onWrite,
  type Person,
  pageErrors,
  podTrouble,
  type SignedIn,
  settled,
  sheetCsv,
  signedIn,
  signIn,
} from "./people";

test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
interface App {
  name: string;
  /** Make one holding `words`, saved. */
  make: (page: Page, words: string) => Promise<void>;
  /** Add `words` to the one that is open. */
  add: (page: Page, words: string) => Promise<void>;
  /** Everything in it, when it is opened again. */
  read: (page: Page) => Promise<string>;
  /** How the sign-out notice names it. */
  unsaved: RegExp;
}
const canvas = (page: Page) => page.locator('canvas[id^="univer-sheet-main-canvas"]').first();
const body = (page: Page) => page.getByRole("textbox", { name: "Document body" });
const slide = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
const APPS: App[] = [
  {
    name: "Docs",
    async make(page, words) {
      await page.goto("/docs/new");
      await page.getByRole("textbox", { name: "Document title", exact: true }).fill(words);
      await body(page).fill(words);
      await expect(page.getByText(/^Saved/).first()).toBeVisible();
    },
    async add(page, words) {
      await body(page).press("End");
      // In one edit: the device keeps an entry for each, and `traces` finds only whole words.
      await page.keyboard.insertText(` ${words}`);
      await expect(body(page)).toContainText(words);
    },
    read: async (page) => (await body(page).textContent()) ?? "",
    unsaved: /1 document/,
  },
  {
    name: "Sheets",
    async make(page, words) {
      await page.goto("/sheets/new");
      await canvas(page).click({ position: { x: 80, y: 32 } });
      await page.keyboard.type(words);
      await page.keyboard.press("Enter");
      await expect(page.getByText(/^Saved/).first()).toBeVisible();
    },
    async add(page, words) {
      await page.keyboard.type(words);
      await page.keyboard.press("Enter");
    },
    read: sheetCsv,
    unsaved: /1 spreadsheet/,
  },
  {
    name: "Slides",
    async make(page, words) {
      await page.goto("/slides");
      await button(page, "Blank").click();
      await slide(page).click();
      await page.keyboard.type(words);
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    },
    async add(page, words) {
      await slide(page).click();
      await page.keyboard.press("End");
      await page.keyboard.type(` ${words}`);
      await expect(slide(page)).toContainText(words);
    },
    read: async (page) => (await slide(page).textContent()) ?? "",
    unsaved: /1 presentation/,
  },
];

/** Where on this page, and in what this browser keeps for the suite, `words` can be found. */
const traces = (page: Page, words: string) =>
  page.evaluate(async (words) => {
    const found: string[] = [];
    const look = (where: string, value: unknown, seen = new Set<unknown>()) => {
      if (typeof value === "string") {
        if (value.includes(words)) found.push(where);
      } else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
        look(where, new TextDecoder("latin1").decode(value as ArrayBuffer));
      else if (value && typeof value === "object" && !seen.has(value)) {
        seen.add(value);
        for (const [key, entry] of value instanceof Map ? value : Object.entries(value)) {
          look(where, key, seen);
          look(where, entry, seen);
        }
      }
    };
    look("screen", document.documentElement.outerHTML);
    for (const field of document.querySelectorAll<HTMLInputElement>("input, textarea"))
      look("screen", field.value);
    look("address", location.href);
    for (const [name, storage] of Object.entries({ localStorage, sessionStorage }))
      for (const [key, value] of Object.entries(storage)) look(`${name} ${key}`, key + value);
    for (const { name = "" } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      look(`database ${name}`, name);
      for (const store of db.objectStoreNames) {
        const all = (method: "getAll" | "getAllKeys") =>
          new Promise<unknown[]>((resolve, reject) => {
            const request = db.transaction(store).objectStore(store)[method]();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        look(`database ${name}`, [await all("getAllKeys"), await all("getAll")]);
      }
      db.close();
    }
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys())
        look(`cache ${request.url}`, await (await cache.match(request))?.text());
    }
    return [...new Set(found)];
  }, words);

async function signOut(page: Page, person: Person) {
  await page.goto("/home");
  await button(page, `Account: ${person.name}`).click();
  await button(page, "Sign out").click();
  await page.waitForURL(/\/(signin|welcome)/);
}

/** Block the pod's answers to writes, make an edit in `open`, and sign out in another tab. */
async function leaveUnsaved(app: App, me: SignedIn, words: string) {
  const open = await me.context.newPage();
  await app.make(open, "Quincewort");
  await settled(open);
  const address = open.url();
  const other = await me.context.newPage();
  await other.goto("/home");
  let refused = 0;
  await onWrite(open, ({ url }) => {
    if (!url.startsWith(me.person.storage)) return "send";
    refused++;
    return "refuse";
  });
  await app.add(open, words);
  await open.waitForTimeout(3000);
  expect(refused, "a save was tried and stopped").toBeGreaterThan(0);
  await signOut(other, me.person);
  return { open, other, address };
}

for (const app of APPS) {
  test(`${app.name} open in another tab leaves nothing behind at sign-out`, async ({ browser }) => {
    const me = await signedIn(browser, "Wren");
    const open = await me.context.newPage();
    const words = "Quincewort";
    await app.make(open, words);
    await settled(open);
    const address = open.url();
    // They can be found while it is open, so finding nothing later means something.
    expect(await traces(open, words)).not.toEqual([]);
    const other = await me.context.newPage();
    await signOut(other, me.person);
    await expect.poll(() => traces(open, words), { timeout: 20_000 }).toEqual([]);
    await expect(canvas(open)).toHaveCount(0);
    await expect(open).not.toHaveTitle(new RegExp(words));
    // Nor by going back to it.
    await open.goto(address);
    await settled(open);
    expect(await traces(open, words)).toEqual([]);
    await expect(canvas(open)).toHaveCount(0);
    await me.close();
  });

  test(`${app.name} keeps an unsaved edit in another tab for the same person`, async ({
    browser,
  }) => {
    const me = await signedIn(browser, "Wren");
    const { open, other, address } = await leaveUnsaved(app, me, "Medlarwick");
    // Off the screen, still on the device, and named in one of the tabs.
    await expect
      .poll(async () => (await traces(open, "Medlarwick")).includes("screen"), { timeout: 20_000 })
      .toBe(false);
    await expect(canvas(open)).toHaveCount(0);
    expect(await traces(open, "Medlarwick")).not.toEqual([]);
    const notices = async () =>
      (await Promise.all([open, other].map((page) => page.locator("body").innerText()))).join("\n");
    await expect.poll(notices, { timeout: 20_000 }).toMatch(app.unsaved);
    await open.close();
    // Someone else who signs in here is not shown it.
    const someone = await createPerson(browser, "Teasel");
    await signIn(other, someone);
    await other.goto(address);
    await settled(other);
    expect(await traces(other, "Medlarwick")).not.toContain("screen");
    await expect(canvas(other)).toHaveCount(0);
    await signOut(other, someone);
    await signIn(other, me.person);
    await other.goto(address);
    await expect.poll(() => app.read(other), { timeout: 30_000 }).toContain("Medlarwick");
    await me.close();
  });
}

for (const app of APPS) {
  test(`${app.name}: discarding at sign-out removes another tab's unsaved edit`, async ({
    browser,
  }) => {
    const me = await signedIn(browser, "Wren");
    const { open, other } = await leaveUnsaved(app, me, "Medlarwick");
    expect(await traces(other, "Medlarwick")).not.toEqual([]);
    const discard = other.getByRole("button", { name: /^Discard/ }).first();
    await discard.click();
    const confirm = other.getByRole("alertdialog").getByRole("button", { name: /^Discard/ });
    if (await confirm.isVisible()) await confirm.click();
    await expect.poll(() => traces(open, "Medlarwick"), { timeout: 20_000 }).toEqual([]);
    // Nor does the other tab write it again later.
    await open.waitForTimeout(5000);
    expect(await traces(open, "Medlarwick")).toEqual([]);
    await me.close();
  });
}

for (const closed of [false, true])
  test(`Slides: signing out ends a presenter view${closed ? " whose presentation was closed" : ""}`, async ({
    browser,
  }) => {
    const me = await signedIn(browser, "Wren");
    const open = await me.context.newPage();
    await APPS[2]?.make(open, "Quincewort");
    await settled(open);
    const popup = me.context.waitForEvent("page");
    await button(open, "File").click();
    await open.getByRole("menuitem", { name: "Presenter view", exact: true }).click();
    const presenter = await popup;
    await expect(presenter.getByText("Quincewort").first()).toBeVisible();
    const other = await me.context.newPage();
    if (closed) await open.close();
    await signOut(other, me.person);
    for (const page of closed ? [presenter] : [open, presenter])
      await expect.poll(() => traces(page, "Quincewort"), { timeout: 20_000 }).toEqual([]);
    await me.close();
  });

// sst-6c4a: the sign-in used to be deleted here while the provider went on accepting it.
test("signing out while the provider is out of reach ends the sign-in there later", async ({
  browser,
}) => {
  const me = await signedIn(browser, "Wren");
  const page = await me.context.newPage();
  const revocation = /\/token\/revocation$/;
  await podTrouble(me.context, ({ url }) => (revocation.test(url) ? 0 : undefined));
  await signOut(page, me.person);
  await expect(
    page.getByText("it will try again when you're back online", { exact: false }),
  ).toBeVisible();
  // Signed out here for good: a reload does not bring the account back.
  await page.goto("/home");
  await page.waitForURL(/\/(signin|welcome)/);
  await settled(page);
  await podTrouble(me.context);
  const ended = me.context.waitForEvent("response", (response) => revocation.test(response.url()));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  expect((await ended).status()).toBe(200);
  // The same person can sign in again, on a sign-in of its own.
  await signIn(page, me.person);
  await me.close();
});
