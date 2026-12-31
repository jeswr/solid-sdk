// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Tasks where the server matters: two people in one project, and changes made offline.
import { type Locator, type Page, test } from "@playwright/test";
import { NS, node, parse, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { markKnownGap } from "./known-gaps";
import {
  expect,
  PHONE,
  pageErrors,
  quickAdd,
  type SignedIn,
  settled,
  shareProject,
  sidebar,
  signedIn,
} from "./people";

test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const task = (page: Page, title: string) =>
  page.getByRole("main").getByRole("link", { name: title, exact: true });
async function add(page: Page, title: string) {
  await quickAdd(page);
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill(title);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(task(page, title)).toBeVisible();
}
const complete = (page: Page, title: string) =>
  page
    .getByRole("main")
    .getByRole("checkbox", { name: `Complete '${title}'` })
    // Its label is larger than the box, for a finger, and is what a click lands on.
    .locator("xpath=..")
    .click();
const details = (page: Page) => page.locator(".tsk-detail");
/** Back to the list, which a task's details cover on a phone. */
const closeDetails = (page: Page) =>
  PHONE
    ? details(page).getByRole("button", { name: "Back", exact: true }).click()
    : page.keyboard.press("Escape");
async function rename(page: Page, from: string, to: string) {
  await task(page, from).click();
  const title = details(page).getByRole("textbox", { name: "Task title", exact: true });
  // Until then the field is still the one of the task that was open before.
  await expect(title).toHaveValue(from);
  await title.fill(to);
  await title.press("Enter");
  if (PHONE) await closeDetails(page);
  await expect(task(page, to)).toBeVisible();
}
/** The first opening makes the Inbox and its private folders, over a hundred requests in turn. */
async function openInbox(page: Page) {
  await page.goto("/tasks/inbox");
  await expect(
    page.getByText("Your Inbox is empty").or(page.locator("main [data-tsk-row]").first()),
  ).toBeVisible({ timeout: 60_000 });
}
async function newProject(page: Page, name: string) {
  await openInbox(page);
  await sidebar(page);
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("New project name", { exact: true }).fill(name);
  await page.getByLabel("New project name", { exact: true }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 20_000 });
}

