// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, type Page } from "@playwright/test";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { axes, cells, sheetStates } from "../../src/apps/sheets/lib/collaboration/model";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { decodeRef, encodeRef } from "../../src/lib/refs";
import { accessible, openMenu, test, waitForEngine } from "./fixtures";

test("a list load error retries without losing saved spreadsheets", async ({ page }, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.evaluate(
    (root) => sessionStorage.setItem("sheets-fail-resource", `${root}sheets/`),
    DEMO_ROOT,
  );
  await page.goto("/sheets");
  await expect(page.locator('[role="alert"][data-category]')).toContainText(
    "Couldn't load your spreadsheets",
  );
  await accessible(page, info, "list-error");
  await page.evaluate(() => sessionStorage.removeItem("sheets-fail-resource"));
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Untitled spreadsheet/ })).toBeVisible();
});

test("an editor load error retries and a missing workbook has a way back", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await page.evaluate(
    (url) => sessionStorage.setItem("sheets-fail-resource", `${url}workbook.json`),
    container,
  );
  await page.reload();
  await expect(page.locator('[role="alert"][data-category]')).toContainText(
    "Couldn't open this spreadsheet",
  );
  await accessible(page, info, "editor-error");
  await page.evaluate(() => sessionStorage.removeItem("sheets-fail-resource"));
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await waitForEngine(page);
  await page.goto(`/sheets/s/${encodeRef(`${DEMO_ROOT}sheets/missing/`)}`);
  await expect(page.locator('[data-category="not-found"]')).toBeVisible();
  await accessible(page, info, "missing-workbook");
  await page.getByRole("link", { name: "Back to spreadsheets", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Spreadsheets", exact: true })).toBeVisible();
});

test("view-only access disables mutations and still permits downloading", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  await expect(
    page.getByRole("status").filter({ hasText: "View only. Your account can read" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeDisabled();
  const before = await page.evaluate(() => window.__sheetsEngine?.exportCsv());
  const canvas = page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Blocked edit");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.__sheetsEngine?.exportCsv())).toBe(before);
  // Univer's own "range is protected" popover (third-party, outside the grid) is dismissed first.
  await page.keyboard.press("Escape");
  await accessible(page, info, "view-only-editor");
  await openMenu(page, "File");
  await expect(page.getByRole("menuitem", { name: "Import CSV", exact: true })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeDisabled();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download current sheet as CSV", exact: true }).click();
  expect((await downloading).suggestedFilename()).toMatch(/\.csv$/);
});

test("offline edits explain their status and save on reconnection", async ({ page }, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.evaluate(() => {
    sessionStorage.setItem("sheets-offline", "1");
    dispatchEvent(new Event("offline"));
  });
  await expect(
    page.getByText("You're offline. Reconnect to load or share spreadsheets.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeDisabled();
  const canvas = page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Offline draft");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Offline. Changes will save when you reconnect", { exact: true }),
  ).toBeVisible();
  await accessible(page, info, "offline-editor");
  await page.evaluate(() => {
    sessionStorage.removeItem("sheets-offline");
    dispatchEvent(new Event("online"));
  });
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe("Offline draft\r\n");
});

test("a refused edit stops writing and can be kept in a separate copy", async ({ page }, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const original = page.url();
  const container = decodeRef(new URL(original).pathname.split("/").at(-1) as string);
  await page.evaluate(
    (url) => sessionStorage.setItem("sheets-refused-log", `${url}collab/`),
    container,
  );
  const canvas = page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Keep this draft");
  await page.keyboard.press("Enter");
  const copy = page.getByRole("button", { name: "Keep my changes as a copy" });
  await expect(copy).toBeVisible({ timeout: 15000 });
  await waitForEngine(page, false);
  await expect(page.getByRole("alert").filter({ hasText: "latest changes" })).toBeVisible();
  await accessible(page, info, "edit-access-changed");
  await page.evaluate(() => {
    dispatchEvent(new Event("online"));
    dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await copy.click();
  await expect(page).not.toHaveURL(original);
  await waitForEngine(page);
  await page.reload();
  await waitForEngine(page);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv().trim()))
    .toBe("Keep this draft");
  expect(await page.evaluate(() => sessionStorage.getItem("sheets-refusals"))).toBe("1");
});

test("a copy keeps the cells on an imported sheet when writing is refused", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const original = page.url();
  const container = decodeRef(new URL(original).pathname.split("/").at(-1) as string);
  const csv = "Item,Amount\r\nTea,42\r\n";
  const result = await page.evaluate(
    ({ container, csv }) => {
      sessionStorage.setItem("sheets-refused-log", `${container}collab/`);
      return window.__sheetsEngine?.importCsv(csv, { mode: "new-sheet", name: "Receipts" });
    },
    { container, csv },
  );
  expect(result?.status).toBe("imported");
  await waitForEngine(page, false);
  await page.getByRole("button", { name: "Keep my changes as a copy" }).click();
  await expect(page).not.toHaveURL(original);
  await waitForEngine(page);
  await page.reload();
  await waitForEngine(page);
  const sheets = await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    if (!engine) throw new Error("Expected the saved copy");
    return (engine.snapshot().sheetOrder as string[]).map((id) => engine.exportCsv(id));
  });
  expect(sheets).toHaveLength(2);
  expect(sheets[1]).toBe(csv);
});

test("a copy keeps an uploaded tab when its layout still needs saving after reload", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const original = page.url();
  const container = decodeRef(new URL(original).pathname.split("/").at(-1) as string);
  const csv = "Item,Amount\r\nTea,42\r\n";
  const result = await page.evaluate(
    ({ container, csv }) => {
      sessionStorage.setItem("sheets-refused-log", `${container}workbook.json`);
      return window.__sheetsEngine?.importCsv(csv, { mode: "new-sheet", name: "Receipts" });
    },
    { container, csv },
  );
  expect(result?.status).toBe("imported");
  await waitForEngine(page, false);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  const keep = page.getByRole("button", { name: "Keep my changes as a copy" });
  await expect(keep).toBeVisible();
  const imported = await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    if (!engine) throw new Error("Expected a spreadsheet");
    return (engine.snapshot().sheetOrder as string[])[1];
  });
  expect(imported).toBeTruthy();
  await page
    .getByTestId("univer-container")
    .getByText("Recovered sheet 1", { exact: true })
    .click();
  await expect.poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv())).toBe(csv);
  await accessible(page, info, "recovery-import");
  await keep.click();
  await expect(page).not.toHaveURL(original);
  await waitForEngine(page);
  await page.reload();
  await waitForEngine(page);
  expect(await page.evaluate((id) => window.__sheetsEngine?.exportCsv(id), imported)).toBe(csv);
});

