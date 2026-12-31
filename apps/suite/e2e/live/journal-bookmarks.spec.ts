// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Journal and Bookmarks on a real server: photos that nobody else can read, and what comes in from
// another app's file. The demo pod gives every write a version and answers at once; this does not.
import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { podUrl } from "./origins";
import {
  createPerson,
  expect,
  logIn,
  newContext,
  onWrite,
  type Person,
  pageErrors,
  podTrouble,
  register,
  requestsAs,
  settled,
  signedIn,
  signIn,
  test,
} from "./people";

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first();

/** A small picture of one colour, as a file. */
async function picture(page: Page, colour: string): Promise<Buffer> {
  const png = await page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.fillStyle = fill;
    context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL("image/png").split(",")[1] as string;
  }, colour);
  return Buffer.from(png, "base64");
}
/** The addresses of the photos this page asks its pod for. */
function photosAsked(page: Page): Set<string> {
  const urls = new Set<string>();
  page.on("request", (request) => {
    if (/\/journal\/[^/]+\.png$/.test(request.url())) urls.add(request.url());
  });
  return urls;
}
/** What the server answers someone who isn't signed in. */
async function strangerGets(browser: Browser, url: string): Promise<number | undefined> {
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    return (await page.goto(url))?.status();
  } finally {
    await context.close();
  }
}

test("Journal keeps an entry with a photo that nobody else can read", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await page.goto("/journal");
  await button(page, "New entry").click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Title (optional)").fill("Harbour at dusk");
  await editor.getByLabel("Your words").fill("Nobody else needs to see this.");
  await editor.getByLabel("Attach photos").setInputFiles({
    name: "dusk.png",
    mimeType: "image/png",
    buffer: await picture(page, "darkslateblue"),
  });
  await editor.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(main(page).getByText("Harbour at dusk").first()).toBeVisible();
  await settled(page);
  await expect(page.locator(".jn-saving")).toHaveText("");

  const asked = photosAsked(page);
  await page.reload();
  await button(page, "Harbour at dusk").click();
  await button(page, "Open photo 1").click();
  const shown = page.locator(".jn-viewer img");
  await expect(shown).toBeVisible();
  // The picture itself, not an empty frame.
  expect(await shown.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(64);
  await page.goBack();
  await expect(page.locator(".jn-reader")).toBeVisible();

  const [photo, ...others] = asked;
  expect(photo).toBeTruthy();
  expect(others).toEqual([]);
  expect(await strangerGets(browser, photo as string)).toBe(401);
  // Someone else with an account of their own is refused as well, though not their own profile.
  const context = await newContext(browser);
  try {
    const slug = `mallory-${randomUUID().slice(0, 8)}`;
    const webId = `${podUrl(slug)}profile/card#me`;
    const account = await register(await context.newPage(), {
      ...{ name: slug, email: `${slug}@example.com`, password: `live-${randomUUID()}` },
      ...{ webId, storage: podUrl(slug) },
    });
    await account.pod({ name: slug, settings: { name: slug } });
    expect(await account.refusedTo(webId, [webId.split("#", 1)[0] as string])).toEqual([]);
    expect(await account.refusedTo(webId, [photo as string])).toEqual([`403 GET ${photo}`]);
  } finally {
    await context.close();
  }
});

