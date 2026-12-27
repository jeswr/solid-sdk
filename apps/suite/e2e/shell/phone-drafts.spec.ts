// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { card, noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true });
test.beforeEach(({ page }) => seedDemoSession(page));

for (const action of ["Back", "Close"]) {
  test(`Notes shows Saving on ${action} while the list and the new note wait`, async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("notes-released")) return;
      const ready = new Promise<void>((resolve) =>
        addEventListener("resume-notes", () => resolve(), { once: true }),
      );
      let pod: typeof window.__suiteDemoPod;
      Object.defineProperty(window, "__suiteDemoPod", {
        configurable: true,
        get: () => pod,
        set: (value: NonNullable<typeof pod>) => {
          const send = value.fetch;
          const fetch: typeof send = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            if (url.includes("/notes/")) await ready;
            return send(input, init);
          };
          pod = Object.assign(value, { fetch });
        },
      });
    });
    await page.goto("/notes");
    await page.getByRole("textbox", { name: "Take a note", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note title" }).fill("After the rain");
    const words = page.getByRole("textbox", { name: "Note text" });
    await words.fill("Pick up wellies");
    await expect.poll(() => page.evaluate(() => history.state?.suiteLayer?.depth)).toBe(1);
    if (action === "Back") await page.goBack();
    else await page.getByRole("button", { name: "Close", exact: true }).tap();
    const status = page.locator(".notes-capture-footer").getByRole("status");
    await expect(status).toHaveText("Saving…");
    await expect(status).toBeInViewport();
    await expect(words).toHaveValue("Pick up wellies");
    await noSidewaysScroll(page, "Saving a new note");
    await page.evaluate(() => {
      sessionStorage.setItem("notes-released", "1");
      dispatchEvent(new Event("resume-notes"));
    });
    await expect(status).toHaveCount(0);
    await expect(card(page, "After the rain")).toHaveAttribute("aria-busy", "false");
    await historySettled(page);
    await page.reload();
    await expect(card(page, "After the rain")).toContainText("Pick up wellies");
  });
}

test("Back keeps the bookmark draft until Save, then edits, finds, deletes and undoes", async ({
  page,
}) => {
  await page.goto("/home");
  await page.getByRole("button", { name: "More apps", exact: true }).tap();
  const launcher = page.getByRole("dialog", { name: "Apps", exact: true });
  await launcher.getByRole("link", { name: "Bookmarks", exact: true }).tap();
  await expect(launcher).toBeHidden();
  const input = page.getByLabel("Link to save", { exact: true });
  const draft = "example.org/weekend-picnic #out";
  await input.fill(draft);
  await historySettled(page);
  const questions: string[] = [];
  page.on("dialog", async (dialog) => {
    questions.push(dialog.type());
    await dialog.accept();
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
  await page.goForward();
  await expect(input).toHaveValue(draft);
  expect(questions).toEqual([]);
  const title = "Weekend picnic";
  const saved = page.getByRole("link", { name: title, exact: true });
  await expect(saved).toHaveCount(0);
  await input.fill(`${draft}doors`);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(saved).toBeVisible();
  await page.getByRole("button", { name: "Add details", exact: true }).tap();
  const editor = page.getByRole("dialog", { name: "Edit bookmark" });
  await editor.getByLabel("Notes", { exact: true }).fill("Remember the folding chairs");
  await editor.getByRole("button", { name: "Save changes" }).tap();
  await expect(editor).toBeHidden();
  await expect(page.locator(".bkm-save-status")).toHaveText("");
  await historySettled(page);
  await page.reload();
  await expect(input).toHaveValue("");
  await searchFor(page, "Search bookmarks", "folding chairs");
  await expect(saved).toHaveCount(1);
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await page.getByRole("button", { name: `Actions for ${title}` }).tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  await expect(saved).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect(saved).toContainText(title);
  await noSidewaysScroll(page, "Restored bookmark");
});
