// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { checkLargeWarning, collectionDemo, refuse, shareWithCarol } from "./collection-helpers";

test.beforeEach(({ page }) => collectionDemo(page));

test("putting several titles on a shared list asks before showing them to anyone else", async ({
  page,
}) => {
  test.slow();
  await page.goto("/media/lists");
  await page
    .getByRole("main")
    .getByRole("link", { name: /To watch with Bob/ })
    .click();
  await shareWithCarol(page, "Share list");
  await page.goto("/media");
  await page.getByRole("button", { name: "Select several" }).click();
  for (const name of ["Paper Moons", "Tessellate"])
    await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Add to list", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add to a list" });
  const list = picker.getByRole("button", { name: /To watch with Bob/ });
  await expect(list).toContainText("Shared");
  await refuse(page, "GET /media/shared/");
  await list.click();
  await expect(picker.getByRole("alert")).toContainText("check who");
  await refuse(page);
  await list.click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("To watch with Bob");
  await expect(question).toContainText("reviews");
  await expect(question).toContainText("carol.demo.pod");
  await checkLargeWarning(page);
  await question.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(list).toBeFocused();
  await expect(list).toHaveAttribute("aria-pressed", "false");
  await list.click();
  const agree = question.getByRole("button", { name: "Add and share" });
  await expect(agree).toBeVisible();
  await refuse(page, "GET /media/shared/");
  await agree.click();
  await expect(picker.getByRole("alert")).toContainText("Nothing was added");
  await expect(list).toHaveAttribute("aria-pressed", "false");
  await refuse(page, "PUT /media/lists/");
  await list.click();
  await agree.click();
  await expect(picker.getByRole("alert")).toBeVisible();
  await expect(list).toHaveAttribute("aria-pressed", "false");
  await refuse(page);
  await list.click();
  await agree.click();
  await expect(picker.getByText("Added 2 titles to 'To watch with Bob'")).toBeVisible();
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Done" }).click();

  await page.goto("/media/lists");
  await page
    .getByRole("main")
    .getByRole("link", { name: /To watch with Bob/ })
    .click();
  const titles = page.getByRole("list", { name: "To watch with Bob" });
  await expect(titles).toContainText("Tessellate");
  await expect(titles).toContainText("Paper Moons");
  const box = page.getByRole("combobox", { name: "Add a title to this list" });
  await box.fill("Canal");
  await page.getByRole("option", { name: /Canal Street/ }).click();
  await expect(question).toContainText("To watch with Bob");
  await page.keyboard.press("Escape");
  await expect(box).toHaveValue("Canal");
  await expect(titles).not.toContainText("Canal Street");
});