test("Journal brings in another app's file, photo and all", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/journal");
  const document = {
    metadata: { version: "1.0" },
    entries: [
      {
        creationDate: "2023-08-14T09:30:00Z",
        text: "# Swallows\n\nThey left this morning.",
        tags: ["birds"],
        photos: [{ identifier: "P1", md5: "swallow", type: "png" }],
      },
      { creationDate: "2023-08-15T09:30:00Z", text: "Only the wires are left." },
      // Taken on a day without words.
      {
        creationDate: "2022-01-02T09:30:00Z",
        photos: [{ identifier: "P2", md5: "snow", type: "png" }],
      },
    ],
  };
  const zip = {
    name: "day-one.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipSync({
        "Journal.json": strToU8(JSON.stringify(document)),
        "photos/swallow.png": await picture(page, "steelblue"),
        "photos/snow.png": await picture(page, "snow"),
      }),
    ),
  };
  const importing = async () => {
    await button(page, "Journal options").click();
    await page.getByRole("menuitem", { name: "Import entries" }).click();
    await page.getByLabel("ZIP file").setInputFiles(zip);
  };
  await importing();
  const dialog = page.getByRole("dialog", { name: "Import entries" });
  await expect(dialog.getByRole("status")).toContainText("3 entries to import.");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(main(page).getByText("Only the wires are left.").first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(main(page).getByText(/^Imported/)).toHaveCount(0, { timeout: 60_000 });
  await settled(page);
  await page.reload();
  await button(page, "Swallows").click();
  const reader = page.locator(".jn-reader");
  await expect(reader).toContainText("They left this morning.");
  await expect(reader).toContainText("August 14, 2023");
  await expect(reader.getByRole("img")).toBeVisible();
  await button(page, "Close").click();
  const wordless = page.locator(".jn-entry").filter({ hasText: /^Photo/ });
  // A photo loads once its entry is near the screen, which on a phone takes some scrolling.
  await wordless.scrollIntoViewIfNeeded();
  await expect(wordless.getByRole("img")).toBeVisible();
  await importing();
  await expect(dialog.getByRole("status")).toContainText("Nothing new to import.");
});

