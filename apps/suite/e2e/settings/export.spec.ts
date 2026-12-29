// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { seedDemoSession } from "../demo-session";

const start = (page: Page) => page.getByRole("button", { name: "Start export", exact: true });

async function openExport(page: Page) {
  await seedDemoSession(page);
  await page.goto("/settings/storage");
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections", exact: true })
    .filter({ visible: true })
    .getByRole("link", { name: "Export", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Download your data" })).toBeVisible();
  await expect(start(page)).toBeEnabled({ timeout: 60000 });
}

/** The ZIP opens in an ordinary unzip tool and holds the pod, its access rules and a manifest. */
function readable(zip: Uint8Array) {
  const files = unzipSync(zip);
  expect(files["pod/profile/card"]).toBeDefined();
  expect(strFromU8(files["pod/profile/card"] as Uint8Array)).toContain("Alice Wilder");
  expect(files["pod/.acl"]).toBeDefined();
  const manifest = JSON.parse(strFromU8(files["export-manifest.json"] as Uint8Array));
  expect(manifest.entries.length).toBeGreaterThan(10);
  expect(
    manifest.entries.some(
      (entry: { path: string; kind: string }) => entry.path === "pod/.acl" && entry.kind === "acl",
    ),
  ).toBe(true);
}

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("Settings exports the demo pod as a readable ZIP", async ({ page }) => {
  // Browsers that can't write to a chosen file (Firefox, Safari) offer the ZIP as a download.
  await page.addInitScript(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  await openExport(page);
  await start(page).click();
  const downloadLink = page.getByRole("link", { name: "Download ZIP" });
  await expect(downloadLink).toBeVisible({ timeout: 60000 });
  const downloading = page.waitForEvent("download");
  await downloadLink.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^pod-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const path = await download.path();
  expect(path).not.toBeNull();
  readable(new Uint8Array(await readFile(path as string)));
  expect(await fits(page)).toBe(true);
});

test("Settings writes the export to the file chosen in the browser's save window", async ({
  page,
}) => {
  // A test can't answer the save window, so the first one is closed and the second gives a real
  // file of the browser's own storage.
  await page.addInitScript(() => {
    let asked = 0;
    Object.assign(window, {
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
        asked += 1;
        if (asked === 1) throw new DOMException("closed", "AbortError");
        const folder = await navigator.storage.getDirectory();
        document.documentElement.dataset.exported = suggestedName;
        return folder.getFileHandle(suggestedName, { create: true });
      },
    });
  });
  await openExport(page);
  await start(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "No file was selected." })).toBeVisible();
  await start(page).click();
  await expect(page.getByText(/^Export saved\./)).toBeVisible({ timeout: 60000 });
  const [name, encoded] = await page.evaluate(async () => {
    const name = document.documentElement.dataset.exported ?? "";
    const folder = await navigator.storage.getDirectory();
    const file = await (await folder.getFileHandle(name)).getFile();
    let binary = "";
    for (const byte of new Uint8Array(await file.arrayBuffer()))
      binary += String.fromCharCode(byte);
    return [name, btoa(binary)] as const;
  });
  expect(name).toMatch(/^pod-export-\d{4}-\d{2}-\d{2}\.zip$/);
  readable(new Uint8Array(Buffer.from(encoded, "base64")));
  expect(await fits(page)).toBe(true);
});
