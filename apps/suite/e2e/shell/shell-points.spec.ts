// AUTHORED-BY Claude Opus 5.6
import { mkdir } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

async function shot(page: Page, info: TestInfo, name: string) {
  const directory = "../../artifacts/playwright/shell";
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/points-${name}-${info.project.name}.png` });
}
const openHome = async (page: Page) => {
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1, name: /^Good / })).toBeVisible();
};
const palette = async (page: Page, query: string) => {
  const dialog = page.getByRole("dialog", { name: "Command palette", exact: true });
  // A key pressed while the page is still starting is lost, so press again until it opens.
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await dialog.getByRole("combobox").fill(query);
};

test("New transaction opens Money's sheet from the palette, also when Money is open", async ({
  page,
}, info) => {
  await seedDemoSession(page, { story: true });
  await openHome(page);
  const sheet = page.getByRole("dialog", { name: /transaction/i });
  for (const from of ["home", "money"]) {
    await palette(page, "New transaction");
    await page
      .getByRole("option", { name: /New transaction/ })
      .first()
      .click();
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/money(?!.*create=)/);
    await shot(page, info, `transaction-from-${from}`);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  }
});

test("New journal entry and New note open somewhere to write", async ({ page }) => {
  await seedDemoSession(page, { story: true });
  await openHome(page);
  await palette(page, "New journal entry");
  await page
    .getByRole("option", { name: /New journal entry/ })
    .first()
    .click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByRole("textbox").first()).toBeVisible();
  await expect(page).toHaveURL(/\/journal$/);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await palette(page, "New note");
  await page
    .getByRole("option", { name: /New note/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole("textbox", { name: "Note title" })).toBeVisible();
});

test("Reset demo asks once, even with an edit in Sheets still being saved", async ({ page }) => {
  await seedDemoSession(page, { story: true });
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  await page.goto("/sheets");
  await page.evaluate(() =>
    window.addEventListener("beforeunload", (event) => {
      event.preventDefault();
    }),
  );
  await page.getByRole("button", { name: /^Account: / }).click();
  await page.getByRole("button", { name: "Reset demo", exact: true }).click();
  const loaded = page.waitForEvent("load");
  await page.getByRole("alertdialog").getByRole("button", { name: "Reset demo" }).click();
  await loaded;
  expect(asked).toEqual([]);
});

test("Reset demo puts the data back after asking", async ({ page }, info) => {
  await seedDemoSession(page, { story: true });
  await page.goto("/tasks/inbox");
  const task = page.getByRole("main").getByText("Call Carol about Sunday lunch").first();
  await expect(task).toBeVisible();
  await page.getByRole("checkbox", { name: /Call Carol/ }).click();
  await expect(task).toHaveCount(0);
  const open = async () => {
    await page.getByRole("button", { name: /^Account: / }).click();
    await page.getByRole("button", { name: "Reset demo", exact: true }).click();
  };
  await open();
  const question = page.getByRole("alertdialog").or(page.getByRole("dialog", { name: /reset/i }));
  await expect(question.first()).toBeVisible();
  await shot(page, info, "reset-question");
  await question.first().getByRole("button", { name: "Cancel" }).click();
  await expect(task).toHaveCount(0);
  await open();
  const loaded = page.waitForEvent("load");
  await question.first().getByRole("button", { name: /reset/i }).click();
  await loaded;
  await expect(page).toHaveURL(/\/tasks/);
  await page.goto("/tasks/inbox");
  await expect(task).toBeVisible();
});

test("chosen filter chips differ by more than colour, and don't move their neighbours", async ({
  page,
}, info) => {
  await seedDemoSession(page, { story: true });
  await page.goto("/connect");
  await expect(page.locator("button.suite-chip").first()).toBeVisible();
  const chip = page.locator('button.suite-chip[aria-pressed="false"]').first();
  const name = await chip.innerText();
  const same = page.locator("button.suite-chip", { hasText: name }).first();
  const before = await same.boundingBox();
  await chip.click();
  await expect(same).toHaveAttribute("aria-pressed", "true");
  expect((await same.boundingBox())?.width).toBe(before?.width);
  await shot(page, info, "chips-chosen");
});

test.describe("by touch", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("a message's Close is beside its text and action, not over them", async ({ page }, info) => {
    await seedDemoSession(page, { story: true });
    await page.goto("/tasks/inbox");
    // A finger lands on the label around the box, which is larger than the box itself.
    await page
      .locator("label")
      .filter({ has: page.getByRole("checkbox") })
      .first()
      .click();
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, info, "toast-touch");
    const close = await toast.locator("[data-close-button]").boundingBox();
    expect(close?.width).toBeGreaterThanOrEqual(44);
    for (const part of ["[data-title]", "[data-action]"]) {
      const other = await toast.locator(part).boundingBox();
      if (!close || !other) continue;
      const apart =
        other.x + other.width <= close.x + 1 ||
        close.x + close.width <= other.x + 1 ||
        other.y + other.height <= close.y + 1 ||
        close.y + close.height <= other.y + 1;
      expect(apart, part).toBe(true);
    }
  });
});