test("Journal replays two offline saves and one private photo to a fresh browser", async ({
  browser,
}) => {
  test.slow();
  // A first entry has to create its private folder. No other pictures should be loaded.
  const me = await signedIn(browser, "Sky");
  try {
    const page = await me.context.newPage();
    const title = "At the observatory";
    await page.goto("/journal");
    await expect(button(page, "New entry")).toBeVisible();
    await settled(page);
    const save = async (name: string, words: string, attach: boolean) => {
      const editor = page.getByRole("dialog", { name, exact: true });
      if (attach) {
        await editor.getByLabel("Title (optional)").fill(title);
        await editor.getByLabel("Attach photos").setInputFiles({
          name: "stars.png",
          mimeType: "image/png",
          buffer: await picture(page, "midnightblue"),
        });
      }
      await editor.getByLabel("Your words").fill(words);
      await editor.getByRole("button", { name: "Save entry", exact: true }).click();
      await expect(editor).toBeHidden();
      await expect(page.locator(".jn-saving")).toHaveText("");
    };
    const entry = (on: Page) => on.getByRole("button", { name: title, exact: true });
    await page.context().setOffline(true);
    try {
      await button(page, "New entry").click();
      await save("New entry", "Before sunset", true);
      await expect(button(page, "Offline, 1 change waiting")).toBeVisible();
      await entry(page).click();
      const reader = page.getByRole("dialog", { name: title });
      await expect(reader).toContainText("Before sunset");
      await reader.getByRole("button", { name: "Edit entry" }).click();
      await save("Edit entry", "Saturn just above the trees", false);
      await expect(button(page, "Offline, 2 changes waiting")).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
    await expect(page.locator(".suite-offline-pill")).toHaveCount(0, { timeout: 45_000 });
    await settled(page);
    // A fresh device cannot answer from the original's cached journal or pending changes.
    const second = await newContext(browser);
    try {
      const other = await second.newPage();
      await signIn(other, me.person);
      const asked = photosAsked(other);
      await other.goto("/journal");
      await expect(entry(other)).toHaveCount(1);
      await entry(other).click();
      await expect(other.locator(".jn-reader")).toContainText("Saturn just above the trees");
      await button(other, "Open photo 1").click();
      const shown = other.locator(".jn-viewer img");
      await expect(shown).toBeVisible();
      await expect(shown).toHaveJSProperty("naturalWidth", 64);
      expect(asked.size).toBe(1);
      expect(await strangerGets(browser, [...asked][0] as string)).toBe(401);
    } finally {
      await second.close();
    }
  } finally {
    await me.close();
    expect.soft(pageErrors.splice(0)).toEqual([]);
  }
});

test("Bookmarks brings in a file, tags it all at once and keeps it", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/bookmarks");
  const names = Array.from({ length: 12 }, (_, index) => `Allotment tip ${index + 1}`);
  const file = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>
<DL><p><DT><H3>Plot</H3><DL><p>
${names.map((name, index) => `<DT><A HREF="https://tips.example/${index + 1}" ADD_DATE="1690000000">${name}</A>`).join("\n")}
</DL><p></DL><p>`;
  await button(page, "Bookmark options").click();
  await page.getByRole("menuitem", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await page
    .getByLabel("HTML, CSV or ZIP file")
    .setInputFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(file) });
  await expect(dialog.getByRole("status")).toContainText("12 bookmarks to import.");
  await dialog.getByRole("button", { name: "Import bookmarks", exact: true }).click();
  const rows = page.locator(".bkm-item").filter({ hasText: /Allotment tip/ });
  await expect(rows).toHaveCount(12);
  const status = page.locator(".bkm-save-status");
  await expect(status).toHaveText("", { timeout: 60_000 });

  await rows.first().getByRole("button", { name: "tips.example", exact: true }).click();
  await button(page, "Bookmark options").click();
  await page.getByRole("menuitem", { name: "Select bookmarks" }).click();
  await button(page, "Select all").click();
  await button(page, "Add tags").click();
  const tags = page.getByRole("dialog").getByRole("combobox", { name: "Tags" });
  await tags.fill("spring");
  await tags.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Add tags", exact: true }).click();
  const tagged = rows.filter({ hasText: "#spring" });
  await expect(tagged).toHaveCount(12);
  await expect(status).toHaveText("", { timeout: 60_000 });
  await settled(page);
  await page.reload();
  await expect(tagged).toHaveCount(12);
  // The folder it came from is still there beside the new tag.
  await expect(rows.filter({ hasText: "#Plot" })).toHaveCount(12);
});

// The link was in the list at once, and a reload before the server had it lost it without a word.
// A computer's browser asks before leaving, which Playwright answers; an iPhone's never does.
test("a link is still saved when the page reloads before the server has it", async ({ page }) => {
  await page.goto("/bookmarks");
  const input = page.getByLabel("Link to save", { exact: true });
  await expect(input).toBeVisible({ timeout: 20_000 });
  const row = main(page).locator(".bkm-item").filter({ hasText: "Slow roses" });
  const files = /\/bookmarks\/[^/]+$/;
  let held = 0;
  await podTrouble(page, ({ method, url }) => {
    if (method !== "PUT" || !files.test(url)) return undefined;
    held++;
    return new Promise(() => {}); // Never answered: the reload cuts it off.
  });
  await input.fill("https://example.org/slow-roses #garden");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toHaveCount(1);
  await expect.poll(() => held).toBeGreaterThan(0);
  await page.reload();
  await podTrouble(page);
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  await expect(row).toContainText("#garden");
  // It is in the pod now, once, and nothing is left to save.
  await settled(page);
  await page.reload();
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).filter((key) => key.startsWith("suite.bookmarks.")),
    ),
  ).toEqual([]);
});

test("a link from the browser button waits through signing in", async ({ browser, me }) => {
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(`/bookmarks#${"add"}=https%3A%2F%2Ftips.example%2Fpruning&title=Pruning+pears`);
    await expect(page).toHaveURL(/\/signin\?next=%2Fbookmarks$/);
    const provider = page.getByRole("button", { name: "Test pods" }).first();
    await expect(provider).toBeEnabled();
    await logIn(page, () => provider.click(), me.person);
    await expect(page).toHaveURL(/\/bookmarks$/, { timeout: 45_000 });
    await expect(page.getByLabel("Link to save", { exact: true })).toHaveValue(
      "https://tips.example/pruning",
      { timeout: 20_000 },
    );
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Pruning pears");
  } finally {
    await context.close();
  }
});

