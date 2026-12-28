// AUTHORED-BY Codex GPT-6
import { randomUUID } from "node:crypto";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { buildPhoto, parsePhoto } from "@jeswr/solid-photos";
import { insertPatch } from "../../src/apps/drive/lib/model/patch";
import { accountAuth, expect, test } from "./fixtures";

test.beforeAll(async ({ request }) => {
  // Compile this route before sign-in. A cold dev compile can reload the active page.
  expect((await request.get("/drive/trash")).status()).toBe(200);
});

test("Drive keeps a photo's separate description through Rename, Trash and Restore", async ({
  page,
}) => {
  const id = randomUUID();
  const name = `coast-${id}.png`;
  const renamed = `shore-${id}.png`;
  const title = "The lighthouse at dusk";
  const auth = await accountAuth("alice");
  const row = (name: string) => page.locator(`tr[data-url$="/${name}"]`);
  const read = async (url: string) => {
    const { dataset } = await fetchRdf(`${url}.meta`, { fetch: auth.fetch });
    return parsePhoto(url, dataset);
  };
  try {
    await page.goto("/drive");
    await expect(page.getByRole("heading", { level: 1, name: "My Drive" })).toBeVisible();
    await expect(
      page
        .getByRole("grid", { name: "My Drive" })
        .or(page.getByRole("heading", { name: "Your Drive is empty" })),
    ).toBeVisible();
    const bytes = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(2, 2);
      const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
      context.fillStyle = "seagreen";
      context.fillRect(0, 0, 2, 2);
      return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
    });
    await page.getByTestId("drive-upload-input").setInputFiles({
      name,
      mimeType: "image/png",
      buffer: Buffer.from(bytes),
    });
    await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
    await expect(row(name)).toBeVisible();
    const original = (await row(name).getAttribute("data-url")) as string;
    const description = buildPhoto(original, {
      name: title,
      contentUrl: original,
      keywords: ["harbour"],
      exif: {},
    });
    const metadata = `${original}.meta`;
    const current = await fetchRdf(metadata, { fetch: auth.fetch });
    const attached = await auth.fetch(metadata, {
      method: "PATCH",
      headers: { "Content-Type": "text/n3" },
      body: await insertPatch([...current.dataset], [...description]),
    });
    expect(
      attached.ok,
      `Writing the initial photo description returned HTTP ${attached.status}`,
    ).toBe(true);
    expect(await read(original)).toMatchObject({ name: title, contentUrl: original });
    await page.reload();
    await row(name).focus();
    await page.keyboard.press("F2");
    const field = page.getByRole("textbox", { name: /^(?:New name for .+|Name)$/ });
    await field.fill(renamed);
    await field.press("Enter");
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: `Renamed to ${renamed}` }),
    ).toBeVisible();
    await expect(row(renamed)).toBeVisible();
    const target = new URL(renamed, original).href;
    await expect
      .poll(async () => (await auth.fetch(original, { method: "HEAD" })).status)
      .toBe(404);
    expect(await read(target)).toMatchObject({
      name: title,
      contentUrl: target,
      keywords: ["harbour"],
    });
    // On a phone entering selection mode moves focus to its toolbar.
    // Send the shortcut to the selected row, even after the grid refreshes.
    if ((await row(renamed).getAttribute("aria-selected")) !== "true")
      await row(renamed).press("Space");
    await expect(row(renamed)).toHaveAttribute("aria-selected", "true");
    await row(renamed).press("Delete");
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: `Deleted '${renamed}'` }),
    ).toBeVisible();
    await page.goto("/drive/trash");
    const restore = page.getByRole("button", { name: `Restore: ${renamed}`, exact: true });
    await expect(restore).toBeVisible();
    const trash = (await page
      .locator("tr[data-url]")
      .filter({ has: restore })
      .getAttribute("data-url")) as string;
    expect(await read(trash)).toMatchObject({ name: title, contentUrl: trash });
    expect((await auth.fetch(target, { method: "HEAD" })).status).toBe(404);
    await restore.click();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: `Restored ${renamed}` }),
    ).toBeVisible();
    expect(await read(target)).toMatchObject({
      name: title,
      contentUrl: target,
      keywords: ["harbour"],
    });
    expect([...new Uint8Array(await (await auth.fetch(target)).arrayBuffer())]).toEqual(bytes);
    expect((await auth.fetch(trash, { method: "HEAD" })).status).toBe(404);
  } finally {
    await auth.logout();
  }
});
