// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Asking for something you were sent a link to but can't open: the owner is told who wants which
// file, answers, and it opens (or stays shut) for the person who asked.
import { type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { markKnownGap } from "./known-gaps";
import {
  bell,
  describePage,
  expect,
  pageErrors,
  quickAdd,
  type SignedIn,
  settled,
  sidebar,
  signedIn,
} from "./people";

test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const { SUITE_CSS_ACCESS, SUITE_CSS_PODS } = process.env;
/** Pods under one ACP root can't read its rules, so an owner's answers can't be kept private. */
const NO_ANSWERS = SUITE_CSS_ACCESS === "acp" && SUITE_CSS_PODS !== "subdomain";

/** What needs an answer isn't listed where there can be none: every listed journey has to run. */
const answered: typeof test = NO_ANSWERS ? (Object.assign(() => {}, test) as typeof test) : test;

test.describe("asking for access", () => {
  // Two people throughout, and the first test turns requests on for the owner.
  test.describe.configure({ mode: "serial" });
  let alice: SignedIn;
  let bob: SignedIn;
  test.beforeAll(async ({ browser }) => {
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

  /** A document of Alice's that nobody else can open, and its address in the browser. */
  async function privateDocument(title: string, text: string): Promise<string> {
    const page = await alice.context.newPage();
    await page.goto("/docs/new");
    await page.getByRole("textbox", { name: "Document title", exact: true }).fill(title);
    await page.getByRole("textbox", { name: "Document body" }).fill(text);
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await settled(page);
    const link = page.url();
    await page.close();
    return link;
  }
  /** Agrees to open someone else's item; Photos asks first when it is kept on another host. */
  async function withAccount(page: Page) {
    const account = page.getByRole("button", { name: "Open with your account", exact: true });
    const elsewhere = page.getByRole("button", { name: "Open photo", exact: true });
    // The first page Bob opens signs him in and looks the item up before it asks anything.
    await account.or(elsewhere).first().waitFor({ timeout: 45_000 });
    if (await elsewhere.isVisible()) await elsewhere.click();
    await account.click();
  }
  /** Bob opens a link with his account, and is offered a way to ask. */
  async function refused(link: string): Promise<Page> {
    const page = await bob.context.newPage();
    await page.goto(link);
    await withAccount(page);
    await expect(page.getByRole("form", { name: "Request access" })).toBeVisible();
    return page;
  }
  const ask = async (page: Page, { role, message }: { role?: string; message?: string } = {}) => {
    const form = page.getByRole("form", { name: "Request access" });
    if (role) {
      await form.getByRole("combobox", { name: "Access wanted" }).click();
      await page.getByRole("option", { name: role, exact: true }).click();
    }
    if (message) await form.getByRole("textbox", { name: "Message (optional)" }).fill(message);
    await form.getByRole("button", { name: "Request access", exact: true }).click();
  };
  const sent = async (page: Page) => {
    await expect(page.getByText("Request sent to the owner")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText("Their answer will appear in your notifications.")).toBeVisible({
      timeout: 45_000,
    });
  };
  /** Follows a notice from the bell. */
  async function openNotice(page: Page, title: string | RegExp) {
    await page.goto("/home");
    await bell(page).click();
    // The page looks for new notices once it is open.
    try {
      await page.getByRole("link", { name: title }).first().click({ timeout: 45_000 });
    } catch (error) {
      // These two people use their own pages, outside the fixture which records failed reads.
      await describePage(page);
      throw error;
    }
  }
  /** Alice opens the request from its notice. */
  async function review(title: string): Promise<Page> {
    const page = await alice.context.newPage();
    await openNotice(page, new RegExp(title));
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    return page;
  }

  /**
   * Bob asks to view, Alice approves from the notice, and Bob follows his own. A file remembers
   * that he agreed to open it with his account (`lib/other-pods/agreements.ts`), so it opens at
   * once; the other kinds ask again.
   */
  async function throughApproval(theirs: Page, title: string, { remembered = false } = {}) {
    await ask(theirs);
    await sent(theirs);
    const owner = await review(`${bob.person.name} would like to view ${title}`);
    await owner.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await expect(owner.getByText(`${bob.person.name} can now view ${title}.`)).toBeVisible({
      timeout: 45_000,
    });
    await owner.close();
    await openNotice(theirs, `You can now open ${title}`);
    if (!remembered) await withAccount(theirs);
  }

  test("an owner who has nowhere to be asked is told, and turns requests on", async () => {
    const link = await privateDocument("Seed order", "Alice: leeks");
    const theirs = await refused(link);
    await ask(theirs);
    await expect(theirs.getByText("The owner can't receive requests here.")).toBeVisible({
      timeout: 45_000,
    });
    await theirs.getByRole("button", { name: "Copy my Account ID", exact: true }).click();
    expect(await theirs.evaluate(() => navigator.clipboard.readText())).toBe(bob.person.webId);

    const page = await alice.context.newPage();
    await page.goto("/permissions/requests");
    await page.getByRole("button", { name: "Turn on requests", exact: true }).click();
    await expect(page.getByText("People can now ask you for access")).toBeVisible({
      timeout: 45_000,
    });
    // Anyone may add to the new folder, and only its owner may look inside.
    const seen = await theirs.evaluate(
      async (inbox) => (await fetch(inbox, { credentials: "omit" })).status,
      `${alice.person.storage}inbox/`,
    );
    expect([401, 403]).toContain(seen);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
    await settled(page);
    await expect(page.getByRole("button", { name: "Turn on requests" })).toHaveCount(0);
    await page.close();

    // Bob turns notices on himself, so that the answers to what he asks next can reach him.
    await theirs.goto("/home");
    await bell(theirs).click();
    await theirs.getByRole("button", { name: "Turn on notices", exact: true }).click();
    await expect(theirs.getByText("People can now tell you when they share something")).toBeVisible(
      { timeout: 45_000 },
    );
    await theirs.close();
  });

  if (NO_ANSWERS)
    test("where answers can't be kept private, the owner is pointed to Share", async () => {
      test.slow();
      const theirs = await refused(await privateDocument("Allotment rota", "Alice: Mondays"));
      await ask(theirs);
      await sent(theirs);
      const title = `${bob.person.name} would like to view Allotment rota`;
      const page = await review(title);
      const request = page.getByRole("dialog", { name: title });
      await expect(request).toContainText(
        "Requests can't be approved on this storage. Open the item and choose Share to give this person access.",
      );
      await expect(request.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
      const opened = page.waitForEvent("popup");
      await request.getByRole("link", { name: /^Allotment rota/ }).click();
      const document = await opened;
      await document.getByRole("button", { name: "Share", exact: true }).click();
      const dialog = document.getByRole("dialog");
      const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
      await picker.fill(bob.person.webId);
      await picker.press("Enter");
      await dialog.getByRole("button", { name: "Share", exact: true }).click();
      await expect(
        dialog
          .getByRole("region", { name: "People with access", exact: true })
          .getByRole("listitem")
          .filter({ hasText: bob.person.name }),
      ).toBeVisible({ timeout: 45_000 });
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
      await theirs.reload();
      await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
      await expect(theirs.getByText("Alice: Mondays")).toBeVisible();
      // Denying clears the request here too, instead of leaving it waiting for good.
      await request.getByRole("button", { name: "Deny", exact: true }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Deny", exact: true })
        .click();
      await expect(page.getByText(`You denied ${bob.person.name}'s request.`)).toBeVisible({
        timeout: 45_000,
      });
      await page.goto("/permissions/requests");
      await expect(page.getByText("No requests waiting", { exact: false })).toBeVisible();
      await page.close();
      await document.close();
      await theirs.close();
    });

  answered("a document: asked for, approved from the notice, and opened to edit", async () => {
    test.slow();
    const link = await privateDocument("Allotment rota", "Alice: Mondays");
    const theirs = await refused(link);
    await ask(theirs, { role: "Editor", message: "I can do Tuesdays" });
    await sent(theirs);
    await test.step("asking twice says so", async () => {
      await theirs.reload();
      await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
      await expect(theirs.getByText(/You asked the owner for access on/)).toBeVisible();
      await expect(theirs.getByRole("button", { name: "Ask again", exact: true })).toBeVisible();
    });
    const title = `${bob.person.name} would like to edit Allotment rota`;
    const page = await review(title);
    await test.step("the owner sees who, what and how much", async () => {
      const dialog = page.getByRole("dialog", { name: title });
      await expect(dialog).toContainText(bob.person.webId);
      await expect(dialog).toContainText("I can do Tuesdays");
      await expect(dialog).toContainText(/Document at docs\//);
      await expect(dialog.getByRole("radio", { name: "Editor", exact: true })).toBeChecked();
      await dialog.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(
        page.getByText(`${bob.person.name} can now edit Allotment rota.`, { exact: true }),
      ).toBeVisible({ timeout: 45_000 });
    });
    await test.step("it is no longer waiting, and is in History", async () => {
      await page.getByRole("tab", { name: "Decided" }).click();
      await expect(
        page.getByRole("listitem", { name: `Request from ${bob.person.name}` }),
      ).toContainText("Approved");
      await page.goto("/permissions/history");
      await expect(page.getByRole("main")).toContainText("Allotment rota · Can change");
    });
    await test.step("the person who asked is told, and the document opens to edit", async () => {
      await openNotice(theirs, "You can now open Allotment rota");
      await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
      const body = theirs.getByRole("textbox", { name: "Document body" });
      await expect(body).toContainText("Alice: Mondays");
      await body.press("Control+End");
      await body.pressSequentially(" Bob: Tuesdays");
      await expect(theirs.getByText(/^Saved/).first()).toBeVisible();
      await settled(theirs);
      await page.goto(link);
      await expect(page.getByRole("textbox", { name: "Document body" })).toContainText(
        "Bob: Tuesdays",
      );
    });
    await page.close();
    await theirs.close();
  });

  answered("a document: asked for and denied, and still shut", async () => {
    const link = await privateDocument("Surprise party", "Alice: the cake");
    const theirs = await refused(link);
    await ask(theirs);
    await sent(theirs);
    const page = await review(`${bob.person.name} would like to view Surprise party`);
    await page.getByRole("dialog").getByRole("button", { name: "Deny", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deny", exact: true }).click();
    await expect(page.getByText(`You denied ${bob.person.name}'s request.`)).toBeVisible({
      timeout: 45_000,
    });
    await openNotice(theirs, "Your request for access was declined");
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByText(/You asked the owner for access on/)).toBeVisible();
    // The answer names neither the document nor what is in it.
    await expect(theirs.getByText("Surprise party")).toHaveCount(0);
    await page.close();
    await theirs.close();
  });

  answered("an editor's request can be approved for viewing only", async () => {
    test.slow();
    const link = await privateDocument("Water rates", "Alice: 40 pounds");
    const theirs = await refused(link);
    await ask(theirs, { role: "Editor" });
    await sent(theirs);
    const page = await review(`${bob.person.name} would like to edit Water rates`);
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Viewer", exact: true }).check();
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByText(`${bob.person.name} can now view Water rates.`)).toBeVisible({
      timeout: 45_000,
    });
    await openNotice(theirs, "You can now open Water rates");
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByText("Alice: 40 pounds").first()).toBeVisible();
    if (SUITE_CSS_ACCESS === "acp") {
      // Docs only sees that it may not write where the server says so up front (WAC). Here the
      // server refuses the words themselves.
      const refusal = theirs.waitForResponse(
        (response) =>
          ["PUT", "POST", "PATCH"].includes(response.request().method()) &&
          response.url().includes("/docs/water-rates") &&
          !response.url().includes("/.notifications/"),
      );
      await theirs.getByRole("textbox", { name: "Document body" }).press("Control+End");
      await theirs.keyboard.type(" Bob: 50 pounds");
      expect([401, 403]).toContain((await refusal).status());
      await page.goto(link);
      await expect(page.getByRole("textbox", { name: "Document body" })).toContainText(
        "Alice: 40 pounds",
      );
      await expect(page.getByText("Bob: 50 pounds")).toHaveCount(0);
    } else await expect(theirs.locator('[contenteditable="true"]')).toHaveCount(0);
    await page.close();
    await theirs.close();
  });

  answered("a note and a spreadsheet open in their apps once approved", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await page.goto("/notes");
    await page.getByRole("button", { name: "Create a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Water butt");
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Check the tap");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await settled(page);
    await page.getByRole("main").getByText("Water butt").first().click();
    await expect(page.getByRole("textbox", { name: "Note title", exact: true })).toBeVisible();
    const note = page.url();
    await page.goto("/sheets/new");
    const grid = (on: Page) => on.getByRole("region", { name: "Spreadsheet grid", exact: true });
    await expect(grid(page)).toHaveAttribute("data-editable", "true");
    await page
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 32 } });
    await page.keyboard.type("Compost");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await settled(page);
    const sheet = page.url();
    await page.close();

    for (const { link, title, opened } of [
      {
        link: note,
        title: "Water butt",
        opened: (on: Page) => expect(on.getByText("Check the tap").first()).toBeVisible(),
      },
      {
        link: sheet,
        title: "Untitled spreadsheet",
        opened: (on: Page) => expect(grid(on)).toBeVisible(),
      },
    ])
      await test.step(title, async () => {
        const theirs = await refused(link);
        await throughApproval(theirs, title);
        await opened(theirs);
        await theirs.close();
      });
  });

  answered("a file kept in Drive opens once approved", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await page.goto("/drive/my");
    const upload = page.getByTestId("drive-upload-input");
    await upload.waitFor({ state: "attached", timeout: 25_000 });
    await upload.setInputFiles({
      name: "gate-code.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("The gate code is 4412"),
    });
    const row = page.locator("tr[data-url]").filter({ hasText: "gate-code.txt" });
    await expect(row).toBeVisible();
    const url = (await row.getAttribute("data-url")) as string;
    await settled(page);
    await page.close();
    const theirs = await refused(`/drive/p/${encodeRef(url)}`);
    await throughApproval(theirs, "gate-code.txt", { remembered: true });
    await expect(theirs.getByText("The gate code is 4412")).toBeVisible();
    await theirs.close();
  });

  answered("a project opens with its tasks once approved", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await page.goto("/tasks/inbox");
    await expect(page.getByText("Your Inbox is empty")).toBeVisible({ timeout: 20_000 });
    await sidebar(page);
    await page.getByRole("button", { name: "New project", exact: true }).click();
    const name = page.getByLabel("New project name", { exact: true });
    await name.fill("Plot 12");
    await name.press("Enter");
    await page
      .getByRole("link", { name: /Plot 12/ })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Plot 12" })).toBeVisible();
    await quickAdd(page);
    const input = page.getByPlaceholder(/^Add a task…/);
    await input.fill("Mend the fence");
    await input.press("Enter");
    await expect(page.getByRole("main").getByText("Mend the fence").first()).toBeVisible();
    await settled(page);
    const link = page.url();
    await page.close();
    const theirs = await refused(link);
    await expect(theirs.getByText("You don't have access to this project")).toBeVisible();
    await throughApproval(theirs, "Plot 12");
    await expect(theirs.getByRole("main").getByText("Mend the fence").first()).toBeVisible();
    await theirs.close();
  });

  answered("a photo opens once approved", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await page.goto("/photos");
    await page.getByRole("button", { name: "Upload", exact: true }).first().waitFor();
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      return canvas.toDataURL("image/png").split(",")[1] as string;
    });
    await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
      name: "plum-tree.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    const photo = page.getByRole("main").locator("a[data-photo-ref]").first();
    await expect(photo).toBeVisible({ timeout: 45_000 });
    const ref = (await photo.getAttribute("data-photo-ref")) as string;
    await settled(page);
    await page.close();
    const theirs = await refused(`/photos/p/${encodeRef(ref)}`);
    await throughApproval(theirs, "plum-tree");
    await expect(theirs.getByRole("dialog").locator("img").first()).toBeVisible();
    await theirs.close();
  });
});