/** A new pod per journey, with no unrelated data or other test writing to it mid-check. */
async function binOwner(browser: Browser, label: string) {
  const owner = await signedIn(browser, label);
  const page = await owner.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // The browser can miss a request made through a service worker. Record the app's actual targets.
  const writes: string[] = [];
  await onWrite(page, ({ method, url }) => {
    if (method === "PUT" && url.startsWith(owner.person.storage)) writes.push(url);
    return "send";
  });
  const written = (pattern: RegExp) => {
    const url = writes.findLast((address) => pattern.test(address));
    if (!url) throw new Error(`No write matched ${pattern}`);
    return url;
  };
  const gets = (person: Person, urls: string[]) =>
    requestsAs(
      browser,
      person,
      urls.map((url) => ({ method: "GET", url })),
    );
  const privateBin = async (copy: string) => {
    const folder = new URL(".", copy).href;
    const guest = await createPerson(browser, "Reader");
    const urls = [folder, copy];
    expect(await gets(owner.person, urls)).toEqual([]);
    expect(await gets(guest, [guest.webId.split("#")[0] as string, ...urls])).toEqual(
      urls.map((url) => `403 GET ${url}`),
    );
    for (const url of urls) expect(await strangerGets(browser, url)).toBe(401);
  };
  const contents = async (present: string[], missing: string[]) => {
    expect(await gets(owner.person, [...present, ...missing])).toEqual(
      missing.map((url) => `404 GET ${url}`),
    );
  };
  const close = async () => {
    await owner.close();
    expect(errors).toEqual([]);
  };
  const uploadedPhotos = () => [
    ...new Set(writes.filter((url) => /\/journal\/[^/]+\.png$/.test(url))),
  ];
  return { page, written, uploadedPhotos, privateBin, contents, close };
}

async function waitForMove(page: Page, status: string) {
  const undo = button(page, "Undo");
  await expect(undo).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(undo).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(status)).toHaveText("");
  await settled(page);
}

async function writeEntry(page: Page, title: string, colours = ["teal"]) {
  await page.goto("/journal");
  await button(page, "New entry").click();
  const editor = page.getByRole("dialog", { name: "New entry" });
  await editor.getByLabel("Title (optional)").fill(title);
  await editor.getByLabel("Your words").fill("Swallows above the water, just before dusk.");
  const photos = [];
  for (const colour of colours)
    photos.push({
      name: `${colour}.png`,
      mimeType: "image/png",
      buffer: await picture(page, colour),
    });
  await editor.getByLabel("Attach photos").setInputFiles(photos);
  await editor.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(button(page, title)).toBeVisible();
  await expect(page.locator(".jn-saving")).toHaveText("");
  await settled(page);
}

async function writeAndDelete(page: Page, title: string, colours = ["teal"]) {
  await writeEntry(page, title, colours);
  const move = async () => {
    await page.locator(".jn-reader").getByRole("button", { name: "Delete", exact: true }).click();
    await waitForMove(page, ".jn-saving");
  };
  await button(page, title).click();
  await move();
  return move;
}

test("Journal recovers an uploaded photo after a refused save and reload", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, uploadedPhotos, contents, close } = await binOwner(browser, "Traveller");
  try {
    await page.goto("/journal");
    await button(page, "New entry").click();
    const editor = page.getByRole("dialog", { name: "New entry" });
    const title = "The last train";
    await editor.getByLabel("Title (optional)").fill(title);
    await editor.getByLabel("Your words").fill("Home before midnight.");
    await editor.getByLabel("Attach photos").setInputFiles({
      name: "train.png",
      mimeType: "image/png",
      buffer: await picture(page, "midnightblue"),
    });
    await podTrouble(page, ({ method, url }) =>
      method === "PUT" && /\/journal\/[^/]+\.ttl$/.test(url) ? 403 : undefined,
    );
    await editor.getByRole("button", { name: "Save entry" }).click();
    await expect(main(page).getByRole("alert")).toContainText("You don't have access.");
    await expect(button(page, "Retry unsaved changes")).toBeVisible();
    const photos = uploadedPhotos();
    expect(photos).toHaveLength(1);
    await contents(photos, []);
    await podTrouble(page);
    await page.reload();
    await button(page, "Continue writing").click();
    await expect(editor.getByLabel("Your words")).toHaveValue("Home before midnight.");
    await expect(editor.getByAltText("Journal attachment 1")).toBeVisible();
    await editor.getByRole("button", { name: "Save entry" }).click();
    await expect(button(page, title)).toBeVisible();
    await expect(page.locator(".jn-saving")).toHaveText("");
    await settled(page);
    await page.reload();
    await button(page, title).click();
    await expect(button(page, "Open photo 1")).toBeVisible();
    expect(uploadedPhotos()).toEqual(photos);
    await button(page, "Close").click();
    await expect(button(page, "Continue writing")).toHaveCount(0);
  } finally {
    await close();
  }
});

