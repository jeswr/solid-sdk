// AUTHORED-BY Claude Opus 5.6
// The whole life of an account on a real server, and two people working together.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type Locator, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { markKnownGap } from "./known-gaps";
import { POD_ORIGIN, podUrl } from "./origins";
import {
  expect,
  logIn,
  newContext,
  type Person,
  pageErrors,
  type SignedIn,
  settled,
  sheetCsv,
  signedIn,
  signIn,
} from "./people";

test.beforeEach(() => markKnownGap(test.info()));
/** No page in a journey may throw. Refusals are not failures here: a shared link starts with one. */
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

test("sign up, first run, make something, sign out and come back to it", async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  const username = `fern-${randomUUID().slice(0, 8)}`;
  const person: Person = {
    name: "Fern Hollis",
    email: `${username}@registration.invalid`,
    password: `live-${randomUUID()}`,
    storage: podUrl(username),
    webId: `${podUrl(username)}profile/card#me`,
  };
  await test.step("sign up", async () => {
    await page.goto(`/signup?provider=${encodeURIComponent(`${POD_ORIGIN}/`)}`);
    await page.getByRole("textbox", { name: "Username", exact: true }).fill(username);
    // A server that hides what a stranger may not read cannot say whether a name is free.
    await expect(
      page
        .getByText(`${username} is available.`)
        .or(page.getByText(`We can't tell whether ${username} is free`)),
    ).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(person.password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create my account", exact: true }).click();
    const start = page.getByRole("button", { name: "Sign in", exact: true });
    await expect(start).toBeVisible();
    await logIn(page, () => start.click(), person);
    await page.waitForURL(/\/onboarding\/?$/);
  });
  await test.step("first run", async () => {
    await expect(page.getByRole("heading", { level: 1, name: "This is your pod" })).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const name = page.getByRole("textbox", { name: "Display name", exact: true });
    await name.fill(person.name);
    await name.press("Tab");
    await expect(page.getByRole("status").filter({ hasText: "Name saved" })).toBeVisible();
    await page.getByRole("radio", { name: "Dark", exact: true }).check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Skip setup" }).click();
    await page.waitForURL(/\/home\/?$/);
    await expect(page.locator("html")).toHaveClass(/dark/);
  });
  const note = page.getByRole("main").getByText("Ring the nursery").first();
  await test.step("make something", async () => {
    await page.goto("/notes");
    await page.getByRole("button", { name: "Create a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Ring the nursery");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(note).toBeVisible();
    await settled(page);
  });
  await test.step("sign out leaves nothing behind", async () => {
    await page.goto("/home");
    await page.getByRole("button", { name: `Account: ${person.name}`, exact: true }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.waitForURL(/\/(signin|welcome)/);
    // Leaving straight away must not stop the sign-out: it once left the sign-in stored, and the
    // next page signed the person back in.
    await page.goto("/signin");
    await expect(page.getByRole("button", { name: /Test pods/ }).first()).toBeEnabled();
    await page.goto("/notes");
    await expect(page.getByText("Ring the nursery")).toHaveCount(0);
  });
  await test.step("sign back in", async () => {
    await signIn(page, person);
    expect(new URL(page.url()).pathname).not.toMatch(/onboarding/);
    await page.goto("/notes");
    await expect(note).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.goto("/settings/account");
    await expect(page.getByText(person.name).first()).toBeVisible();
  });
  await context.close();
});

test.describe("two people", () => {
  let alice: SignedIn;
  let bob: SignedIn;
  test.beforeAll(async ({ browser }) => {
    // Each is kept as soon as it is there, so that one failing still closes the other.
    const people = await Promise.allSettled([
      signedIn(browser, "Alice").then((person) => {
        alice = person;
      }),
      signedIn(browser, "Bob").then((person) => {
        bob = person;
      }),
    ]);
    for (const person of people) if (person.status === "rejected") throw person.reason;
  });
  test.afterAll(async () => {
    const closed = await Promise.allSettled([alice?.close(), bob?.close()]);
    for (const result of closed) if (result.status === "rejected") throw result.reason;
  });

  /** Give Bob a role in an open share dialog, where he then appears by name. */
  async function shareWithBob(page: Page, dialog: Locator, role: "Viewer" | "Editor") {
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(bob.person.webId);
    await picker.press("Enter");
    await dialog.getByRole("combobox", { name: "New person's role", exact: true }).click();
    await page.getByRole("option", { name: role, exact: true }).click();
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    const row = personIn(dialog);
    await expect(row.getByRole("combobox")).toContainText(role);
  }
  /** Someone in the list of people, not the toast that names them. */
  const personIn = (dialog: Locator) =>
    dialog
      .getByRole("region", { name: "People with access", exact: true })
      .getByRole("listitem")
      .filter({ hasText: bob.person.name });
  /** The link a person would paste into a message, once sharing has finished saving. */
  async function copiedLink(page: Page, dialog: Locator): Promise<string> {
    await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    return link;
  }
  /** Bob opens the link; his account goes to another person's pod only once he agrees. */
  async function openShared(link: string): Promise<Page> {
    const theirs = await bob.context.newPage();
    await theirs.goto(link);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    return theirs;
  }

  test("a document shared for editing carries both people's words", async () => {
    const page = await alice.context.newPage();
    await page.goto("/docs/new");
    await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Allotment rota");
    await page.getByRole("textbox", { name: "Document body" }).fill("Alice: Mondays");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await shareWithBob(page, dialog, "Editor");
    const theirs = await openShared(await copiedLink(page, dialog));
    const body = theirs.getByRole("textbox", { name: "Document body" });
    await expect(body).toContainText("Alice: Mondays");
    await body.press("Control+End");
    await body.pressSequentially(" Bob: Tuesdays");
    await expect(theirs.getByText(/^Saved/).first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Document body" })).toContainText(
      "Bob: Tuesdays",
    );
    await theirs.close();
    await page.close();
  });

  test("a file shared from Drive opens for that person, until it is taken back", async () => {
    const page = await alice.context.newPage();
    await page.goto("/drive/my");
    // The first visit to a new pod creates Drive's folder.
    await page.getByTestId("drive-upload-input").waitFor({ state: "attached", timeout: 25_000 });
    await page.getByTestId("drive-upload-input").setInputFiles({
      name: "gate-code.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("The gate code is 4412"),
    });
    const row = page.locator("tr[data-url]").filter({ hasText: "gate-code.txt" });
    await expect(row).toBeVisible();
    const url = (await row.getAttribute("data-url")) as string;
    const link = async () => {
      await row.focus();
      if ((await row.getAttribute("aria-selected")) !== "true") await row.press("Space");
      await page
        .getByRole("toolbar", { name: "Selection actions", exact: true })
        .getByRole("button", { name: "Share", exact: true })
        .click();
      return page.getByRole("dialog", { name: "Share gate-code.txt", exact: true });
    };
    const dialog = await link();
    await shareWithBob(page, dialog, "Viewer");

    const theirs = await openShared(`/drive/p/${encodeRef(url)}`);
    await expect(theirs.getByText("The gate code is 4412")).toBeVisible();
    const person = personIn(dialog);
    await person.getByRole("combobox").click();
    await page.getByRole("option", { name: /Remove/ }).click();
    await expect(person).toHaveCount(0);
    await theirs.reload();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByText("You don't have access to this file")).toBeVisible();
    await expect(theirs.getByText("The gate code is 4412")).toHaveCount(0);
    await theirs.close();
    await page.close();
  });

  test("a private folder shared from Drive opens for that person", async () => {
    const page = await alice.context.newPage();
    await page.goto("/drive/my");
    await page.getByTestId("drive-upload-input").waitFor({ state: "attached", timeout: 25_000 });
    await page.keyboard.press("Shift+F");
    const create = page.getByRole("dialog", { name: "New folder", exact: true });
    await create.getByRole("textbox").fill("Plot plans");
    await create.getByRole("button", { name: "Create", exact: true }).click();
    const row = page.locator("tr[data-url]").filter({ hasText: "Plot plans" });
    await expect(row).toBeVisible();
    const url = (await row.getAttribute("data-url")) as string;
    await page.goto(`/drive/f/${encodeRef(url)}`);
    await page.getByTestId("drive-upload-input").setInputFiles({
      name: "beds.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Four beds"),
    });
    await expect(page.locator("tr[data-url]").filter({ hasText: "beds.txt" })).toBeVisible();
    await settled(page);
    await page.goto("/drive/my");
    await row.focus();
    if ((await row.getAttribute("aria-selected")) !== "true") await row.press("Space");
    await page
      .getByRole("toolbar", { name: "Selection actions", exact: true })
      .getByRole("button", { name: "Share", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Share Plot plans", exact: true });
    await shareWithBob(page, dialog, "Viewer");
    const theirs = await openShared(`/drive/f/${encodeRef(url)}`);
    await expect(theirs.locator("tr[data-url]").filter({ hasText: "beds.txt" })).toBeVisible();
    await theirs.close();
    await page.close();
  });

  test("a room in Alice's pod takes messages from both, once Bob agrees to open it", async () => {
    const page = await alice.context.newPage();
    await page.goto("/chat/new");
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: /^Make it a room/ }).click();
    await form.getByLabel("Room name").fill("Allotment");
    const people = form.getByRole("combobox");
    await people.fill(bob.person.webId);
    await form.getByRole("button", { name: "Add person" }).click();
    await form.getByRole("button", { name: "Create room" }).click();
    // Told through his inbox where that works here; the link is what Alice can always send.
    await page.getByRole("button", { name: "Open conversation" }).click();
    await page.waitForURL(/\/chat\/r\//);
    const link = page.url();
    const message = page.getByRole("textbox", { name: "Message", exact: true });
    await message.fill("Alice: the shed key is under the pot");
    await message.press("Enter");
    const log = page.getByRole("log", { name: "Messages" });
    await expect(log).toContainText("the shed key is under the pot");
    await settled(page);

    const theirs = await bob.context.newPage();
    const asked: string[] = [];
    theirs.on("request", (request) => {
      if (request.url().startsWith(alice.person.storage)) asked.push(request.url());
    });
    await theirs.goto(link);
    const open = theirs.getByRole("button", { name: "Open with your account", exact: true });
    await expect(open).toBeVisible();
    await settled(theirs);
    // Not one request to Alice's pod before Bob agreed to it.
    expect(asked).toEqual([]);
    await open.click();
    const theirLog = theirs.getByRole("log", { name: "Messages" });
    await expect(theirLog).toContainText("the shed key is under the pot");
    await theirs.getByRole("button", { name: "Join room" }).click();
    const reply = theirs.getByRole("textbox", { name: "Message", exact: true });
    await reply.fill("Bob: thanks, watering tonight");
    await reply.press("Enter");
    await expect(theirLog).toContainText("watering tonight");
    await theirs
      .getByRole("article")
      .filter({ hasText: "shed key" })
      .getByRole("button", { name: "Add reaction" })
      .click();
    await theirs.getByRole("menuitem", { name: "React with 👍" }).click();
    await expect(theirs.getByRole("button", { name: /1 reaction, including you/ })).toBeVisible();
    // Alice's open page finds the reply by itself.
    await expect(log).toContainText("watering tonight", { timeout: 25_000 });
    await message.fill("Alice: lovely");
    await message.press("Enter");
    await expect(theirLog).toContainText("lovely", { timeout: 25_000 });
    await theirs.locator('.chat-composer input[type="file"]').setInputFiles({
      name: "rota.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Bob: Tuesdays"),
    });
    await expect(theirs.locator(".chat-draft-files")).toContainText("rota.txt");
    await reply.press("Enter");
    await expect(theirLog.getByRole("button", { name: "Download rota.txt" })).toBeVisible();
    await settled(theirs);
    await settled(page);

    await page.reload();
    await expect(log).toContainText("the shed key is under the pot");
    await expect(log).toContainText("watering tonight");
    await log.getByRole("link", { name: "rota.txt" }).click();
    await expect(page.getByText("Bob: Tuesdays")).toBeVisible();

    // The permission is not kept: Bob is asked again, and the room waits for him under its name.
    // The room he has open keeps looking for messages, so that page goes before the count starts.
    await theirs.goto("about:blank");
    asked.length = 0;
    await theirs.goto("/chat");
    const waiting = theirs.getByRole("navigation", { name: "Conversations" });
    await expect(waiting.getByRole("link", { name: /Allotment/ })).toBeVisible();
    await settled(theirs);
    expect(asked).toEqual([]);
    await waiting.getByRole("link", { name: /Allotment/ }).click();
    await open.click();
    await expect(theirLog).toContainText("the shed key is under the pot");
    await expect(theirLog).toContainText("watering tonight");
    await expect(theirLog).toContainText("lovely");

    // A file kept there is saved under the same permission.
    const [download] = await Promise.all([
      theirs.waitForEvent("download"),
      theirLog.getByRole("button", { name: "Download rota.txt" }).click(),
    ]);
    expect(await readFile(await download.path(), "utf8")).toBe("Bob: Tuesdays");
    await theirs.getByRole("button", { name: "Conversation options" }).click();
    await theirs.getByRole("menuitem", { name: "Leave room" }).click();
    await expect(waiting.getByRole("link", { name: /Allotment/ })).toHaveCount(0);
    await settled(theirs);
    asked.length = 0;
    // Left, with the permission given back: his page is quiet towards Alice's pod.
    await theirs.waitForTimeout(12_000);
    expect(asked).toEqual([]);

    // Taken out of the room, he is turned away by the pod itself, whatever his page asks.
    await page.goto(link);
    await expect(log).toContainText("the shed key is under the pot");
    await page.getByRole("button", { name: "Toggle details pane" }).click();
    await page.getByRole("button", { name: /^Remove Bob/ }).click();
    const sure = page.getByRole("alertdialog");
    await sure.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("Removed from this room")).toBeVisible();
    await theirs.goto(link);
    await open.click();
    await expect(theirs.getByText(/didn't let your account in/)).toBeVisible();
    await theirs.close();
    await page.close();
  });

  test("a shared Tasks project takes tasks from both people", async () => {
    const page = await alice.context.newPage();
    await page.goto("/tasks/inbox");
    await expect(page.getByText("Your Inbox is empty")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "New project", exact: true }).click();
    await page.getByLabel("New project name", { exact: true }).fill("Plot 12");
    await page.getByLabel("New project name", { exact: true }).press("Enter");
    await page
      .getByRole("link", { name: /Plot 12/ })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Plot 12" })).toBeVisible();
    const add = async (on: Page, title: string) => {
      await on.keyboard.press("q");
      const input = on.getByPlaceholder(/^Add a task…/);
      await input.fill(title);
      await input.press("Enter");
      await input.press("Escape");
      await expect(on.getByRole("main").getByText(title).first()).toBeVisible();
    };
    await add(page, "Mend the fence");
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Share Plot 12", exact: true });
    await shareWithBob(page, dialog, "Editor");
    const theirs = await openShared(await copiedLink(page, dialog));
    await expect(theirs.getByRole("main").getByText("Mend the fence").first()).toBeVisible();
    await add(theirs, "Order gravel");
    await settled(theirs);
    await page.reload();
    await expect(page.getByRole("main").getByText("Order gravel").first()).toBeVisible();
    await theirs.close();
    await page.close();
  });

  test("an invited guest answers an event, and is shut out once taken off the list", async () => {
    const page = await alice.context.newPage();
    await page.goto("/events");
    await page.getByRole("button", { name: "New event", exact: true }).first().click();
    const form = page.getByRole("dialog", { name: "New event" });
    await form.getByLabel("Name", { exact: true }).fill("Harvest supper");
    await form.getByLabel("Start date", { exact: true }).fill("2027-09-18");
    await form.getByRole("radio", { name: /^Only people I invite/ }).check();
    await form.getByRole("combobox", { name: /Guests/ }).fill(bob.person.webId);
    await form.getByRole("combobox", { name: /Guests/ }).press("Enter");
    await form.getByRole("button", { name: "Publish", exact: true }).click();
    // On ACP publishing reads the rules of every folder above, for each of its documents.
    await expect(page.getByRole("heading", { name: "1 person invited" })).toBeVisible({
      timeout: 45_000,
    });
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Copy invite link", exact: true }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());

    const theirs = await openShared(link);
    await expect(theirs.getByRole("heading", { name: "Harvest supper" })).toBeVisible();
    await theirs.getByLabel("Note for the host (optional)").fill("Bringing plums");
    await theirs.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(theirs.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("region", { name: "Replies" })).toContainText("Bringing plums");

    await page.getByRole("button", { name: "Invite people", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Invite people" })
      .getByRole("button", { name: /^Remove / })
      .click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await settled(page);
    await theirs.goto(link);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByText("The host hasn't invited this account.")).toBeVisible();
    await expect(theirs.getByRole("heading", { name: "Harvest supper" })).toHaveCount(0);
    await theirs.close();
    await page.close();
  });

  test("a shared note opens for the other person", async () => {
    const page = await alice.context.newPage();
    await page.goto("/notes");
    await page.getByRole("button", { name: "Create a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Water butt");
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Check the tap");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await settled(page);
    await page.getByRole("main").getByText("Water butt").first().click();
    await page.getByRole("button", { name: "Share note", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    await shareWithBob(page, dialog, "Viewer");
    const theirs = await openShared(await copiedLink(page, dialog));
    await expect(theirs.getByText("Check the tap").first()).toBeVisible();
    await theirs.close();
    await page.close();
  });

  /** Alice writes a note and opens it. */
  async function newNote(title: string, text: string): Promise<{ page: Page; dialog: Locator }> {
    const page = await alice.context.newPage();
    await page.goto("/notes");
    await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill(title);
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill(text);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await settled(page);
    await page.getByRole("article", { name: title }).getByRole("button", { name: title }).click();
    const dialog = page.getByRole("dialog", { name: "Edit note", exact: true });
    await expect(noteBody(dialog)).toBeVisible();
    return { page, dialog };
  }
  const noteBody = (on: Page | Locator) =>
    on.getByRole("textbox", { name: "Note body", exact: true });
  const shareNote = async (page: Page, role: "Viewer" | "Editor") => {
    await page.getByRole("button", { name: "Share note", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    await shareWithBob(page, dialog, role);
    return copiedLink(page, dialog);
  };

  test("a shared checklist keeps what both people tick at the same time", async () => {
    const { page, dialog } = await newNote("Camping", "[ ] Tent\n[ ] Stove\n[ ] Torch");
    const theirs = await openShared(await shareNote(page, "Editor"));
    const box = (on: Page | Locator, name: string) =>
      on.getByRole("checkbox", { name, exact: true, includeHidden: true });
    await expect(box(theirs, "Tent")).toBeVisible();
    // Both start from the same version of the note, so one save meets the other.
    await Promise.all([box(dialog, "Tent").check(), box(theirs, "Torch").check()]);
    await expect(theirs.getByText("Saved for everyone with access")).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await settled(page);
    await settled(theirs);
    await Promise.all([page.reload(), theirs.reload()]);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    for (const on of [dialog, theirs]) {
      await expect(box(on, "Tent")).toBeChecked();
      await expect(box(on, "Torch")).toBeChecked();
      await expect(box(on, "Stove")).not.toBeChecked();
    }
    await theirs.close();
    await page.close();
  });

  test("a note shared to view cannot be changed by that person", async () => {
    const { page } = await newNote("Rules", "[ ] Shut the gate");
    const link = await shareNote(page, "Viewer");
    const theirs = await openShared(link);
    await expect(theirs.getByText("Shut the gate").first()).toBeVisible();
    const box = theirs.getByRole("checkbox", { name: "Shut the gate", exact: true });
    // A server that doesn't say who may write is asked by the first change, which it refuses.
    if (await noteBody(theirs).getAttribute("aria-readonly")) {
      await expect(noteBody(theirs)).toHaveAttribute("contenteditable", "false");
    } else {
      await box.click();
    }
    await expect(theirs.getByText(/^View only/)).toBeVisible();
    await expect(noteBody(theirs)).toHaveAttribute("contenteditable", "false");
    await settled(theirs);
    await page.reload();
    await expect(
      page
        .getByRole("dialog", { name: "Edit note" })
        .getByRole("checkbox", { name: "Shut the gate" }),
    ).not.toBeChecked();
    await theirs.close();
    await page.close();
  });

  test("a picture in a shared note is there for the other person, until it is taken back", async () => {
    const { page, dialog } = await newNote("Patio", "What we agreed");
    await dialog
      .getByLabel("Choose note image", { exact: true })
      .setInputFiles(fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url)));
    await page
      .getByRole("textbox", { name: "Describe this image for people who can't see it" })
      .fill("The new slabs");
    await page.getByRole("button", { name: "Insert image", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await settled(page);
    const link = await shareNote(page, "Viewer");
    await settled(page);
    const theirs = await openShared(link);
    const picture = theirs.getByRole("img", { name: "The new slabs", exact: true });
    const width = () =>
      picture.evaluate((image) => (image as HTMLImageElement).naturalWidth).catch(() => 0);
    await expect.poll(width, { timeout: 20_000 }).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Share note", exact: true }).click();
    const share = page.getByRole("dialog", { name: /^Share / });
    await expect(share).toContainText("The picture in this note is shared along with it");
    await personIn(share).getByRole("combobox").click();
    await page.getByRole("option", { name: /Remove/ }).click();
    await expect(personIn(share)).toHaveCount(0);
    await settled(page);
    await theirs.reload();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByRole("main").getByRole("alert")).toBeVisible();
    await expect(theirs.getByText("What we agreed")).toHaveCount(0);
    await expect(picture).toHaveCount(0);
    await theirs.close();
    await page.close();
  });

  test("two people writing in one note both see the other's words as they come", async () => {
    const { page, dialog } = await newNote("Harvest supper", "Food\n\nMusic");
    const theirs = await openShared(await shareNote(page, "Editor"));
    await expect(noteBody(theirs)).toContainText("Food");
    await expect(dialog).toContainText(`Shared with ${bob.person.name}`);
    await expect(theirs.getByText(`Shared with you by ${alice.person.name}`)).toBeVisible();
    const write = async (on: Page, line: string, words: string) => {
      await on
        .getByRole("textbox", { name: "Note body", exact: true })
        .getByText(line, { exact: true })
        .click();
      await on.keyboard.press("End");
      await on.keyboard.type(words, { delay: 60 });
    };
    // Neither page is loaded again.
    for (const on of [page, theirs])
      await on.evaluate(() => Object.assign(window, { stillHere: true }));
    await Promise.all([
      write(page, "Food", ": Alice brings the soup and bread"),
      write(theirs, "Music", ": Bob brings the fiddle and drum"),
    ]);
    for (const on of [page, theirs]) {
      const body = noteBody(on);
      await expect(body).toContainText("Food: Alice brings the soup and bread", {
        timeout: 12_000,
      });
      await expect(body).toContainText("Music: Bob brings the fiddle and drum", {
        timeout: 12_000,
      });
      await expect(body).toBeFocused();
      expect(await on.evaluate(() => "stillHere" in window)).toBe(true);
    }
    // Each goes on where they were.
    await theirs.keyboard.type("!");
    await expect(noteBody(page)).toContainText("fiddle and drum!", { timeout: 8_000 });
    await expect(dialog.locator(".notes-news")).toHaveText(/\S/);
    await theirs.close();
    await page.close();
  });

  test("a note with a public link tells its reader of a change by itself", async () => {
    const { page, dialog } = await newNote("Open day", "Gates at ten");
    await page.getByRole("button", { name: "Share note", exact: true }).click();
    const share = page.getByRole("dialog", { name: /^Share / });
    await share.getByRole("combobox", { name: "General access", exact: true }).click();
    await page.getByRole("option", { name: /^Anyone with the link/ }).click();
    const link = await copiedLink(page, share);
    await settled(page);
    const theirs = await bob.context.newPage();
    const line = theirs.waitForEvent("websocket");
    await theirs.goto(link);
    await expect(theirs.getByText("Gates at ten")).toBeVisible();
    // The pod's own notices: while they come, the page asks by itself only once a minute.
    const socket = await line;
    expect(new URL(socket.url()).host).toBe(new URL(POD_ORIGIN).host);
    const notice = socket.waitForEvent("framereceived");
    await noteBody(dialog).press("Control+End");
    await page.keyboard.type(", tea at three");
    await notice;
    await expect(theirs.getByText("Gates at ten, tea at three")).toBeVisible({ timeout: 4_000 });
    await expect(theirs.locator(".notes-news")).toHaveText(/\S/);
    await theirs.close();
    await page.close();
  });

  // No kept version of the note showed the picture, so taking Bob off the note left it open to him.
  test("a picture put in a shared note by mistake is closed to that person once it is out", async () => {
    const { page, dialog } = await newNote("Seed order", "Beans and peas");
    const link = await shareNote(page, "Viewer");
    const upload = page.waitForResponse(
      (response) =>
        response.url().includes("/notes/media/") && response.request().method() === "PUT",
    );
    await dialog
      .getByLabel("Choose note image", { exact: true })
      .setInputFiles(fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url)));
    await page
      .getByRole("textbox", { name: "Describe this image for people who can't see it" })
      .fill("The wrong one");
    await page.getByRole("button", { name: "Insert image", exact: true }).click();
    const file = (await upload).url().replace(/\.(acl|meta)$/, "");
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await settled(page);
    const theirs = await openShared(link);
    const picture = theirs.getByRole("img", { name: "The wrong one", exact: true });
    await expect
      .poll(() =>
        picture.evaluate((image) => (image as HTMLImageElement).naturalWidth).catch(() => 0),
      )
      .toBeGreaterThan(0);
    // A second window of Bob's, which goes on asking for the picture.
    const left = await bob.context.newPage();
    await left.route(file, (route) => route.abort());
    await left.goto(link);
    await left.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(left.locator('[data-docs-image-state="error"]')).toBeAttached();
    await left.route(/\/notes\/[^/]+\.ttl$/, (route) => route.abort());

    await dialog.getByRole("img", { name: "The wrong one", exact: true }).click();
    await page.keyboard.press("Backspace");
    await expect(dialog.getByRole("img", { name: "The wrong one", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await settled(page);
    await expect(picture).toHaveCount(0);
    await page.getByRole("button", { name: "Share note", exact: true }).click();
    const share = page.getByRole("dialog", { name: /^Share / });
    await personIn(share).getByRole("combobox").click();
    await page.getByRole("option", { name: /Remove/ }).click();
    await expect(personIn(share)).toHaveCount(0);
    await settled(page);
    const refused = left.waitForResponse(
      (response) => response.url() === file && response.request().method() === "GET",
    );
    await left.unroute(file);
    await left.evaluate(() => window.dispatchEvent(new Event("online")));
    expect([401, 403]).toContain((await refused).status());
    await left.close();
    await theirs.close();
    await page.close();
  });

  test("a picture added after sharing opens for that person, until access is taken back", async () => {
    const { page, dialog } = await newNote("Greenhouse", "Panes to order");
    const link = await shareNote(page, "Viewer");
    const theirs = await openShared(link);
    await expect(theirs.getByText("Panes to order")).toBeVisible();
    const upload = page.waitForResponse(
      (response) =>
        response.url().includes("/notes/media/") && response.request().method() === "PUT",
    );
    await dialog
      .getByLabel("Choose note image", { exact: true })
      .setInputFiles(fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url)));
    await page
      .getByRole("textbox", { name: "Describe this image for people who can't see it" })
      .fill("The broken pane");
    await page.getByRole("button", { name: "Insert image", exact: true }).click();
    const file = (await upload).url().replace(/\.(acl|meta)$/, "");
    // Nobody presses Share pictures, and Bob does not load the note again.
    const picture = theirs.getByRole("img", { name: "The broken pane", exact: true });
    await expect
      .poll(
        () => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth).catch(() => 0),
        { timeout: 25_000 },
      )
      .toBeGreaterThan(0);
    // It is for Bob, not for anyone who knows the address.
    const stranger = (url: string) =>
      fetch(url, { cache: "no-store" }).then((response) => response.status);
    expect([401, 403]).toContain(await theirs.evaluate(stranger, file));

    // A second window of Bob's, which will not hear of what happens next.
    const left = await bob.context.newPage();
    await left.route(file, (route) => route.abort());
    await left.goto(link);
    await left.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(left.locator('[data-docs-image-state="error"]')).toBeAttached();
    await left.route(/\/notes\/[^/]+\.ttl$/, (route) => route.abort());

    await page.getByRole("button", { name: "Share note", exact: true }).click();
    const share = page.getByRole("dialog", { name: /^Share / });
    await expect(share).toContainText("is shared with the same people, and with nobody else");
    await expect(personIn(share)).toBeVisible();
    await expect(share.getByRole("button", { name: "Share pictures", exact: true })).toHaveCount(0);
    await personIn(share).getByRole("combobox").click();
    await page.getByRole("option", { name: /Remove/ }).click();
    await expect(personIn(share)).toHaveCount(0);
    await settled(page);
    // The open note closes by itself, and neither it nor the picture opens again.
    await expect(theirs.getByRole("main").getByRole("alert")).toBeVisible({ timeout: 12_000 });
    await expect(picture).toHaveCount(0);
    // Asked for once more with Bob's account, the server refuses the picture itself.
    const refused = left.waitForResponse(
      (response) => response.url() === file && response.request().method() === "GET",
    );
    await left.unroute(file);
    await left.evaluate(() => window.dispatchEvent(new Event("online")));
    expect([401, 403]).toContain((await refused).status());
    await left.close();
    await theirs.close();
    await page.close();
  });

  /** Type in column A. Cells are drawn on a canvas, so a row is a distance from the top. */
  const type = async (on: Page, row: number, text: string) => {
    await on
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 32 + (row - 1) * 24 } });
    await on.keyboard.type(text);
    await on.keyboard.press("Enter");
  };
  const grid = (on: Page) => on.getByRole("region", { name: "Spreadsheet grid", exact: true });
  const editable = (on: Page) => expect(grid(on)).toHaveAttribute("data-editable", "true");
  const again = async (on: Page) => {
    await on.reload();
    const consent = on.getByRole("button", { name: "Open with your account", exact: true });
    await consent.or(grid(on)).first().waitFor();
    if (await consent.isVisible()) await consent.click();
  };

  test("a shared spreadsheet takes edits from both people", async () => {
    // Several reloads of a page that loads a whole spreadsheet engine.
    test.slow();
    const page = await alice.context.newPage();
    await page.goto("/sheets/new");
    await editable(page);
    await type(page, 1, "Compost");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    await shareWithBob(page, dialog, "Editor");
    const theirs = await openShared(await copiedLink(page, dialog));
    await test.step("an editor changes a cell, and the owner reads it back", async () => {
      await editable(theirs);
      expect(await sheetCsv(theirs)).toBe("Compost");
      await type(theirs, 2, "Netting");
      await settled(theirs);
      await again(page);
      await editable(page);
      expect(await sheetCsv(page)).toBe("Compost\r\nNetting");
    });
    await test.step("both edit at once, and both changes survive", async () => {
      await Promise.all([type(page, 3, "Twine"), type(theirs, 4, "Canes")]);
      await Promise.all([settled(page), settled(theirs)]);
      await Promise.all([again(page), again(theirs)]);
      await Promise.all([editable(page), editable(theirs)]);
      const both = "Compost\r\nNetting\r\nTwine\r\nCanes";
      expect(await sheetCsv(page)).toBe(both);
      expect(await sheetCsv(theirs)).toBe(both);
    });
    await test.step("the other person finds it again from their own list", async () => {
      await theirs.goto("/sheets");
      const opened = theirs.getByRole("region", { name: "Opened from other people" });
      await opened.getByRole("link", { name: /^Untitled spreadsheet/ }).click();
      await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
      await editable(theirs);
    });
    await theirs.close();
    await page.close();
  });

  test("a spreadsheet shared to view cannot be changed by that person", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await page.goto("/sheets/new");
    await editable(page);
    await type(page, 1, "Compost");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    await shareWithBob(page, dialog, "Editor");
    const theirs = await openShared(await copiedLink(page, dialog));
    await editable(theirs);
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const row = dialog.getByRole("listitem").filter({ hasText: bob.person.name });
    await row.getByRole("combobox").click();
    await page.getByRole("option", { name: "Viewer", exact: true }).click();
    await expect(row.getByRole("combobox")).toContainText("Viewer");
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await settled(page);
    await again(theirs);
    await expect(theirs.getByText(/^View only\./)).toBeVisible();
    await expect(grid(theirs)).toHaveAttribute("data-editable", "false");
    const before = await sheetCsv(theirs);
    await theirs
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 32 } });
    await theirs.keyboard.press("M");
    // The grid says why nothing was written.
    const refused = theirs.getByRole("dialog").filter({ hasText: "This spreadsheet is view only" });
    await expect(refused).toBeVisible();
    await theirs.keyboard.press("Enter");
    await expect(refused).toHaveCount(0);
    expect(await sheetCsv(theirs)).toBe(before);
    await again(page);
    expect(await sheetCsv(page)).toBe(before);
    await theirs.close();
    await page.close();
  });
});
