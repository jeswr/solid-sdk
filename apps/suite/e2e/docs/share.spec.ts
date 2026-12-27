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

async function companionGrants(page: Page, person: string) {
  const resource = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  const { container } = docContainerUrls(resource);
  const url = `${container}.acl`;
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