test("Journal keeps the address of a refused photo clean-up after retry", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, uploadedPhotos, contents, close } = await binOwner(browser, "Climber");
  try {
    await page.goto("/journal");
    await button(page, "New entry").click();
    const editor = page.getByRole("dialog", { name: "New entry" });
    await editor.getByLabel("Title (optional)").fill("On the ridge");
    await editor.getByLabel("Attach photos").setInputFiles({
      name: "ridge.png",
      mimeType: "image/png",
      buffer: await picture(page, "navy"),
    });
    let original = "";
    const deletes: string[] = [];
    await podTrouble(page, ({ method, url }) => {
      if (method === "PUT" && /\/journal\/[^/]+\.png$/.test(url)) original = url;
      if (original && url === `${original}.acl`) return 403;
      if (method === "DELETE" && url === original) {
        deletes.push(url);
        return 403;
      }
      return undefined;
    });
    await editor.getByRole("button", { name: "Save entry" }).click();
    const warning = page.getByRole("region", { name: "Photos to check" });
    await expect(warning).toBeVisible();
    await expect(main(page)).toContainText("You don't have access.");
    expect(original).not.toBe("");
    expect(deletes).toEqual([original]);
    await expect(warning.getByRole("alert")).not.toContainText(original);
    await podTrouble(page);
    await button(page, "Retry unsaved changes").click();
    await expect(button(page, "On the ridge")).toBeVisible();
    await expect(page.locator(".jn-saving")).toHaveText("");
    await settled(page);
    await button(page, "Show photo addresses").click();
    await expect(warning.getByRole("listitem")).toHaveText([original]);
    const uploads = uploadedPhotos();
    expect(uploads).toHaveLength(2);
    await contents(uploads, []);
    await button(page, "Dismiss photo warning").click();
    await expect(warning).toHaveCount(0);
    await page.reload();
    await button(page, "On the ridge").click();
    await expect(button(page, "Open photo 1").locator("img")).toHaveJSProperty("naturalWidth", 64);
  } finally {
    await close();
  }
});

test("Journal keeps both devices' words and photos after conflicting edits", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const me = await signedIn(browser, "Sailor");
  const second = await newContext(browser);
  try {
    const page = await me.context.newPage();
    const other = await second.newPage();
    await writeEntry(page, "The crossing", []);
    await signIn(other, me.person);
    await other.goto("/journal");
    const edit = async (on: Page, title: string, words: string, colour: string) => {
      await button(on, "The crossing").click();
      await button(on, "Edit entry").click();
      const editor = on.getByRole("dialog", { name: "Edit entry" });
      await editor.getByLabel("Title (optional)").fill(title);
      await editor.getByLabel("Your words").fill(words);
      await editor.getByLabel("Attach photos").setInputFiles({
        name: "sea.png",
        mimeType: "image/png",
        buffer: await picture(on, colour),
      });
      return editor.getByRole("button", { name: "Save entry" });
    };
    const mine = await edit(page, "At sea", "From the ferry", "navy");
    const theirs = await edit(other, "Back on land", "From the harbour", "green");
    await theirs.click();
    await expect(button(other, "Back on land")).toBeVisible();
    await expect(other.locator(".jn-saving")).toHaveText("");
    await settled(other);
    await mine.click();
    await expect(button(page, "Back on land")).toBeVisible();
    await button(page, "Review versions").click();
    const review = page.getByRole("dialog", { name: "Review versions" });
    await expect(review).toContainText("From the ferry");
    await expect(review).toContainText("From the harbour");
    await expect(review.getByRole("img")).toHaveCount(2);
    await review.getByRole("button", { name: "Keep both" }).click();
    await expect(review).toBeHidden();
    await expect(page.locator(".jn-saving")).toHaveText("");
    await settled(page);
    await other.reload();
    await expect(other.locator(".jn-entry")).toHaveCount(2);
    for (const [title, words, colour] of [
      ["At sea", "From the ferry", [0, 0, 128]],
      ["Back on land", "From the harbour", [0, 128, 0]],
    ] as const) {
      await button(other, title).click();
      await expect(other.locator(".jn-reader")).toContainText(words);
      const photo = button(other, "Open photo 1").locator("img");
      await expect(photo).toHaveJSProperty("naturalWidth", 64);
      expect(
        await photo.evaluate((image: HTMLImageElement) => {
          const context = document
            .createElement("canvas")
            .getContext("2d") as CanvasRenderingContext2D;
          context.drawImage(image, 0, 0);
          return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
        }),
      ).toEqual(colour);
      await button(other, "Close").click();
    }
  } finally {
    await second.close();
    await me.close();
  }
});

