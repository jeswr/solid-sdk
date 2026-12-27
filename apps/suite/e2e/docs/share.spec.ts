// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1
// AUTHORED-BY Claude Opus 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { docContainerUrls } from "../../src/apps/docs/lib/model/layout";
import { decodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

async function companionGrants(
  page: Page,
  person: string,
  scope: "comments" | "container" = "container",
) {
  const resource = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  const url = `${docContainerUrls(resource)[scope]}.acl`;
  const turtle = await page.evaluate(async (url) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod is not ready");
    const response = await pod.fetch(url);
    if (!response.ok) throw new Error(`Companion ACL read failed: ${response.status}`);
    return response.text();
  }, url);
  const dataset = await parseRdf(turtle, "text/turtle", { baseIRI: url });
  return [...new AclResource(dataset, DataFactory).authorizations]
    .filter((rule) => rule.agent.has(person) || rule.agentClass.has(person))
    .map((rule) => ({
      accessTo: rule.accessTo,
      defaults: rule.default,
      modes: [...rule.mode].sort(),
    }));
}

const BOB = "https://bob.example.org/profile#me";
const person = (dialog: Locator, webId: string) =>
  dialog.getByRole("listitem", { name: webId, exact: true });
async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  // App routes sit behind the shell session guard; start signed in to the demo account.
  await seedDemoSession(page);
  await page.route("**/__docs-share-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset demo</title>" }),
  );
  await page.goto("/__docs-share-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__docs-share-reset");
});

test("shows the link role, message and Done together on a new document", async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 800 });
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Quay plan");
  await page.getByRole("textbox", { name: "Document body", exact: true }).fill("Our plan");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share Quay plan" });
  const control = dialog.getByRole("combobox", { name: "General access", exact: true });
  await expect(control).toBeEnabled();
  if ((page.viewportSize()?.width ?? 0) >= 1280) {
    expect(
      await dialog.evaluate((node) => node.scrollHeight - node.clientHeight),
    ).toBeLessThanOrEqual(1);
  }
  const input = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await input.fill("bob");
  await dialog.getByRole("option", { name: /Bob Meadow/ }).click();
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByText(/Bob Meadow can open this, but isn't told/)).toBeInViewport({
    ratio: 1,
  });
  await control.click();
  await page.getByRole("option", { name: "Anyone with the link", exact: true }).click();
  const message = dialog.getByText("Anyone with the link now has access");
  await expect(message).toBeInViewport();
  const role = dialog.getByRole("combobox", { name: "General access role" });
  await expect(role).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeInViewport({
    ratio: 1,
  });
  const toast = dialog
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Anyone with the link now has access" });
  await expect(toast).toHaveAttribute("data-mounted", "true");
  const shown = await toast.boundingBox();
  const box = await role.boundingBox();
  if (!shown || !box) throw new Error("The message and the role must both be visible");
  expect(shown.y + shown.height <= box.y || shown.y >= box.y + box.height).toBe(true);
  await role.click({ timeout: 2_000 });
  await expect(page.getByRole("option", { name: "Editor", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Commenter", exact: true })).toHaveCount(0);
  await expect(message).toBeVisible();
});

test("shares a saved document from its header and File menu, persisting document and companion access", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/new");
  const share = page.getByRole("button", { name: "Share", exact: true });
  await expect(share).toBeDisabled();
  await share.locator("..").focus();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Save this document to your pod before sharing.",
  );
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Shared plan");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Our shared plan");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await expect(share).toBeEnabled();
  const documentUrl = page.url();
  await share.click();
  let dialog = page.getByRole("dialog", { name: "Share Shared plan" });
  await expect(dialog.getByRole("note")).toHaveCount(0);
  const bounds = await dialog.boundingBox();
  expect(bounds?.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 1280);
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(BOB);
  await picker.press("Enter");
  await expect(dialog.getByRole("radio", { name: "Commenter", exact: true })).toBeVisible();
  await dialog.getByRole("radio", { name: "Editor", exact: true }).check();
  await dialog.getByRole("button", { name: "Share anyway", exact: true }).click();
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Editor");
  const companion = docContainerUrls(
    decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string),
  ).container;
  expect(await companionGrants(page, BOB)).toEqual([
    {
      accessTo: companion,
      defaults: companion,
      modes: ["Append", "Read", "Write"].map((mode) => `http://www.w3.org/ns/auth/acl#${mode}`),
    },
  ]);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(documentUrl);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(share).toBeFocused();
  await page.reload();
  await expect(body).toContainText("Our shared plan");
  await expect(share).toBeEnabled();
  const file = page.getByRole("menuitem", { name: "File", exact: true });
  await file.focus();
  await file.press("ArrowDown");
  const menuShare = page.getByRole("menuitem", { name: "Share…", exact: true });
  await menuShare.focus();
  await menuShare.press("Enter");
  dialog = page.getByRole("dialog", { name: "Share Shared plan" });
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Editor");
  const general = dialog.getByRole("combobox", { name: "General access", exact: true });
  await choose(page, general, "Anyone with the link");
  await expect(dialog.getByRole("combobox", { name: "General access role" })).toContainText(
    "Viewer",
  );
  await expect(general).toBeEnabled();
  await expect(dialog.getByText("Sharing saved", { exact: true })).toBeVisible();
  expect(await companionGrants(page, "http://xmlns.com/foaf/0.1/Agent")).toEqual([
    {
      accessTo: companion,
      defaults: companion,
      modes: ["http://www.w3.org/ns/auth/acl#Read"],
    },
  ]);
  await choose(page, person(dialog, BOB).getByRole("combobox"), "Remove access");
  await expect(person(dialog, BOB)).toHaveCount(0);
  expect(await companionGrants(page, BOB)).toEqual([]);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(file).toBeFocused();
});

