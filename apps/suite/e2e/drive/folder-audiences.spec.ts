// AUTHORED-BY Codex GPT-6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";

const folder = "Harbour Map";
const title = "Harbour Map brief";
const team = "Garden team";
const anyone = "Anyone with the link";
const box = (dialog: Locator, name: string) => dialog.getByRole("combobox", { name, exact: true });
const button = (dialog: Locator, name: string) => dialog.getByRole("button", { name, exact: true });
const teamRow = (dialog: Locator) => dialog.getByRole("listitem", { name: team, exact: true });
const scope = (dialog: Locator) =>
  dialog.getByRole("checkbox", { name: "Changes here also apply to the document in it" });

async function auditDialog(page: Page, role = "dialog") {
  await page.screenshot({ path: test.info().outputPath(`${role}.png`), animations: "disabled" });
  const { violations } = await new AxeBuilder({ page }).include(`[role="${role}"]`).analyze();
  expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual(
    [],
  );
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
  await page.route(/^https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/, (route) =>
    route.abort(),
  );
});

async function visit(page: Page, view: "my" | "documents") {
  const path = `/drive/${view}`;
  if (!new URL(page.url()).pathname.startsWith("/drive/")) {
    await page.goto(path);
  } else if (new URL(page.url()).pathname !== path) {
    const link = page.locator(".drv-sidebar").getByRole("link", {
      name: view === "my" ? "My Drive" : "Documents",
      exact: true,
    });
    if ((page.viewportSize()?.width ?? 0) < 1024)
      await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }
}

async function action(page: Page, name: string, item: string) {
  const row = page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  await row.press("Shift+F10");
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

async function share(page: Page, name = folder) {
  await visit(page, name === folder ? "my" : "documents");
  await action(page, name, "Share");
  const dialog = page.getByRole("dialog", { name: `Share ${name}`, exact: true });
  await expect(box(dialog, "Add people")).toBeEnabled();
  return dialog;
}

async function done(dialog: Locator, name = "Done") {
  await button(dialog, name).click();
  await expect(dialog).toBeHidden();
  await historySettled(dialog.page());
}

async function add(page: Page, shared = false, destination = folder) {
  await visit(page, "documents");
  await action(page, title, "Add to folder…");
  const pick = page.getByRole("dialog", { name: `Add "${title}" to a folder` });
  await pick.getByRole("treeitem", { name: destination, exact: true }).first().click();
  await button(pick, "Add").click();
  const offer = page.getByRole("dialog", {
    name: shared
      ? `Share the document in ${destination}?`
      : `Share with the 2 people who can open ${destination}?`,
  });
  await expect(offer.getByText(title, { exact: true })).toBeVisible();
  if (!shared) await done(offer, "Keep existing access");
  return offer;
}

async function shareOnly(offer: Locator, choice: Locator) {
  const page = offer.page();
  for (const name of [/sam\.demo\.pod/, /bob\.demo\.pod/])
    await offer.getByRole("checkbox", { name }).press("Space");
  await expect(button(offer, "Share document")).toBeDisabled();
  await choice.press("Space");
  await button(offer, "Share document").press("Enter");
  const result = page.getByRole("dialog", { name: "Document sharing" });
  await expect(result).toContainText("Document access confirmed.");
  await done(result);
  return share(page, title);
}

async function choose(dialog: Locator, name: string, role: string) {
  await box(dialog, name).click();
  await dialog.page().getByRole("option", { name: role, exact: true }).click();
}

async function grantTeam(dialog: Locator) {
  await box(dialog, "Add people").fill(team);
  await dialog.getByRole("option", { name: /Garden team/ }).click();
  await button(dialog, "Share").click();
  await expect(box(dialog, `Role for ${team}`)).toContainText("Viewer");
  await expect(box(dialog, `Role for ${team}`)).toBeEnabled();
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
}

async function link(dialog: Locator, editing = false) {
  await choose(
    dialog,
    editing ? "General access role" : "General access",
    editing ? "Editor" : anyone,
  );
  const question = dialog.page().getByRole("alertdialog");
  await expect(question).toContainText("The documents become public");
  await expect(question).toContainText(editing ? "can edit" : "can read");
  await button(question, editing ? "Allow public editing" : "Make public").click();
  await expect(box(dialog, "General access role")).toContainText(editing ? "Editor" : "Viewer");
  await expect(box(dialog, "General access role")).toBeEnabled();
}

test("adding a group, changing its role and removing it changes the real document, without adding individual people", async ({
  page,
}) => {
  await add(page);
  let dialog = await share(page);
  await expect(scope(dialog)).toBeChecked();
  await expect(dialog.getByText(title, { exact: true })).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("document-scope.png"),
    animations: "disabled",
  });
  await grantTeam(dialog);
  await auditDialog(page);
  await choose(dialog, `Role for ${team}`, "Editor");
  await expect(box(dialog, `Role for ${team}`)).toContainText("Editor");
  await done(dialog);
  const doc = await share(page, title);
  await expect(teamRow(doc)).toContainText("Editor");
  await expect(box(doc, "General access")).toContainText("Restricted");
  await expect(doc.getByRole("listitem", { name: /Bob Meadow|Sam Briar/ })).toHaveCount(0);
  await done(doc);
  dialog = await share(page);
  await choose(dialog, `Role for ${team}`, "Viewer");
  await expect(box(dialog, `Role for ${team}`)).toContainText("Viewer");
  await button(teamRow(dialog), "Remove group access").click();
  await expect(teamRow(dialog)).toHaveCount(0);
  await expect(box(dialog, "Add people")).toBeEnabled();
  await done(dialog);
  const after = await share(page, title);
  await box(after, "Add people").fill(team);
  await expect(after.getByRole("option", { name: /Garden team/ })).toBeVisible();
  await expect(teamRow(after)).toHaveCount(0);
});