test("Journal retries just the missing Day One photo from the same second", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, uploadedPhotos, close } = await binOwner(browser, "Hiker");
  try {
    await page.goto("/journal");
    const entries = ["lake", "sky"].map((identifier) => ({
      creationDate: "2025-04-12T10:30:00Z",
      photos: [{ identifier, type: "png" }],
    }));
    const archive = {
      name: "day-one.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(
        zipSync({
          "Journal.json": strToU8(JSON.stringify({ entries })),
          "photos/lake.png": await picture(page, "green"),
          "photos/sky.png": await picture(page, "navy"),
        }),
      ),
    };
    const pick = async () => {
      await button(page, "Journal options").click();
      await page.getByRole("menuitem", { name: "Import entries" }).click();
    };
    const dialog = page.getByRole("dialog", { name: "Import entries" });
    const choose = async (status: string) => {
      await dialog.getByLabel("ZIP file").setInputFiles(archive);
      await expect(dialog.getByRole("status")).toContainText(status);
    };
    await pick();
    await choose("2 entries to import.");
    let uploads = 0;
    await podTrouble(page, ({ method, url }) =>
      method === "PUT" && /\/journal\/[^/]+\.png$/.test(url) && ++uploads === 2 ? 403 : undefined,
    );
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(button(page, "Import again")).toBeVisible();
    await expect(main(page)).toContainText("You don't have access.");
    await podTrouble(page);
    await button(page, "Import again").click();
    await choose("1 entry to import.");
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.locator(".jn-entry")).toHaveCount(2);
    await settled(page);
    await page.reload();
    await expect(page.locator(".jn-entry img")).toHaveCount(2);
    expect(uploadedPhotos()).toHaveLength(2);
    await pick();
    await choose("Nothing new to import.");
  } finally {
    await close();
  }
});

test("Journal restores a retried deletion at a fresh address after reload", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, written, contents, close } = await binOwner(browser, "Watcher");
  try {
    const title = "Swallows over the lake";
    await writeEntry(page, title);
    const original = written(/\/journal\/[^/]+\.ttl$/);
    const photo = written(/\/journal\/[^/]+\.png$/);
    await podTrouble(page, ({ url, method }) =>
      method === "DELETE" && url === original ? 504 : undefined,
    );
    await button(page, title).click();
    await page.locator(".jn-reader").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(button(page, "Undo")).toBeVisible();
    await page.mouse.move(0, 0);
    const retry = button(page, "Retry unsaved changes");
    await expect(retry).toBeVisible({ timeout: 30_000 });
    const copy = written(/\/journal\/\.trash\/[^/]+\.ttl$/);
    await contents([original, copy, photo], []);
    await podTrouble(page);
    await retry.click();
    await expect(page.locator(".jn-saving")).toHaveText("");
    await settled(page);
    await contents([copy, photo], [original]);

    // Only the saved copy can tell a fresh page that the first DELETE may still arrive.
    await page.goto("/journal?view=deleted");
    const deleted = page.getByRole("region", { name: "Recently deleted" });
    await deleted.getByRole("button", { name: `Restore “${title}”` }).click();
    await expect(deleted.getByRole("status")).toContainText("is back in your journal");
    await settled(page);
    const restored = written(/\/journal\/[^/]+\.ttl$/);
    expect(restored).not.toBe(original);
    await contents([restored, photo], [original, copy]);
    await page.goto("/journal");
    await button(page, title).click();
    await expect(page.locator(".jn-reader")).toContainText("Swallows above the water");
    await expect(button(page, "Open photo 1")).toBeVisible();
  } finally {
    await close();
  }
});