test.describe("two people in one project", () => {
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
    await Promise.allSettled([alice?.close(), bob?.close()]);
  });

  /** Alice shares the open project with Bob as an editor, and he opens the link she copies. */
  async function shareWithBob(page: Page): Promise<Page> {
    await shareProject(page);
    const dialog: Locator = page.getByRole("dialog", { name: /^Share / });
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(bob.person.webId);
    await picker.press("Enter");
    await dialog.getByRole("radio", { name: "Editor", exact: true }).check();
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await expect(
      dialog
        .getByRole("region", { name: "People with access", exact: true })
        .getByRole("listitem")
        .filter({ hasText: bob.person.name })
        .getByRole("combobox"),
    ).toContainText("Editor");
    await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    const theirs = await bob.context.newPage();
    await theirs.goto(link);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    return theirs;
  }

  test("Tasks: one assigns a task, the other completes it, and the first sees that without reloading", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await newProject(page, "Village fair");
    await add(page, "Hire the marquee");
    await add(page, "Print the posters");
    const theirs = await shareWithBob(page);
    await expect(task(theirs, "Hire the marquee")).toBeVisible();
    await test.step("Alice gives Bob a task", async () => {
      await task(page, "Hire the marquee").click();
      const people = details(page)
        .locator(".tsk-detail-property")
        .filter({ hasText: "Assignee" })
        .getByRole("combobox");
      await people.fill(bob.person.webId);
      await people.press("Enter");
      await closeDetails(page);
      await expect(
        page.getByRole("main").getByRole("img", { name: `Assigned to ${bob.person.name}` }),
      ).toBeVisible();
      await settled(page);
    });
    await test.step("Bob sees it is his, and completes it", async () => {
      // His page asks again by itself, too.
      await expect(
        theirs.getByRole("main").getByRole("img", { name: "Assigned to you" }),
      ).toBeVisible({ timeout: 30_000 });
      await complete(theirs, "Hire the marquee");
      await expect(task(theirs, "Hire the marquee")).toHaveCount(0);
      await settled(theirs);
    });
    await test.step("Alice's open page follows", async () => {
      await expect(task(page, "Hire the marquee")).toHaveCount(0, { timeout: 30_000 });
      await expect(task(page, "Print the posters")).toBeVisible();
      await add(theirs, "Borrow the bunting");
      await expect(task(page, "Borrow the bunting")).toBeVisible({ timeout: 30_000 });
    });
    await test.step("the pod says so as well", async () => {
      await page.goto("/tasks/completed");
      await expect(task(page, "Hire the marquee")).toBeVisible();
    });
    await theirs.close();
    await page.close();
  });

  test("Tasks checks undated shared tasks and shows a rename without reloading", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await newProject(page, "Garden club");
    await add(page, "Fetch pots");
    await add(page, "Water the peas");
    const theirs = await shareWithBob(page);
    try {
      await expect(task(theirs, "Water the peas")).toBeVisible();
      await settled(theirs);
      const url = await theirs
        .locator("main [data-task-url]")
        .filter({ hasText: "Water the peas" })
        .getAttribute("data-task-url");
      if (!url) throw new Error("Missing shared task");
      const folder = new URL(".", url).href;
      // Keep the real server's membership and permissions. Remove just the
      // optional dates from Bob's listings, never from the tasks themselves.
      let listings = 0;
      await theirs.route(folder, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch({ maxRedirects: 0 });
        if (!response.ok()) return route.fulfill({ response });
        const headers = response.headers();
        const data = await parse(folder, await response.text(), headers["content-type"]);
        for (const member of node(folder, data).iris(`${NS.LDP}contains`)) {
          node(member, data).clear(`${NS.DCT}modified`);
          node(member, data).clear(`${NS.POSIX}mtime`);
        }
        delete headers["content-length"];
        delete headers["content-encoding"];
        delete headers.etag;
        listings++;
        await route.fulfill({
          response,
          headers,
          contentType: "text/turtle",
          body: await serialize(data),
        });
      });
      await theirs.bringToFront();
      const check = await theirs.waitForRequest(
        (request) =>
          listings > 0 &&
          request.url() === url &&
          request.method() === "GET" &&
          !!request.headers()["if-none-match"],
        { timeout: 30_000 },
      );
      expect(check.headers()["if-none-match"]).toMatch(/^".+"$/);
      await rename(page, "Fetch pots", "Fetch seed trays");
      await settled(page);
      await theirs.bringToFront();
      await expect(task(theirs, "Fetch seed trays")).toBeVisible({ timeout: 30_000 });
      await expect(task(theirs, "Fetch pots")).toHaveCount(0);
      await expect(task(theirs, "Water the peas")).toBeVisible();
      await test.step("a refusal on the next check hides the list until access returns", async () => {
        await task(theirs, "Water the peas").click();
        const title = details(theirs).getByRole("textbox", { name: "Task title", exact: true });
        await expect(title).toHaveValue("Water the peas");
        const denied = theirs.waitForResponse(
          (response) => response.url() === url && response.status() === 403,
          { timeout: 30_000 },
        );
        await theirs.route(url, async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const response = await route.fetch({ maxRedirects: 0 });
          await route.fulfill({ response, status: 403, body: "" });
        });
        await denied;
        const message = details(theirs).locator('[data-category="forbidden"]');
        await expect(message).toContainText("You don't have access");
        await expect(title).toHaveCount(0);
        await message.getByRole("button", { name: "Close", exact: true }).click();
        await expect(details(theirs)).toHaveCount(0);
        const warning = theirs.locator('main [data-category="forbidden"]');
        await expect(warning).toContainText("You don't have access", { timeout: 5_000 });
        await expect(task(theirs, "Water the peas")).toHaveCount(0);
        await theirs.unroute(url);
        await warning.getByRole("button", { name: "Retry", exact: true }).click();
        await expect(task(theirs, "Water the peas")).toBeVisible();
      });
    } finally {
      await theirs.close();
      await page.close();
    }
  });

  test("Tasks: an offline edit that conflicts with the other person's asks, and Keep both loses neither", async () => {
    test.slow();
    const page = await alice.context.newPage();
    await newProject(page, "Minibus");
    await add(page, "Book the van");
    await add(page, "Prune the pear");
    const theirs = await shareWithBob(page);
    await expect(task(theirs, "Book the van")).toBeVisible();
    await settled(page);
    await alice.context.setOffline(true);
    await rename(page, "Book the van", "Book the big van");
    await rename(page, "Prune the pear", "Prune the pear tree");
    // A different part of the same task: both edits can stand without asking.
    await task(theirs, "Prune the pear").click();
    const notes = details(theirs).getByRole("textbox", { name: "Description", exact: true });
    await notes.fill("Use the long ladder");
    await notes.blur();
    await settled(theirs);
    if (PHONE) await closeDetails(theirs);
    await rename(theirs, "Book the van", "Book two vans");
    await settled(theirs);
    await alice.context.setOffline(false);
    const dialog = page.getByRole("dialog", { name: "This item changed somewhere else" });
    // Sync now gives each version its own section. Check the complete comparison,
    // including who made each change, before choosing to keep both.
    await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(
      ["On this device", "In your pod"],
      { timeout: 45_000 },
    );
    for (const [name, title] of [
      ["On this device", "Book the big van"],
      ["In your pod", "Book two vans"],
    ] as const) {
      const heading = page.getByRole("heading", { name, level: 3, exact: true });
      await expect(dialog.getByRole("heading", { name, level: 3, exact: true })).toBeVisible();
      const version = dialog.locator("section").filter({ has: heading }).locator("p");
      await expect(version).toBeVisible();
      await expect(version).toHaveText(`'${title}' No priority`);
    }
    await dialog.getByRole("button", { name: "Keep both", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await settled(page);
    await page.reload();
    await expect(task(page, "Book two vans")).toBeVisible();
    await expect(task(page, "Book the big van (copy)")).toBeVisible();
    await expect(task(page, "Book the van")).toHaveCount(0);
    await task(page, "Prune the pear tree").click();
    await expect(
      details(page).getByRole("textbox", { name: "Description", exact: true }),
    ).toHaveText("Use the long ladder");
    await theirs.close();
    await page.close();
  });
});