test("public reading and editing each need permission, and restricting the link closes the document too", async ({
  page,
}) => {
  await add(page);
  let dialog = await share(page);
  await expect(scope(dialog)).toBeChecked();
  await choose(dialog, "General access", anyone);
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("Make the document public too?");
  await auditDialog(page, "alertdialog");
  await button(confirmation, "Cancel").press("Enter");
  await expect(box(dialog, "General access")).toContainText("Restricted");
  await link(dialog);
  await link(dialog, true);
  await done(dialog);
  const doc = await share(page, title);
  await expect(box(doc, "General access role")).toContainText("Editor");
  await done(doc);
  dialog = await share(page);
  await choose(dialog, "General access role", "Viewer");
  await expect(box(dialog, "General access role")).toContainText("Viewer");
  await choose(dialog, "General access", "Restricted");
  await expect(box(dialog, "General access")).toContainText("Restricted");
  await done(dialog);
  await expect(box(await share(page, title), "General access")).toContainText("Restricted");
});

test("removing a group names a surviving public link and respects a document's separate Editor role", async ({
  page,
}) => {
  await add(page);
  let dialog = await share(page);
  await grantTeam(dialog);
  await link(dialog);
  await done(dialog);
  let doc = await share(page, title);
  await expect(teamRow(doc)).toContainText("Viewer");
  await expect(box(doc, "General access role")).toContainText("Viewer");
  await choose(doc, "General access role", "Editor");
  await expect(box(doc, "General access role")).toContainText("Editor");
  await done(doc);
  dialog = await share(page);
  await button(teamRow(dialog), "Remove group access").click();
  const notices = dialog.getByRole("status").filter({ hasText: title });
  await expect(notices).toContainText("Anyone with the link can still open this document.");
  await expect(teamRow(dialog)).toHaveCount(0);
  await choose(dialog, "General access", "Restricted");
  await expect(box(dialog, "General access")).toContainText("Restricted");
  await expect(notices.filter({ hasText: "different access" })).toContainText(
    "still has Editor access",
  );
  await done(dialog);
  doc = await share(page, title);
  await expect(box(doc, "General access role")).toContainText("Editor");
  await box(doc, "Add people").fill(team);
  await expect(doc.getByRole("option", { name: /Garden team/ })).toBeVisible();
  await expect(teamRow(doc)).toHaveCount(0);
});