test("Journal cancels a ZIP when sign-out interrupts a photo read", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, written, close } = await binOwner(browser, "Walker");
  const reply = Promise.withResolvers<number>();
  try {
    await writeEntry(page, "Words for me alone");
    const photo = written(/\/journal\/[^/]+\.png$/);
    // Start with an empty photo cache and no thumbnails on screen.
    await page.goto("/journal?view=moods");
    await expect(page.getByRole("region", { name: "Moods" })).toBeVisible();
    let reading = false;
    await podTrouble(page, ({ method, url }) => {
      if (url !== photo || method !== "GET") return;
      reading = true;
      return reply.promise;
    });
    const downloads: string[] = [];
    page.on("download", (file) => downloads.push(file.suggestedFilename()));
    await button(page, "Journal options").click();
    await page.getByRole("menuitem", { name: "Export with photos (ZIP)" }).click();
    await expect.poll(() => reading).toBe(true);
    await expect(page.getByText("Preparing your journal…")).toBeVisible();
    await button(page, /^Account: /).click();
    await button(page, "Sign out").click();
    await page.waitForURL(/\/(signin|welcome)/);
    reply.resolve(503);
    await settled(page);
    await expect(page.getByText("Preparing your journal…")).toHaveCount(0);
    await expect(page.getByText(/photo couldn't be read|Couldn't export your journal/)).toHaveCount(
      0,
    );
    expect(downloads).toEqual([]);
  } finally {
    reply.resolve(503);
    await close();
  }
});

test("Journal keeps its bin private, restores the words and photo, then deletes only the entry", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, written, privateBin, contents, close } = await binOwner(browser, "Writer");
  try {
    const title = "The last swallows";
    const moveAgain = await writeAndDelete(page, title);
    const original = written(/\/journal\/[^/]+\.ttl$/);
    const photo = written(/\/journal\/[^/]+\.png$/);
    const copy = written(/\/journal\/\.trash\/[^/]+\.ttl$/);
    await privateBin(copy);
    await contents([copy, photo], [original]);

    await page.goto("/journal?view=deleted");
    const deleted = page.getByRole("region", { name: "Recently deleted" });
    await deleted.getByRole("button", { name: `Restore “${title}”` }).click();
    await expect(deleted.getByRole("status")).toContainText("is back in your journal");
    await settled(page);
    await contents([original, photo], [copy]);

    await page.goto("/journal");
    await button(page, title).click();
    await expect(page.locator(".jn-reader")).toContainText(
      "Swallows above the water, just before dusk.",
    );
    await button(page, "Open photo 1").click();
    const image = page.locator(".jn-viewer img");
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((item: HTMLImageElement) => item.naturalWidth)).toBe(64);
    await page.goBack();
    await expect(page.locator(".jn-reader")).toBeVisible();
    await moveAgain();
    const second = written(/\/journal\/\.trash\/[^/]+\.ttl$/);
    expect(second).not.toBe(copy);
    await contents([second, photo], [original]);

    await page.goto("/journal?view=deleted");
    await deleted.getByRole("button", { name: `Delete for good “${title}”` }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("This can't be undone");
    await expect(confirm).toContainText("Photos stay in your journal folder in Drive.");
    await confirm.getByRole("button", { name: "Delete for good", exact: true }).click();
    await expect(deleted.getByRole("status")).toHaveText(
      `“${title}” deleted for good. Photos stay in your journal folder in Drive.`,
      { timeout: 60_000 },
    );
    await settled(page);
    await contents([photo], [original, copy, second]);
    await page.reload();
    await expect(deleted.getByText("Nothing here.")).toBeVisible();
  } finally {
    await close();
  }
});

test("Journal keeps both the bookmarked photo and the unlinked photo in Drive", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, written, uploadedPhotos, contents, close } = await binOwner(browser, "Birder");
  try {
    const title = "Swallows on the wire";
    await writeAndDelete(page, title, ["teal", "steelblue"]);
    const original = written(/\/journal\/[^/]+\.ttl$/);
    const copy = written(/\/journal\/\.trash\/[^/]+\.ttl$/);
    const [linked, unlinked, ...others] = uploadedPhotos();
    if (!linked || !unlinked) throw new Error("Expected two different photos");
    expect(others).toEqual([]);
    await contents([copy, linked, unlinked], [original]);

    await page.goto("/bookmarks");
    await page.getByLabel("Link to save", { exact: true }).fill(linked);
    await button(page, "Save").click();
    const link = page.locator(".bkm-item").getByRole("link");
    await expect(link).toHaveAttribute("href", linked);
    await expect(page.locator(".bkm-save-status")).toHaveText("");
    await settled(page);
    const bookmark = written(/\/bookmarks\/[^./][^/]*$/);
    await contents([bookmark, linked, unlinked], []);

    await page.goto("/journal?view=deleted");
    const deleted = page.getByRole("region", { name: "Recently deleted" });
    await deleted.getByRole("button", { name: `Delete for good “${title}”` }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete for good", exact: true })
      .click();
    await expect(deleted.getByRole("status")).toHaveText(
      `“${title}” deleted for good. Photos stay in your journal folder in Drive.`,
      { timeout: 60_000 },
    );
    await settled(page);
    await contents([bookmark, linked, unlinked], [original, copy]);
    await page.goto("/bookmarks");
    await expect(link).toHaveAttribute("href", linked);
  } finally {
    await close();
  }
});