test("Tasks: changes made offline reach the pod on reconnecting", async ({ browser }) => {
  test.slow();
  const me = await signedIn(browser, "Robin");
  try {
    const page = await me.context.newPage();
    await openInbox(page);
    await add(page, "Water the beans");
    await settled(page);
    await me.context.setOffline(true);
    await add(page, "Order seed trays");
    await complete(page, "Water the beans");
    await expect(task(page, "Water the beans")).toHaveCount(0);
    await me.context.setOffline(false);
    await expect(page.getByText(/changes? waiting/)).toHaveCount(0, { timeout: 45_000 });
    await settled(page);
    await page.reload();
    await expect(task(page, "Order seed trays")).toBeVisible();
    await expect(task(page, "Water the beans")).toHaveCount(0);
    await page.goto("/tasks/completed");
    await expect(task(page, "Water the beans")).toBeVisible();
  } finally {
    await me.close();
  }
});

test("Tasks keeps a deleted task and its comments private and restores them together", async ({
  browser,
}) => {
  test.slow();
  const me = await signedIn(browser, "Rowan");
  try {
    const page = await me.context.newPage();
    // Keep the browser's real authenticated request and response. The live
    // pod hostname resolves in Chromium, so hold the reply inside the page.
    const release = { PUT: Promise.withResolvers<void>(), GET: Promise.withResolvers<void>() };
    const held: { PUT?: string; GET?: string; needsRead?: boolean } = {};
    await page.exposeFunction(
      "holdTasksCopy",
      async (method: "PUT" | "GET", url: string, needsRead: boolean) => {
        held[method] = url;
        if (method === "PUT") held.needsRead = needsRead;
        await release[method].promise;
      },
    );
    await page.addInitScript(() => {
      const send = window.fetch.bind(window);
      const bridge = window as Window &
        typeof globalThis & {
          holdTasksCopy: (method: string, url: string, verify: boolean) => Promise<void>;
        };
      let saved: string | undefined;
      let verify = false;
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        const method = init?.method ?? (input instanceof Request ? input.method : "GET");
        if (
          !saved &&
          response.ok &&
          method === "PUT" &&
          /\/tasks\/\.trash\/[^/]+\.ttl$/.test(response.url)
        ) {
          saved = response.url;
          verify = !response.headers.get("etag");
          await bridge.holdTasksCopy("PUT", saved, verify);
        } else if (verify && method === "GET" && response.ok && response.url === saved) {
          verify = false;
          await bridge.holdTasksCopy("GET", response.url, false);
        }
        return response;
      };
    });
    const title = "Collect the keys";
    const note = "Ask for the spare set too";
    await openInbox(page);
    await add(page, title);
    await settled(page);
    const row = page.locator("main [data-task-url]").filter({ hasText: title });
    const original = await row.getAttribute("data-task-url");
    if (!original) throw new Error("Missing task address");
    await task(page, title).click();
    const pane = details(page);
    await pane.getByRole("textbox", { name: "Comment", exact: true }).fill(note);
    await pane.getByRole("button", { name: "Comment", exact: true }).click();
    await expect(pane.getByText(note, { exact: true })).toBeVisible();
    await settled(page);

    // Wait for the actual writes. The row disappears while Undo is still available.
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url() === original || request.url().includes("/tasks/.trash/"))
        requests.push(`${request.method()} ${request.url()}`);
    });
    const copied = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        /\/tasks\/\.trash\/[^/]+\.ttl$/.test(response.url()) &&
        response.ok(),
      { timeout: 45_000 },
    );
    const removed = page.waitForResponse(
      (response) =>
        response.request().method() === "DELETE" && response.url() === original && response.ok(),
      { timeout: 45_000 },
    );
    await pane.getByRole("button", { name: "Task actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByText(`Deleted '${title}'`)).toBeVisible();
    const copy = await copied;
    try {
      await expect.poll(() => held.PUT).toBe(copy.url());
      expect(requests).not.toContain(`DELETE ${original}`);
      release.PUT.resolve();
      // If the server omitted the validator, the subsequent GET is the confirmation.
      if (held.needsRead) {
        await expect.poll(() => held.GET).toBe(copy.url());
        expect(requests).not.toContain(`DELETE ${original}`);
      }
    } finally {
      release.PUT.resolve();
      release.GET.resolve();
    }
    await removed;
    expect(await copy.request().headerValue("if-none-match")).toBe("*");
    const saved = requests.indexOf(`PUT ${copy.url()}`);
    const deleted = requests.indexOf(`DELETE ${original}`);
    expect(saved).toBeGreaterThanOrEqual(0);
    expect(deleted).toBeGreaterThan(saved);
    // With no validator on the PUT, only a read of the copy can confirm its contents.
    if (!(await copy.headerValue("etag")))
      expect(requests.slice(saved + 1, deleted)).toContain(`GET ${copy.url()}`);
    await settled(page);
    const visitor = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      // The live harness maps the pod's hostname in the browser.
      const guest = await visitor.newPage();
      for (const url of [copy.url(), new URL(".", copy.url()).href]) {
        const answer = await guest.goto(url);
        expect([401, 403]).toContain(answer?.status());
      }
    } finally {
      await visitor.close();
    }

    await page.goto("/tasks/trash");
    const trash = page.getByRole("region", { name: "Trash", exact: true });
    const entry = trash.getByRole("listitem").filter({ hasText: title });
    await expect(entry).toContainText("1 comment");
    await entry.getByRole("button", { name: `Restore ${title}`, exact: true }).click();
    await expect(entry).toHaveCount(0);
    await expect(page.getByText(`Restored '${title}' to Inbox`)).toBeVisible();
    await settled(page);
    await openInbox(page);
    await expect(row).toHaveAttribute("data-task-url", original);
    await task(page, title).click();
    await expect(pane.getByText(note, { exact: true })).toBeVisible();
    await page.goto("/tasks/trash");
    await expect(trash).toContainText("Trash is empty");
  } finally {
    await me.close();
  }
});