test("a new document offers the group's role and public link independently, and stays private to the chosen group", async ({
  page,
}) => {
  const dialog = await share(page);
  await grantTeam(dialog);
  await choose(dialog, "General access", anyone);
  await expect(box(dialog, "General access role")).toContainText("Viewer");
  await done(dialog);
  const offer = await add(page, true);
  const group = offer.getByRole("checkbox", { name: /Garden team.*Viewer/ });
  const link = offer.getByRole("checkbox", { name: /Anyone with the link.*public/ });
  await expect(group).not.toBeChecked();
  await expect(link).not.toBeChecked();
  expect(await offer.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await auditDialog(page);
  const actions = async () => {
    for (const name of ["Share document", "Keep existing access"])
      await expect(button(offer, name)).toBeInViewport({ ratio: 1 });
  };
  await actions();
  const viewport = page.viewportSize();
  if (viewport && viewport.width < 768) {
    await page.setViewportSize({ width: viewport.width, height: 640 });
    const access = offer.getByRole("region", { name: "Document access" });
    await expect(access).toBeInViewport({ ratio: 1 });
    await actions();
    await access.press("End");
    await expect.poll(() => access.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await expect(group).toBeInViewport({ ratio: 1 });
    await actions();
    await page.screenshot({
      path: test.info().outputPath("short-phone.png"),
      animations: "disabled",
    });
    await access.press("Home");
    await expect(access).toHaveJSProperty("scrollTop", 0);
    await page.setViewportSize(viewport);
  }
  const doc = await shareOnly(offer, group);
  await expect(teamRow(doc)).toContainText("Viewer");
  await expect(box(doc, "General access")).toContainText("Restricted");
  await expect(doc.getByRole("listitem", { name: /Bob Meadow|Sam Briar/ })).toHaveCount(0);
});

test("a new document can be made publicly editable only by selecting that option", async ({
  page,
}) => {
  const folderDialog = await share(page);
  await choose(folderDialog, "General access", anyone);
  await expect(box(folderDialog, "General access role")).toContainText("Viewer");
  await choose(folderDialog, "General access role", "Editor");
  await expect(box(folderDialog, "General access role")).toContainText("Editor");
  await done(folderDialog);
  const offer = await add(page, true);
  const publicEditor = offer.getByRole("checkbox", {
    name: /Anyone with the link.*public.*edit.*Editor/,
  });
  await expect(publicEditor).not.toBeChecked();
  const doc = await shareOnly(offer, publicEditor);
  await expect(box(doc, "General access")).toContainText(anyone);
  await expect(box(doc, "General access role")).toContainText("Editor");
  await expect(doc.getByRole("listitem", { name: /Bob Meadow|Sam Briar/ })).toHaveCount(0);
});

test("moving a bookmark offers the destination group's Editor role separately from its public link", async ({
  page,
}) => {
  const dialog = await share(page);
  await grantTeam(dialog);
  await choose(dialog, `Role for ${team}`, "Editor");
  await expect(box(dialog, `Role for ${team}`)).toContainText("Editor");
  await choose(dialog, "General access", anyone);
  await expect(box(dialog, "General access role")).toContainText("Viewer");
  await done(dialog);
  await add(page, false, "Lisbon");
  await visit(page, "my");
  const source = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("Lisbon", { exact: true }) });
  if ((page.viewportSize()?.width ?? 0) < 768) await source.click();
  else await source.dblclick();
  await expect(page.getByRole("heading", { name: "Lisbon", exact: true })).toBeVisible();
  await action(page, title, "Move to… M");
  const move = page.getByRole("dialog", { name: `Move "${title}"` });
  await move.getByRole("treeitem", { name: folder, exact: true }).first().click();
  await button(move, "Move").click();
  const offer = page.getByRole("dialog", { name: `Share the document in ${folder}?` });
  await expect(offer).toContainText("Undoing the move");
  const group = offer.getByRole("checkbox", { name: /Garden team.*Editor/ });
  await expect(group).not.toBeChecked();
  await expect(
    offer.getByRole("checkbox", { name: /Anyone with the link.*Viewer/ }),
  ).not.toBeChecked();
  const doc = await shareOnly(offer, group);
  await expect(teamRow(doc)).toContainText("Editor");
  await expect(box(doc, "General access")).toContainText("Restricted");
  await expect(doc.getByRole("listitem", { name: /Bob Meadow|Sam Briar/ })).toHaveCount(0);
});

