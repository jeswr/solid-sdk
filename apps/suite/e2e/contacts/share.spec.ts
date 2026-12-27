// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import decodeQR from "qr/decode.js";
import { DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { accessible, contactRow, openContacts, openSidebar, test } from "./helpers";

const width = (page: Page) => page.viewportSize()?.width ?? 1280;

/** What a phone's camera reads from the code on the screen. */
async function scan(code: Locator): Promise<string> {
  const { size, path } = await code.evaluate((svg) => ({
    size: Number(svg.getAttribute("viewBox")?.split(" ")[2]),
    path: svg.querySelector("path")?.getAttribute("d") ?? "",
  }));
  const scale = 8;
  const side = size * scale;
  const data = new Uint8Array(side * side * 4).fill(255);
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g))
    for (let row = Number(y) * scale; row < (Number(y) + 1) * scale; row++) {
      const start = (row * side + Number(x) * scale) * 4;
      data.fill(0, start, start + scale * 4);
    }
  return decodeQR({ width: side, height: side, data });
}

async function shareBob(page: Page) {
  await openContacts(page);
  await contactRow(page, "Bob Meadow").press("Enter");
  await page
    .getByRole("region", { name: "Contact details", exact: true })
    .getByRole("button", { name: "More for Bob Meadow", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
  return page.getByRole("dialog", { name: "Share Bob Meadow", exact: true });
}

test("a contact is shared as a code and a file, with only what is ticked", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(navigator, {
      canShare: () => true,
      share: async ({ files, title }: { files: File[]; title: string }) => {
        const text = await files[0]?.text();
        Object.assign(window, { shared: { title, name: files[0]?.name, text } });
      },
    });
  });
  const dialog = await shareBob(page);
  const code = dialog.getByRole("img", { name: "QR code with the details of Bob Meadow" });
  const email = dialog.getByRole("checkbox", { name: /^bob\.meadow@example\.org/ });
  await expect(email).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /Solid account$/ })).toBeChecked();
  // What someone keeps about Bob is not Bob's to pass on.
  await expect(dialog.getByText(/community garden/)).toHaveCount(0);
  const text = await scan(code);
  expect(text).toContain("VERSION:3.0\r\nFN:Bob Meadow\r\nN:Meadow;Bob;;;");
  expect(text).toContain("bob.meadow@example.org");
  expect(text).toContain("URL;TYPE=webid:https://bob.demo.pod/profile/card#me");
  expect(text).not.toMatch(/NOTE|CATEGORIES|PHOTO/);
  await accessible(page);

  await email.click();
  await expect(email).not.toBeChecked();
  expect(await scan(code)).not.toContain("bob.meadow@example.org");

  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  const shared = await page.waitForFunction(
    () => (window as unknown as { shared?: Record<string, string> }).shared,
  );
  const sent = (await shared.jsonValue()) as Record<string, string>;
  expect([sent.title, sent.name]).toEqual(["Bob Meadow", "contact.vcf"]);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save file", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("contact.vcf");
  for (const saved of [sent.text, await readFile(await file.path(), "utf8")]) {
    expect(saved).toContain("FN:Bob Meadow");
    expect(saved).toContain("bob.demo.pod");
    expect(saved).not.toMatch(/bob\.meadow@example\.org|community garden|CATEGORIES/);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "More for Bob Meadow" })).toBeFocused();
});