test("disables header and menu sharing offline and restores them on reconnect", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => sessionStorage.getItem("docs-share-offline") !== "1",
    });
  });
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document body", exact: true }).fill("A saved document");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const share = page.getByRole("button", { name: "Share", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  const dialog = page.getByRole("dialog");
  const general = dialog.getByRole("combobox", { name: "General access", exact: true });
  await expect(general).toBeEnabled();
  await page.evaluate(() => {
    sessionStorage.setItem("docs-share-offline", "1");
    dispatchEvent(new Event("offline"));
  });
  await expect(dialog).toBeVisible();
  await expect(general).toBeDisabled();
  await expect(dialog.getByText("Reconnect to manage sharing.", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(share).toBeDisabled();
  await expect(share).toBeFocused();
  await expect(share).toHaveAccessibleDescription("Reconnect to manage sharing.");
  await share.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Reconnect to manage sharing.");
  const file = page.getByRole("menuitem", { name: "File", exact: true });
  await file.focus();
  await file.press("ArrowDown");
  const menuShare = page.getByRole("menuitem", { name: "Share…", exact: true });
  await expect(menuShare).toBeDisabled();
  await expect(menuShare).toHaveAccessibleDescription("Reconnect to manage sharing.");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    sessionStorage.removeItem("docs-share-offline");
    dispatchEvent(new Event("online"));
  });
  await expect(share).toBeEnabled();
});