test("opting out leaves the document alone and a later change names it when access differs", async ({
  page,
}) => {
  await add(page);
  const dialog = await share(page);
  await scope(dialog).press("Space");
  await expect(scope(dialog)).not.toBeChecked();
  await grantTeam(dialog);
  await choose(dialog, "General access", anyone);
  await expect(box(dialog, "General access role")).toContainText("Viewer");
  await scope(dialog).press("Space");
  await expect(scope(dialog)).toBeChecked();
  await button(teamRow(dialog), "Remove group access").click();
  const notices = dialog
    .getByRole("status")
    .filter({ hasText: /Harbour Map brief.*different access/ });
  await expect(notices).toHaveCount(1);
  await expect(notices).toContainText(team);
  await choose(dialog, "General access", "Restricted");
  await expect(notices).toHaveCount(2);
  await expect(notices).toContainText([team, anyone]);
  await expect(button(dialog, "Dismiss notice")).toHaveCount(2);
  await button(dialog, "Dismiss notice").first().click();
  await expect(notices).toHaveCount(1);
  await expect(notices).toContainText(anyone);
  await expect(button(dialog, "Dismiss notice")).toHaveCount(1);
  await done(dialog);
  const doc = await share(page, title);
  await expect(box(doc, "General access")).toContainText("Restricted");
  await box(doc, "Add people").fill(team);
  await expect(doc.getByRole("option", { name: /Garden team/ })).toBeVisible();
});

async function simulateRefusal(page: Page, groups = false) {
  await page.addInitScript((groups) => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const checked: typeof fetch = (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const blocked = sessionStorage.getItem("block-check");
          if (blocked && init?.method === "PUT" && url.endsWith(".acl"))
            sessionStorage.setItem("changed-access", url);
          if (
            (groups && !sessionStorage.getItem("allow-groups") && url.endsWith("/groups/")) ||
            (blocked &&
              (init?.method ?? "GET") === "GET" &&
              url.endsWith("/docs/harbour-map-brief.ttl.acl")) ||
            (init?.method === "PUT" &&
              url.endsWith("/docs/harbour-map-brief.ttl.acl") &&
              sessionStorage.getItem("deny-document"))
          ) {
            return Promise.resolve(new Response(null, { status: 403 }));
          }
          return send(input, init);
        };
        pod = Object.assign(next, { fetch: checked });
      },
    });
  }, groups);
}