test("the code comes first and fits the screen, and everything is a finger wide", async ({
  page,
}) => {
  const dialog = await shareBob(page);
  const code = dialog.getByRole("img", { name: /^QR code/ });
  const screen = page.viewportSize() ?? { width: 1280, height: 720 };
  const drawn = await code.boundingBox();
  if (!drawn) throw new Error("The code isn't shown");
  expect(drawn.width).toBeGreaterThanOrEqual(240);
  expect(drawn.y).toBeGreaterThanOrEqual(0);
  expect(drawn.y + drawn.height).toBeLessThanOrEqual(screen.height);
  const first = await dialog.getByRole("checkbox").first().boundingBox();
  if (width(page) < 640) expect(first?.y).toBeGreaterThan(drawn.y + drawn.height);
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
    "the dialog scrolls sideways",
  ).toBeLessThanOrEqual(0);
  for (const target of await dialog.locator("label").all())
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const save = dialog.getByRole("button", { name: "Save file", exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  expect((await save.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

test("your own code comes from your profile, then from your own card", async ({ page }) => {
  await openContacts(page);
  const open = async () => {
    await (await openSidebar(page))
      .getByRole("button", { name: "My QR code", exact: true })
      .click();
    return page.getByRole("dialog", { name: "My QR code", exact: true });
  };
  const dialog = await open();
  const code = dialog.getByRole("img", { name: "QR code with your details", exact: true });
  await expect(dialog.getByText("Your details, from your Solid profile.")).toBeVisible();
  const text = await scan(code);
  expect(text).toContain("FN:Alice Wilder");
  expect(text).toContain("ORG:Northbank Studio");
  const account = /URL;TYPE=webid:(.+)\r\n/.exec(text)?.[1] as string;
  expect(account).toMatch(/^https:/);
  await dialog.getByRole("checkbox", { name: /Northbank Studio/ }).click();
  await expect.poll(() => scan(code)).not.toContain("Northbank");
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.goto("/contacts/new");
  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  await box("Full name").fill("Alice W");
  await box("Phone 1").fill("+1 202 555 0147");
  await box("Solid account").fill(account);
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Alice W", exact: true })).toBeVisible();
  await page.goto("/contacts");
  await expect(contactRow(page, "Alice W")).toBeVisible();
  await open();
  await expect(dialog.getByText("Your details, from your own card in Contacts.")).toBeVisible();
  expect(await scan(code)).toContain("+12025550147");
});

test("My QR code waits for a choice between two cards for the same account", async ({ page }) => {
  await openContacts(page);
  for (const email of ["home@example.org", "work@example.org"]) {
    await page.goto("/contacts/new");
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Alice W");
    await page.getByRole("textbox", { name: "Solid account", exact: true }).fill(DEMO_WEBID);
    await page.getByRole("textbox", { name: "Email 1", exact: true }).fill(email);
    await page.getByRole("button", { name: "Save contact", exact: true }).click();
    const detail = page.getByRole("region", { name: "Contact details", exact: true });
    await expect(detail.getByRole("link", { name: `Email Alice W: ${email}` })).toBeVisible();
  }
  await page.goto("/contacts");
  await expect(contactRow(page, "Alice W")).toHaveCount(2);
  await (await openSidebar(page)).getByRole("button", { name: "My QR code", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "My QR code", exact: true });
  const code = dialog.getByRole("img", { name: "QR code with your details", exact: true });
  await expect(dialog.getByText("Which card do you want to share?")).toBeVisible();
  await expect(code).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /home@example\.org/ })).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: /work@example\.org/ }).click();
  const text = await scan(code);
  expect(text).toContain("work@example.org");
  expect(text).not.toContain("home@example.org");
});

test("unticking an email used as the name pauses sharing until the name changes", async ({
  page,
}) => {
  const email = "private@example.org";
  await page.goto(`/contacts/new?name=${email}&email=${email}`);
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await page
    .getByRole("region", { name: "Contact details", exact: true })
    .getByRole("button", { name: `More for ${email}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Share ${email}`, exact: true });
  const code = dialog.getByRole("img", { name: /^QR code/ });
  const save = dialog.getByRole("button", { name: "Save file", exact: true });
  expect(await scan(code)).toContain(email);
  await dialog.getByRole("checkbox", { name: /private@example\.org/ }).uncheck();
  await expect(code).toHaveCount(0);
  await expect(save).toBeDisabled();
  const name = dialog.getByRole("textbox", { name: "Name to share" });
  await name.fill(email.toUpperCase());
  await expect(save).toBeDisabled();
  await accessible(page);
  await name.fill("Alex West");
  await expect(code).toHaveAccessibleName("QR code with the details of Alex West");
  const download = page.waitForEvent("download");
  await save.click();
  for (const text of [await scan(code), await readFile(await (await download).path(), "utf8")]) {
    expect(text).toContain("FN:Alex West");
    expect(text).not.toContain(email);
  }
});