test("shares for comments and changes a commenter back to a viewer", async ({ page }, info) => {
  test.slow();
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await expect(body).toBeFocused({ timeout: 20000 });
  await page.keyboard.type("Garden plans");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const share = page.getByRole("button", { name: "Share", exact: true });
  await share.click();
  const dialog = page.getByRole("dialog", { name: "Share Garden plans" });
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(BOB);
  await picker.press("Enter");
  await dialog.getByRole("radio", { name: "Commenter", exact: true }).check();
  await page.screenshot({ path: `e2e/screenshots/docs-commenter-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Share anyway", exact: true }).click();
  const selected = person(dialog, BOB).getByRole("combobox");
  await expect(selected).toContainText("Commenter");
  const reminder = dialog.getByText(/can open this, but isn't told/);
  await expect(reminder).toBeInViewport({ ratio: 1 });
  const draft = dialog.getByRole("link", { name: "Email link" });
  await expect(draft).toBeInViewport({ ratio: 1 });
  const address = new URL((await draft.getAttribute("href")) ?? "");
  expect(address.protocol).toBe("mailto:");
  expect(address.pathname).toBe("");
  expect(address.searchParams.get("body")).toBe(page.url());
  await page.screenshot({ path: `e2e/screenshots/docs-shared-${info.project.name}.png` });
  const read = "http://www.w3.org/ns/auth/acl#Read";
  const append = "http://www.w3.org/ns/auth/acl#Append";
  expect((await companionGrants(page, BOB)).flatMap((item) => item.modes)).toEqual([read]);
  const comments = await companionGrants(page, BOB, "comments");
  expect(
    comments
      .filter((item) => item.accessTo)
      .flatMap((item) => item.modes)
      .sort(),
  ).toEqual([append, read]);
  expect(comments.filter((item) => item.defaults).flatMap((item) => item.modes)).toEqual([read]);
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(body).toHaveText("Garden plans");
  await share.click();
  await expect(selected).toContainText("Commenter");
  await choose(page, selected, "Viewer");
  await expect(selected).toContainText("Viewer");
  await expect(dialog.getByText("Sharing saved", { exact: true })).toBeVisible();
  expect(
    (await companionGrants(page, BOB, "comments")).flatMap((item) => item.modes),
  ).not.toContain(append);
});

test("a link can be checked and undone without obscuring its role", async ({ page }, info) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 800 });
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Outline");
  await page.getByRole("textbox", { name: "Document body", exact: true }).fill("Spring");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share Outline" });
  const general = dialog.getByRole("combobox", { name: "General access", exact: true });
  await expect(general).toBeEnabled();
  const history = dialog.getByText(/can also see earlier versions/);
  await expect(history).toBeInViewport({ ratio: 1 });
  const scroll = await history.evaluate((text) => {
    for (let parent = text.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === "auto")
        return parent.scrollHeight - parent.clientHeight;
      if (parent.getAttribute("role") === "dialog") break;
    }
    return 0;
  });
  expect(scroll).toBe(0);
  await page.screenshot({ path: `e2e/screenshots/docs-sharing-${info.project.name}.png` });
  await choose(page, general, "Anyone with the link");
  const undo = dialog.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeInViewport({ ratio: 1 });
  const add = dialog.getByRole("region", { name: "Add people" });
  const message = dialog
    .locator("[data-sonner-toast]")
    .filter({ has: page.getByRole("button", { name: "Undo", exact: true }) });
  await expect
    .poll(async () => {
      const toast = await message.boundingBox();
      const details = await add.boundingBox();
      return !!toast && !!details && toast.y + toast.height <= details.y;
    })
    .toBe(true);
  const role = dialog.getByRole("combobox", { name: "General access role", exact: true });
  await expect(role).toContainText("Viewer");
  await expect(role).toBeInViewport({ ratio: 1 });
  await role.scrollIntoViewIfNeeded();
  await expect(role).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `e2e/screenshots/docs-general-${info.project.name}.png` });
  for (const control of [role, undo]) {
    expect(
      await control.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        );
      }),
    ).toBe(true);
  }
  await undo.click();
  await expect(general).toContainText("Restricted");
  await expect(role).toHaveCount(0);
});

test("Enter picks the only matching contact and waits for a separate sharing action", async ({
  page,
}, info) => {
  const account = "https://bob.demo.pod/profile/card#me";
  await page.route("https://bob.demo.pod/**", (route) => route.abort());
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document body", exact: true }).fill("Spring notes");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share Spring notes" });
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill("bob");
  await expect(dialog.getByRole("option", { name: /Bob Meadow/ })).toBeVisible();
  await picker.press("Enter");
  const chosen = dialog.getByRole("list", { name: "Selected people" });
  await expect(chosen).toContainText(account);
  await expect(picker).toHaveValue("");
  await expect(picker).toBeFocused();
  await page.screenshot({ path: `e2e/screenshots/docs-share-picked-${info.project.name}.png` });
  await chosen.getByRole("button", { name: "Remove Bob Meadow" }).click();
  await expect(chosen).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "General access", exact: true })).toBeEnabled();
  await expect(person(dialog, account)).toHaveCount(0);
});