test("when Drive cannot verify a document, a public link or group changes nothing", async ({
  page,
}) => {
  await simulateRefusal(page);
  await add(page);
  const dialog = await share(page);
  await expect(scope(dialog)).toBeChecked();
  await page.evaluate(() => sessionStorage.setItem("block-check", "1"));
  await choose(dialog, "General access", anyone);
  await button(page.getByRole("alertdialog"), "Make public").click();
  await expect(dialog.getByRole("alert")).toContainText("Nothing was changed.");
  await expect(dialog.getByRole("alert")).toContainText(title);
  await expect(box(dialog, "General access")).toContainText("Restricted");
  await box(dialog, "Add people").fill(team);
  await dialog.getByRole("option", { name: /Garden team/ }).click();
  await button(dialog, "Share").click();
  await expect(dialog.getByRole("region", { name: "Group sharing" })).toContainText(
    "Nothing was changed.",
  );
  await expect(teamRow(dialog)).toHaveCount(0);
  await expect(dialog.getByRole("list", { name: "Selected people" })).toContainText(team);
  expect(await page.evaluate(() => sessionStorage.getItem("changed-access"))).toBeNull();
  await page.evaluate(() => sessionStorage.removeItem("block-check"));
  await button(dialog, "Share").click();
  await expect(box(dialog, `Role for ${team}`)).toContainText("Viewer");
});

test("a failed group removal names the document, survives reload, and waits for Retry", async ({
  page,
}) => {
  await simulateRefusal(page);
  await add(page);
  let dialog = await share(page);
  await grantTeam(dialog);
  await page.evaluate(() => sessionStorage.setItem("deny-document", "1"));
  await button(teamRow(dialog), "Remove group access").click();
  await expect(dialog.getByText(/Garden team may still have access/)).toBeVisible();
  await expect(dialog.getByText(title, { exact: true })).toHaveCount(2);
  await page.evaluate(() => sessionStorage.removeItem("deny-document"));
  await done(dialog);
  await page.reload();
  dialog = await share(page);
  await expect(dialog.getByText(/may still have access to the following documents/)).toBeVisible();
  await button(dialog, "Retry documents").press("Enter");
  await expect(button(dialog, "Retry documents")).toHaveCount(0);
  await done(dialog);
  const doc = await share(page, title);
  await box(doc, "Add people").fill(team);
  await expect(doc.getByRole("option", { name: /Garden team/ })).toBeVisible();
  await expect(teamRow(doc)).toHaveCount(0);
});

test("a failed public link withdrawal reports continuing access and can be verified again", async ({
  page,
}) => {
  await simulateRefusal(page);
  await add(page);
  const dialog = await share(page);
  await link(dialog);
  await page.evaluate(() => sessionStorage.setItem("deny-document", "1"));
  await choose(dialog, "General access", "Restricted");
  await expect(dialog.getByText(/Anyone with the link may still have access/)).toBeVisible();
  await expect(dialog.getByText(title, { exact: true })).toHaveCount(2);
  await expect(box(dialog, "General access")).toContainText("Restricted");
  await page.evaluate(() => sessionStorage.removeItem("deny-document"));
  await button(dialog, "Retry documents").click();
  await expect(button(dialog, "Retry documents")).toHaveCount(0);
  await done(dialog);
  await expect(box(await share(page, title), "General access")).toContainText("Restricted");
});

test("unreadable groups are explained and never offered as individual accounts", async ({
  page,
}) => {
  await simulateRefusal(page, true);
  const dialog = await share(page);
  await expect(dialog.getByText(/Couldn't read groups or their access/)).toBeVisible();
  await box(dialog, "Add people").fill(team);
  await expect(dialog.getByRole("option", { name: /Garden team/ })).toHaveCount(0);
  await expect(box(dialog, "Add people")).toHaveValue(team);
  await page.evaluate(() => sessionStorage.setItem("allow-groups", "1"));
  await button(dialog, "Check groups again").press("Enter");
  await expect(dialog.getByText(/Couldn't read groups or their access/)).toHaveCount(0);
  await expect(box(dialog, "Add people")).toHaveValue(team);
  await expect(box(dialog, "Add people")).toBeFocused();
  await expect(dialog.getByRole("option", { name: /Garden team/ })).toBeVisible();
  await expect(teamRow(dialog)).toHaveCount(0);
});