test("adding by title keeps the search after a refusal and checks new titles too", async ({
  page,
}) => {
  test.slow();
  await page.goto("/media/lists");
  await page
    .getByRole("main")
    .getByRole("link", { name: /To watch with Bob/ })
    .click();
  const box = page.getByRole("combobox", { name: "Add a title to this list" });
  const titles = page.getByRole("list", { name: "To watch with Bob" });
  await refuse(page, "PUT /media/lists/");
  await box.fill("Canal");
  await page.getByRole("option", { name: /Canal Street/ }).click();
  await expect(page.getByText(/Couldn't add Canal Street/)).toBeVisible();
  await expect(box).toHaveValue("Canal");
  await expect(titles).not.toContainText("Canal Street");
  await refuse(page);
  await box.focus();
  await page.getByRole("option", { name: /Canal Street/ }).click();
  await expect(page.getByText("Added Canal Street")).toBeVisible();
  await expect(box).toHaveValue("");
  await shareWithCarol(page, "Share list");

  await box.fill("The sun over Ghent");
  await page.getByRole("option", { name: /Add “The sun over Ghent”/ }).click();
  const dialog = page.getByRole("dialog", { name: /Add to/ });
  const title = dialog.getByLabel("Title", { exact: true });
  await title.fill("A sunset in Ghent");
  const add = dialog.getByRole("button", { name: "Add", exact: true });
  await add.click();
  const question = page.getByRole("alertdialog");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(title).toHaveValue("A sunset in Ghent");
  // The still-open form hides the page from assistive technology until it closes.
  const behind = page.locator('.media-list-page [aria-label="To watch with Bob"]');
  await expect(behind).toContainText("Canal Street");
  await expect(behind).not.toContainText("A sunset in Ghent");
  await add.click();
  await question.getByRole("button", { name: "Add and share" }).click();
  await expect(dialog).toBeHidden();
  await expect(titles).toContainText("A sunset in Ghent");
});

test("a refused shelf explains access, then Retry opens the shelf", async ({ page }) => {
  await page.goto("/media");
  const items = page.getByRole("list", { name: "Media items" });
  await expect(items).toBeVisible({ timeout: 30000 });
  await refuse(page, "GET /media/");
  await page.reload();
  const failure = page.locator("main .suite-error-state [role=alert]");
  await expect(failure).toHaveAttribute("data-category", "forbidden");
  await expect(failure).toContainText("access");
  await expect(failure).not.toContainText("connection");
  await expect(page.getByRole("button", { name: "Add item", exact: true }).first()).toBeDisabled();
  await refuse(page);
  await failure.getByRole("button", { name: "Retry" }).press("Enter");
  await expect(items).toBeVisible();
  await expect(failure).toBeHidden();
});

test("going offline with the title form open keeps the draft and stops failed submissions", async ({
  page,
  context,
}) => {
  await page.goto("/media");
  const items = page.getByRole("list", { name: "Media items" });
  await expect(items).toBeVisible({ timeout: 30000 });
  const add = page.getByRole("button", { name: "Add item", exact: true }).first();
  await add.click();
  const dialog = page.getByRole("dialog", { name: "Add to your shelf" });
  const title = dialog.getByLabel("Title", { exact: true });
  await title.fill("Three winter nights");
  await context.setOffline(true);
  const submit = dialog.getByRole("button", { name: "Add", exact: true });
  await expect(submit).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Add another" })).toBeDisabled();
  await expect(dialog.getByText(/Reconnect to save/)).toBeVisible();
  await title.press("Enter");
  await expect(title).toHaveValue("Three winter nights");
  await expect(dialog.getByRole("alert")).toBeHidden();
  await context.setOffline(false);
  await expect(submit).toBeEnabled();
  await expect(title).toHaveValue("Three winter nights");
  await submit.click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(items).toContainText("Three winter nights");
  await context.setOffline(true);
  await expect(add).toBeDisabled();
  await expect(items).toContainText("Three winter nights");
});

test("larger text still fits the progress buttons and the Add form choices", async ({ page }) => {
  await page.goto("/media");
  await expect(page.locator(".media-continue").first()).toBeVisible({ timeout: 30_000 });
  await page.addStyleTag({ content: "html {font-size: 200% !important}" });
  const outside = await page.locator(".media-continue button").evaluateAll((buttons) =>
    buttons
      .filter((el) => {
        const bounds = el.closest("article")?.getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return (
          !bounds ||
          rect.right > bounds.right + 1 ||
          rect.left < bounds.left - 1 ||
          el.scrollWidth > el.clientWidth + 1
        );
      })
      .map((el) => el.textContent),
  );
  expect.soft(outside).toEqual([]);
  await page.getByRole("button", { name: "Add item", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "Add to your shelf" });
  const choices = form.locator(".media-choices[data-stacked] label > span");
  await expect(choices.first()).toBeVisible();
  const clipped = await choices.evaluateAll((labels) =>
    labels
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map((el) => el.textContent),
  );
  expect(clipped).toEqual([]);
  await form.getByRole("radio", { name: "Book", exact: true }).press("Space");
  await expect(form.getByRole("radio", { name: "Book", exact: true })).toBeChecked();
  await form.getByLabel("Title", { exact: true }).fill("Beyond the path");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("list", { name: "Media items" })).toContainText("Beyond the path");
});

test("a refused list write can be retried without adding a second shelf entry", async ({
  page,
}) => {
  test.slow();
  await page.goto("/media/lists");
  await page
    .getByRole("main")
    .getByRole("link", { name: /To watch with Bob/ })
    .click();
  const title = "Night train to Ghent";
  await page.getByRole("combobox", { name: "Add a title to this list" }).fill(title);
  await page.getByRole("option", { name: /Add “Night train/ }).click();
  const add = page.getByRole("dialog", { name: /Add to/ });
  await refuse(page, "PUT /media/lists/");
  await add.getByRole("button", { name: "Add", exact: true }).press("Enter");
  const pending = page.getByRole("dialog", { name: "Saved to your shelf" });
  await expect(pending).toContainText(title);
  await expect(pending).toContainText("To watch with Bob");
  const retry = pending.getByRole("button", { name: "Try again" });
  await expect(retry).toBeFocused();
  await retry.press("Enter");
  await expect(pending.getByRole("alert")).toBeVisible();
  await refuse(page);
  await retry.click();
  await expect(pending).toBeHidden();
  await expect(page.getByRole("list", { name: "To watch with Bob" })).toContainText(title);
  await page.goto("/media");
  await expect(
    page.getByRole("list", { name: "Media items" }).getByRole("link", { name: title, exact: true }),
  ).toHaveCount(1);
});