type TrashWindow = Window & {
  originalTask?: string;
  finishDelete?: () => Promise<number>;
  confirmingTrash?: boolean;
};

for (const [scenario, label] of [
  ["late", "Tasks restores in another tab before a timed-out DELETE arrives"],
  ["task", "Tasks restores a task after the tab closes during the final Trash update"],
  ["project", "Tasks restores a project after the tab closes during the final Trash update"],
] as const) {
  test(label, async ({ browser }) => {
    test.slow();
    const me = await signedIn(browser, "Taylor");
    try {
      const page = await me.context.newPage();
      // Keep the real conditional requests inside the signed-in browser. In one
      // case the server sees the DELETE late. In the others the tab dies before
      // the final PUT can leave it, after the server answered the DELETE.
      await page.addInitScript((late) => {
        const send = window.fetch.bind(window);
        const state = window as TrashWindow;
        window.fetch = async (input, init) => {
          const request = input instanceof Request ? input : undefined;
          const method = init?.method ?? request?.method;
          const url = request?.url ?? String(input);
          if (late && method === "DELETE" && url === state.originalTask && !state.finishDelete) {
            state.finishDelete = async () => (await send(input, init)).status;
            return new Response(null, { status: 504 });
          }
          if (
            !late &&
            method === "PUT" &&
            /\/tasks\/\.trash\/[^/]+\.ttl$/.test(url) &&
            new Headers(init?.headers ?? request?.headers).has("if-match")
          ) {
            state.confirmingTrash = true;
            return new Promise<Response>(() => {});
          }
          return send(input, init);
        };
      }, scenario === "late");

      const name = "Garden party";
      const title = "Book the tables";
      if (scenario === "project") await newProject(page, name);
      else await openInbox(page);
      await add(page, title);
      await settled(page);
      const home = page.url();
      const original = await page
        .locator("main [data-task-url]")
        .filter({ hasText: title })
        .getAttribute("data-task-url");
      if (!original) throw new Error("Missing task address");
      await page.evaluate((url) => {
        (window as TrashWindow).originalTask = url;
      }, original);
      const written = page.waitForResponse(
        (response) =>
          response.ok() &&
          (scenario === "late"
            ? response.request().method() === "PUT" &&
              /\/tasks\/\.trash\/[^/]+\.ttl$/.test(response.url()) &&
              !!response.request().headers()["if-match"]
            : response.request().method() === "DELETE" && response.url() === original),
        { timeout: 45_000 },
      );
      if (scenario === "project") {
        await sidebar(page);
        await page
          .getByRole("button", { name: `Project actions for ${name}`, exact: true })
          .click();
        await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Delete", exact: true })
          .click();
      } else {
        await task(page, title).click();
        await details(page).getByRole("button", { name: "Task actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
        await page.mouse.move(1, 1);
        await expect(page.getByText(`Deleted '${title}'`)).toBeVisible();
      }
      await written;
      if (scenario !== "late") {
        await page.waitForFunction(() => (window as TrashWindow).confirmingTrash);
        await page.close();
      }
      const next = await me.context.newPage();
      const repeated: string[] = [];
      next.on("request", (request) => {
        if (request.method() === "DELETE" && request.url() === original)
          repeated.push(request.url());
      });
      await next.goto("/tasks/trash");
      const target = scenario === "project" ? name : title;
      const restore = next.getByRole("button", { name: `Restore ${target}`, exact: true });
      await expect(restore).toBeEnabled({ timeout: 45_000 });
      await restore.click();
      await expect(next.getByText(`Restored '${target}'`, { exact: false })).toBeVisible();
      await expect(restore).toHaveCount(0);
      expect(repeated).toEqual([]);
      if (scenario === "late")
        expect(await page.evaluate(() => (window as TrashWindow).finishDelete?.())).toBe(412);
      await settled(next);
      await next.goto(home);
      await expect(task(next, title)).toBeVisible();
      await expect(next.locator("main [data-task-url]").filter({ hasText: title })).toHaveAttribute(
        "data-task-url",
        original,
      );
    } finally {
      await me.close();
    }
  });
}