async function refusedDraft(page: Page) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  const log = await page.evaluate((url) => {
    const log = `${url}collab/${window.__sheetsEngine?.snapshot().id}/`;
    sessionStorage.setItem("sheets-refused-log", log);
    return log;
  }, container);
  await page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first()
    .click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Words kept here");
  await page.keyboard.press("Enter");
  await waitForEngine(page, false);
  return { container, log };
}

test("a private copy lists the device value alongside a concurrent edit", async ({
  page,
}, info) => {
  const { container, log } = await refusedDraft(page);
  const seed = await page.evaluate(async (log) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Expected demo storage");
    return [...new Uint8Array(await (await pod.fetch(`${log}seed`)).arrayBuffer())];
  }, log);
  const other = new Doc();
  applyUpdate(other, new Uint8Array(seed));
  const [state] = sheetStates(other).values();
  if (!state) throw new Error("Expected a sheet");
  other.clientID = 0xffffffff;
  const { rowIds, colIds } = axes(state);
  cells(state).set(`${rowIds[0]}|${colIds[0]}`, { v: "Other edit", t: 1 });
  const data = [...encodeStateAsUpdate(other)];
  other.destroy();
  await page.evaluate(
    async ({ container, log, data }) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Expected demo storage");
      sessionStorage.removeItem("sheets-refused-log");
      sessionStorage.setItem("sheets-read-only", container);
      const response = await pod.fetch(`${log}another-edit`, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
        body: new Uint8Array(data),
      });
      if (!response.ok) throw new Error("Expected a concurrent edit");
    },
    { container, log, data },
  );
  const original = page.url();
  await page.reload();
  await waitForEngine(page, false);
  await page.getByRole("button", { name: "Keep my changes as a copy" }).click();
  await expect(page).not.toHaveURL(original);
  await waitForEngine(page);
  await page.reload();
  await waitForEngine(page);
  const sheets = await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    if (!engine) throw new Error("Expected the private copy");
    return (engine.snapshot().sheetOrder as string[]).map((id) => engine.exportCsv(id));
  });
  expect(sheets[0]).toContain("A1,Words kept here");
  expect(sheets[1]).toContain("Other edit");
  await accessible(page, info, "recovery-differences");
});

test("earlier cells stay readable separately from the restored spreadsheet", async ({
  page,
}, info) => {
  const { container } = await refusedDraft(page);
  await page.evaluate(async (url) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Expected demo storage");
    const file = `${url}workbook.json`;
    const snapshot = await (await pod.fetch(file)).json();
    const response = await pod.fetch(file, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...snapshot, id: crypto.randomUUID() }),
    });
    if (!response.ok) throw new Error("Expected the restored spreadsheet");
  }, container);
  await page.reload();
  await waitForEngine(page);
  const view = page.getByRole("button", { name: "View earlier copy" });
  await expect(view).toBeVisible();
  await accessible(page, info, "recovery-notice");
  await view.focus();
  await page.keyboard.press("Enter");
  const earlier = page.getByRole("textbox", { name: "Earlier cells" });
  await expect(earlier).toHaveValue(/A1\s+Words kept here/);
  await expect(earlier).toHaveAttribute("readonly");
  await accessible(page, info, "recovery-cells");
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();
  expect(await page.evaluate(() => window.__sheetsEngine?.exportCsv())).not.toContain(
    "Words kept here",
  );
});

test("a refused list only reads again on request and shows no old titles", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.goto("/sheets");
  const title = page.getByRole("link", { name: /^Untitled spreadsheet/ });
  await expect(title).toBeVisible();
  await page.evaluate(
    (root) => sessionStorage.setItem("sheets-refused-list", `${root}sheets/`),
    DEMO_ROOT,
  );
  await page.reload();
  await expect(page.locator('[role="alert"][data-category="forbidden"]')).toBeVisible();
  await expect(title).toHaveCount(0);
  await accessible(page, info, "list-access-changed");
  expect(await page.evaluate(() => sessionStorage.getItem("sheets-refusals"))).toBe("1");
  await page.evaluate(() => sessionStorage.removeItem("sheets-refused-list"));
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(title).toBeVisible();
});
