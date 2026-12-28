// AUTHORED-BY Claude Opus 5.6
// The whole life of an account on a real server, and two people working together.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type Locator, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { HOST } from "./hosted";
import { markKnownGap } from "./known-gaps";
import { POD_ORIGIN, podUrl } from "./origins";
import {
  answersTo,
  createPerson,
  expect,
  hold,
  logIn,
  newContext,
  type Person,
  PHONE,
  pageErrors,
  podTrouble,
  type SignedIn,
  sendMessage,
  settled,
  shareBoard,
  shareProject,
  sheetCsv,
  sidebar,
  signedIn,
  signIn,
  withInbox,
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
    email: `${username}@example.com`,
    password: `live-${randomUUID()}`,
    storage: podUrl(username),
    webId: `${podUrl(username)}profile/card#me`,
  };
  await test.step("sign up", async () => {
    await page.goto(`/signup?provider=${encodeURIComponent(`${POD_ORIGIN}/`)}`);
    const name = page.getByRole("textbox", { name: "Your name", exact: true });
    await name.fill(person.name);
    // A username is made from the name; this one has to be unique on the server.
    const suggested = page.getByRole("textbox", { name: "Username", exact: true });
    await expect(suggested).toHaveValue(/^fern-hollis(-\d)?$/);
    await suggested.fill(username);
    await page.getByRole("textbox", { name: "Email", exact: true }).fill(person.email);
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
    await expect(page.getByRole("figure")).toContainText(person.name);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    // The name given at sign-up is there already: a new account was once called "card".
    const name = page.getByRole("textbox", { name: "Your name", exact: true });
    await expect(name).toHaveValue(person.name);
    await name.fill("Fern H");
    await name.press("Tab");
    await expect(page.getByRole("status").filter({ hasText: "Name saved" })).toBeVisible();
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
    // It asks to sign in, which must be done moving before the next step opens a page.
    await page.waitForURL(/\/signin/);
    await expect(page.getByText("Ring the nursery")).toHaveCount(0);
  });
  await test.step("sign back in", async () => {
    await signIn(page, person);
    expect(new URL(page.url()).pathname).not.toMatch(/onboarding/);
    await page.goto("/notes");
    await expect(note).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.goto("/settings/account");
    await expect(page.getByText(person.name).filter({ visible: true }).first()).toBeVisible();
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
  async function shareWithBob(
    _page: Page,
    dialog: Locator,
    role: "Viewer" | "Commenter" | "Editor",
  ) {
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(bob.person.webId);
    await picker.press("Enter");
    await dialog.getByRole("radio", { name: role, exact: true }).check();
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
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
    // Bob agreed to use his account there, so the pod knows him and refuses at once.
    await theirs.reload();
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
    // Everything two people do in a room, and twelve seconds in which nothing may be asked.
    test.slow();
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
    await sendMessage(page, message);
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
    await sendMessage(theirs, reply);
    await expect(theirLog).toContainText("watering tonight");
    const first = theirs.getByRole("article").filter({ hasText: "shed key" });
    if (PHONE) await hold(first.getByText("the shed key is under the pot"));
    else await first.getByRole("button", { name: "Add reaction" }).click();
    await theirs.getByRole("menuitem", { name: "React with 👍" }).click();
    await expect(theirs.getByRole("button", { name: /1 reaction, including you/ })).toBeVisible();
    // Alice's open page finds the reply by itself.
    await expect(log).toContainText("watering tonight", { timeout: 25_000 });
    await message.fill("Alice: lovely");
    await sendMessage(page, message);
    await expect(theirLog).toContainText("lovely", { timeout: 25_000 });
    await theirs.locator('.chat-composer input[type="file"]').setInputFiles({
      name: "rota.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Bob: Tuesdays"),
    });
    await expect(theirs.locator(".chat-draft-files")).toContainText("rota.txt");
    await reply.focus();
    await sendMessage(theirs, reply);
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
    // On a phone the room's name opens its details.
    await page.getByRole("button", { name: PHONE ? "Allotment" : "Toggle details pane" }).click();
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
    await sidebar(page);
    await page.getByRole("button", { name: "New project", exact: true }).click();
    await page.getByLabel("New project name", { exact: true }).fill("Plot 12");
    await page.getByLabel("New project name", { exact: true }).press("Enter");
    await page
      .getByRole("link", { name: /Plot 12/ })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Plot 12" })).toBeVisible();
    const add = async (on: Page, title: string) => {
      if (PHONE)
        await on
          .getByRole("button", { name: "Add task", exact: true })
          .filter({ visible: true })
          .last()
          .click();
      else await on.keyboard.press("q");
      const input = on.getByPlaceholder(/^Add a task…/);
      await input.fill(title);
      await input.press("Enter");
      await expect(input).toHaveValue("");
      await input.press("Escape");
      await expect(on.getByRole("main").getByText(title).first()).toBeVisible();
    };
    await add(page, "Mend the fence");
    await shareProject(page);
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

  test("two people draw and talk on one board, and each sees the other without a reload", async () => {
    const page = await alice.context.newPage();
    await page.goto("/whiteboard");
    await page.getByRole("button", { name: "New board", exact: true }).first().click();
    await page.getByLabel("Board name", { exact: true }).fill("Plot plan");
    await page.getByRole("button", { name: "Create board", exact: true }).click();
    const canvas = (on: Page) => on.getByRole("application", { name: "Whiteboard canvas" });
    const add = async (on: Page, tool: string) => {
      await on.bringToFront();
      await canvas(on).focus();
      await on.keyboard.press(tool);
      await on.keyboard.press("Enter");
    };
    const shape = (on: Page, name: RegExp) => on.getByRole("button", { name });
    await add(page, "r");
    await expect(page.locator(".wb-save")).toHaveText("Saved");
    // It was once listed twice, when it was made before the list had loaded.
    await expect(page).toHaveURL(/board=https/);
    // A phone lists the boards in the sidebar.
    await sidebar(page);
    await expect(page.getByRole("link", { name: "Plot plan", exact: true })).toHaveCount(1);
    if (PHONE) await page.keyboard.press("Escape");
    await shareBoard(page);
    const dialog = page.getByRole("dialog");
    await shareWithBob(page, dialog, "Editor");
    const link = await copiedLink(page, dialog);
    const theirs = await openShared(link);
    await expect(shape(theirs, /rectangle at/)).toHaveCount(1);
    // Bob draws and leaves a comment on Alice's board, in her pod.
    await add(theirs, "o");
    await add(theirs, "c");
    await theirs.getByRole("textbox", { name: "Write a comment" }).fill("Is this the pond?");
    await theirs.keyboard.press("Control+Enter");
    await expect(theirs.locator(".wb-save")).toHaveText("Saved");
    await page.bringToFront();
    await expect(shape(page, /ellipse at/)).toHaveCount(1);
    // His part of the board can be outside a phone's screen.
    if (PHONE) await page.getByRole("button", { name: "Fit drawing", exact: true }).click();
    await shape(page, /^Comment by .*Is this the pond\?/).click();
    const card = page.getByRole("region", { name: "Comment", exact: true });
    await expect(card.getByText(bob.person.name, { exact: true })).toBeVisible();
    await card.getByRole("textbox", { name: "Reply" }).fill("Yes, two metres across");
    await page.keyboard.press("Control+Enter");
    await add(page, "d");
    await expect(page.locator(".wb-save")).toHaveText("Saved");
    await theirs.bringToFront();
    await expect(theirs.getByText("Yes, two metres across")).toBeVisible();
    await expect(shape(theirs, /diamond at/)).toHaveCount(1);
    // Alice's pod stops answering while Bob draws, and he leaves the board: he keeps his drawing.
    await podTrouble(theirs, ({ url }) => (url.endsWith(".excalidraw") ? 0 : undefined));
    await add(theirs, "n");
    await theirs.keyboard.type("Compost here");
    await theirs.keyboard.press("Escape");
    await expect(shape(theirs, /sticky note “Compost here”/)).toHaveCount(1);
    await theirs.getByRole("button", { name: "All boards", exact: true }).click();
    await expect(theirs.getByRole("heading", { level: 1, name: "Whiteboards" })).toBeVisible();
    await expect(theirs.getByText(/last changes to “Plot plan” aren't saved yet/)).toBeVisible();
    await podTrouble(theirs);
    await theirs.goto(link);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(shape(theirs, /sticky note “Compost here”/)).toHaveCount(1);
    await expect(theirs.locator(".wb-save")).toHaveText("Saved");
    // Neither lost anything to the other.
    await page.bringToFront();
    await page.reload();
    for (const name of [
      /rectangle at/,
      /ellipse at/,
      /diamond at/,
      /sticky note “Compost here”/,
      /^Comment by .*, 1 reply$/,
    ])
      await expect(shape(page, name)).toHaveCount(1);
    await theirs.close();
    await page.close();
  });

  test("someone who may only comment talks on a board, which its owner takes in", async () => {
    const page = await alice.context.newPage();
    await page.goto("/whiteboard");
    await page.getByRole("button", { name: "New board", exact: true }).first().click();
    await page.getByLabel("Board name", { exact: true }).fill("Shed plan");
    await page.getByRole("button", { name: "Create board", exact: true }).click();
    const canvas = (on: Page) => on.getByRole("application", { name: "Whiteboard canvas" });
    await canvas(page).focus();
    await page.keyboard.press("r");
    await page.keyboard.press("Enter");
    await expect(page.locator(".wb-save")).toHaveText("Saved");
    await expect(page).toHaveURL(/board=https/);
    await shareBoard(page);
    const dialog = page.getByRole("dialog");
    await shareWithBob(page, dialog, "Commenter");
    const link = await copiedLink(page, dialog);
    // Alice has left the board, so what Bob says waits in her pod.
    await page.getByRole("button", { name: "All boards", exact: true }).click();
    const theirs = await openShared(link);
    await expect(theirs.locator(".wb-save")).toHaveText("Can comment");
    await expect(theirs.getByRole("button", { name: /rectangle at/ })).toHaveCount(1);
    // The board itself is not his to change.
    await expect(theirs.getByRole("button", { name: /^Rectangle/ })).toHaveCount(0);
    await theirs.getByRole("button", { name: "Comment (C)", exact: true }).click();
    await canvas(theirs).click({ position: { x: 300, y: 300 } });
    await theirs.getByRole("textbox", { name: "Write a comment" }).fill("Is there a window?");
    // The first request to a pod is refused until it carries his sign-in.
    const sent = theirs.waitForResponse(
      (answer) => answer.request().method() === "POST" && answer.status() === 201,
    );
    await theirs.keyboard.press("Control+Enter");
    await sent;
    const said = /^Comment by .*Is there a window\?/;
    await expect(theirs.getByRole("button", { name: said })).toHaveCount(1);
    await theirs.reload();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByRole("button", { name: said })).toHaveCount(1);
    // Alice opens the board, finds it, answers, and the file it came in is cleared away.
    await page.bringToFront();
    const cleared = page.waitForResponse(
      (answer) => answer.request().method() === "DELETE" && answer.url().includes(".comments/"),
    );
    await page.goto(link);
    await page.getByRole("button", { name: said }).click();
    const card = (on: Page) => on.getByRole("region", { name: "Comment", exact: true });
    await expect(card(page).getByText(bob.person.name, { exact: true })).toBeVisible();
    await card(page).getByRole("textbox", { name: "Reply" }).fill("Yes, facing south");
    await page.keyboard.press("Control+Enter");
    expect((await cleared).ok()).toBe(true);
    await theirs.bringToFront();
    await theirs.getByRole("button", { name: said }).click();
    await expect(card(theirs).getByText("Yes, facing south")).toBeVisible();
    // Commenters add to what is said and don't change it.
    await expect(card(theirs).getByRole("button", { name: "Resolve", exact: true })).toHaveCount(0);
    await card(theirs).getByRole("textbox", { name: "Reply" }).fill("Good, thank you");
    await theirs.keyboard.press("Control+Enter");
    await page.bringToFront();
    await expect(card(page).getByText("Good, thank you")).toBeVisible();
    const kept = page.waitForResponse(
      (answer) => /\.versions\/.+\.ttl$/.test(answer.url()) && answer.status() === 201,
    );
    await canvas(page).focus();
    await page.keyboard.press("o");
    await page.keyboard.press("Enter");
    await expect(page.locator(".wb-save")).toHaveText("Saved");
    await kept;
    // What Alice draws next replaces a version that is kept beside the board, and a board deleted for ever takes both folders along.
    await page.getByRole("button", { name: "Board menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Version history…" }).click();
    const history = page.getByRole("dialog", { name: "Version history" });
    await expect(history.getByRole("listitem").nth(1)).toBeVisible();
    await history.getByRole("button", { name: "Close version history" }).click();
    await theirs.close();
    const folderGone = (name: string) =>
      page.waitForResponse(
        (answer) => answer.request().method() === "DELETE" && answer.url().endsWith(name),
        { timeout: 45_000 },
      );
    await page.getByRole("button", { name: "All boards", exact: true }).click();
    await page.getByRole("button", { name: "Actions for Shed plan" }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByText("“Shed plan” moved to Trash")).toBeVisible();
    // It goes to Trash once it can no longer be undone here.
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Object.keys(localStorage).some((key) => key.startsWith("whiteboard.deleting")),
          ),
        { timeout: 45_000 },
      )
      .toBe(false);
    await page.goto("/drive/trash");
    await page.getByRole("button", { name: "Delete for ever: Shed plan" }).click();
    const gone = Promise.all([folderGone(".versions/"), folderGone(".comments/")]);
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete for ever" }).click();
    for (const answer of await gone) expect(answer.ok()).toBe(true);
    await expect(page.getByRole("button", { name: "Delete for ever: Shed plan" })).toHaveCount(0);
    await page.close();
  });

  test("a shared board is found again without its link, and closes when sharing ends", async () => {
    const page = await alice.context.newPage();
    await page.goto("/whiteboard");
    await page.getByRole("button", { name: "New board", exact: true }).first().click();
    await page.getByLabel("Board name", { exact: true }).fill("Open day");
    await page.getByRole("button", { name: "Create board", exact: true }).click();
    const canvas = (on: Page) => on.getByRole("application", { name: "Whiteboard canvas" });
    const draw = async (on: Page, key: string) => {
      await canvas(on).focus();
      await on.keyboard.press(key);
      await on.keyboard.press("Enter");
    };
    await draw(page, "r");
    await expect(page.locator(".wb-save")).toHaveText("Saved");
    await expect(page).toHaveURL(/board=http/);
    await shareBoard(page);
    const dialog = page.getByRole("dialog");
    await shareWithBob(page, dialog, "Editor");
    const link = await copiedLink(page, dialog);
    let theirs = await openShared(link);
    const shape = (on: Page) => on.getByRole("button", { name: /rectangle at/ });
    await expect(shape(theirs)).toHaveCount(1);
    await theirs.close();

    theirs = await bob.context.newPage();
    await theirs.goto("/whiteboard");
    const others = theirs.getByRole("region", { name: "Shared with you" });
    await others.getByRole("link", { name: "Open day", exact: true }).click();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByRole("button", { name: /^Rectangle/ })).toBeVisible();

    // Alice stops sharing: Bob's open copy goes, and the link opens nothing.
    await page.bringToFront();
    await shareBoard(page);
    const row = dialog
      .getByRole("region", { name: "People with access" })
      .getByRole("listitem")
      .filter({ hasText: bob.person.name });
    await row.getByRole("combobox").click();
    await page.getByRole("option", { name: /Remove/ }).click();
    await expect(row).toHaveCount(0);
    await theirs.bringToFront();
    await expect(theirs.getByText(/^This board isn’t shared with you any more/)).toBeVisible();
    await expect(shape(theirs)).toHaveCount(0);
    await theirs.goto(link);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByText(/^Your account doesn’t have access/)).toBeVisible();
    await theirs.close();
    await page.close();
  });

  // Gives someone an inbox with an .acl file.
  if (!HOST && process.env.SUITE_CSS_ACCESS !== "acp")
    test("news of a shared Tasks project reaches an open page by itself, and opens it in Tasks", async ({
      browser,
    }) => {
      test.setTimeout(240_000);
      const cara = await createPerson(browser, "Cara", withInbox);
      const context = await newContext(browser);
      const tray = await context.newPage();
      await signIn(tray, cara);
      await tray.goto("/notifications");
      await expect(tray.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
      await expect(tray.getByText("You're all caught up", { exact: true })).toBeVisible();

      const page = await alice.context.newPage();
      await page.goto("/tasks/inbox");
      await sidebar(page);
      await page.getByRole("button", { name: "New project", exact: true }).click();
      await page.getByLabel("New project name", { exact: true }).fill("Compost");
      await page.getByLabel("New project name", { exact: true }).press("Enter");
      await page
        .getByRole("link", { name: /Compost/ })
        .first()
        .click();
      await expect(page.getByRole("heading", { level: 1, name: "Compost" })).toBeVisible();
      await settled(page);
      await shareProject(page);
      const dialog = page.getByRole("dialog", { name: "Share Compost", exact: true });
      const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
      await picker.fill(cara.webId);
      await picker.press("Enter");
      await dialog.getByRole("button", { name: "Share", exact: true }).click();
      const news = tray.getByRole("link", { name: /^Open .*Compost/ });
      // Within her page's check once a minute. It is not sooner on this server, which keeps its
      // notification address outside the storage: on the web the session sends no account there, so
      // the live connection is refused and the page quietly keeps checking (sst-51df).
      await expect(news).toBeVisible({ timeout: 90_000 });
      await news.click();
      await expect(tray).toHaveURL(/\/tasks\/p\//);
      await tray.getByRole("button", { name: "Open with your account", exact: true }).click();
      await expect(tray.getByRole("heading", { level: 1, name: "Compost" })).toBeVisible();
      await context.close();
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
    await podTrouble(left, ({ url }) => (url === file ? 0 : undefined));
    await left.goto(link);
    await left.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(left.locator('[data-docs-image-state="error"]')).toBeAttached();
    const note = /\/notes\/[^/]+\.ttl$/;
    await podTrouble(left, ({ url }) => (url === file || note.test(url) ? 0 : undefined));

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
    expect(await answersTo(left, "GET", file)).toEqual([]);
    await podTrouble(left, ({ url }) => (note.test(url) ? 0 : undefined));
    await left.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(async () => (await answersTo(left, "GET", file)).length).toBeGreaterThan(0);
    await settled(left);
    for (const status of await answersTo(left, "GET", file)) expect([401, 403]).toContain(status);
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
    await podTrouble(left, ({ url }) => (url === file ? 0 : undefined));
    await left.goto(link);
    await left.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(left.locator('[data-docs-image-state="error"]')).toBeAttached();
    const note = /\/notes\/[^/]+\.ttl$/;
    await podTrouble(left, ({ url }) => (url === file || note.test(url) ? 0 : undefined));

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
    expect(await answersTo(left, "GET", file)).toEqual([]);
    await podTrouble(left, ({ url }) => (note.test(url) ? 0 : undefined));
    await left.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(async () => (await answersTo(left, "GET", file)).length).toBeGreaterThan(0);
    await settled(left);
    for (const status of await answersTo(left, "GET", file)) expect([401, 403]).toContain(status);
    await left.close();
    await theirs.close();
    await page.close();
  });

  test("a drawing in a shared note is changed for that person too, and the old one is closed", async () => {
    const { page, dialog } = await newNote("Shelves", "Where they go");
    const link = await shareNote(page, "Viewer");
    const theirs = await openShared(link);
    const upload = () =>
      page.waitForResponse(
        (response) =>
          response.url().endsWith(".png") && response.request().method() === "PUT" && response.ok(),
      );
    const paper = page.getByRole("img", { name: /^Paper, / });
    const stroke = async (height: number) => {
      const box = await paper.boundingBox();
      if (!box) throw new Error("No paper");
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * height);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * height, { steps: 8 });
      await page.mouse.up();
    };
    await dialog.getByRole("button", { name: "Draw", exact: true }).click();
    await stroke(0.2);
    await page.getByRole("textbox", { name: /^Describe it/ }).fill("The plan");
    const first = upload();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const old = (await first).url();
    const picture = theirs.getByRole("img", { name: "The plan", exact: true });
    const height = () =>
      picture.evaluate((image) => (image as HTMLImageElement).naturalHeight).catch(() => 0);
    await expect.poll(height, { timeout: 25_000 }).toBeGreaterThan(0);
    const before = await height();
    // A second window of Bob's, which will not hear of the change.
    const left = await bob.context.newPage();
    await left.route(old, (route) => route.abort());
    await left.goto(link);
    await left.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(left.locator('[data-docs-image-state="error"]')).toBeAttached();
    await left.route(/\/notes\/[^/]+\.ttl$/, (route) => route.abort());

    await dialog.getByRole("img", { name: "The plan", exact: true }).click();
    await expect(paper).toHaveAccessibleName("Paper, 1 stroke");
    await stroke(0.9);
    const second = upload();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    expect((await second).url()).not.toBe(old);
    // Taller now, and Bob does not load the note again.
    await expect.poll(height, { timeout: 25_000 }).toBeGreaterThan(before);
    await expect(picture).toHaveCount(1);
    await settled(page);
    // The server no longer gives Bob the one it replaced.
    const refused = left.waitForResponse(
      (response) => response.url() === old && response.request().method() === "GET",
    );
    await left.unroute(old);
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