test("Journal reports a refused bin and keeps the photo when the listing fails", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, written, contents, close } = await binOwner(browser, "Walker");
  try {
    const title = "Birds on the water";
    await writeAndDelete(page, title);
    const photo = written(/\/journal\/[^/]+\.png$/);
    const copy = written(/\/journal\/\.trash\/[^/]+\.ttl$/);
    const bin = new URL(".", copy).href;
    const blocked = (status: number) =>
      podTrouble(page, ({ url, method }) => (url === bin && method === "GET" ? status : undefined));
    await blocked(403);
    await page.goto("/journal?view=deleted");
    const deleted = page.getByRole("region", { name: "Recently deleted" });
    await expect(deleted).toContainText("You don't have access");
    await expect(deleted).not.toContainText(title);
    await blocked(503);
    await deleted.getByRole("button", { name: "Try again" }).click();
    await expect(deleted).toContainText("We couldn't open your recently deleted entries.");
    await contents([copy, photo], []);
    await podTrouble(page);
    await deleted.getByRole("button", { name: "Retry" }).click();
    await deleted.getByRole("button", { name: `Delete for good “${title}”` }).click();
    await blocked(503);
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete for good", exact: true })
      .click();
    await expect(deleted.getByRole("status")).toHaveText(
      `“${title}” deleted for good. Photos stay in your journal folder in Drive.`,
      { timeout: 60_000 },
    );
    await podTrouble(page);
    await settled(page);
    await contents([photo], [copy]);
  } finally {
    await close();
  }
});

test("Bookmarks keeps its bin private, restores the link and tags, then deletes it for good", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, written, privateBin, contents, close } = await binOwner(browser, "Gardener");
  try {
    await page.goto("/bookmarks");
    const title = "Bluebells in May";
    const address = "https://example.org/bluebells-in-May";
    await page.getByLabel("Link to save", { exact: true }).fill(`${address} #spring`);
    await button(page, "Save").click();
    const link = page.getByRole("link", { name: title, exact: true });
    await expect(link).toHaveAttribute("href", address);
    await expect(page.locator(".bkm-save-status")).toHaveText("");
    await settled(page);
    const original = written(/\/bookmarks\/[^./][^/]*$/);
    const move = async () => {
      await button(page, `Actions for ${title}`).click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      await waitForMove(page, ".bkm-save-status");
      await page.goto("/bookmarks?view=deleted");
      await expect(page.locator(".bkm-deleted")).toContainText(title);
      return written(/\/bookmarks\/\.trash\/[^/]+\.ttl$/);
    };
    const copy = await move();
    await privateBin(copy);
    await contents([copy], [original]);
    await button(page, `Restore ${title}`).click();
    await expect(page.locator(".bkm-deleted-status")).toContainText("Restored");
    await settled(page);
    await contents([original], [copy]);
    await page.goto("/bookmarks");
    await expect(link).toHaveAttribute("href", address);
    await expect(page.locator(".bkm-item", { has: link })).toContainText("#spring");

    const second = await move();
    expect(second).not.toBe(copy);
    await button(page, `Delete for good: ${title}`).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete for good", exact: true })
      .click();
    await expect(page.locator(".bkm-deleted-status")).toContainText("for good");
    await settled(page);
    await contents([], [original, copy, second]);
    await page.reload();
    await expect(page.getByText("Nothing deleted recently")).toBeVisible();
    await page.goto("/bookmarks");
    await expect(page.getByLabel("Link to save", { exact: true })).toBeVisible();
    await expect(link).toHaveCount(0);
  } finally {
    await close();
  }
});
