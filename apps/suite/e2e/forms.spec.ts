// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const accessible = async (page: Page) =>
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
const saved = (page: Page) =>
  expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
async function list(page: Page) {
  await page.goto("/forms");
  // The first visit also compiles the page and fills the demo.
  await expect(page.getByRole("heading", { name: "Your forms" })).toBeVisible({ timeout: 60_000 });
}
async function start(page: Page, template: RegExp) {
  await list(page);
  await page.getByRole("button", { name: template }).click();
  await expect(page.getByLabel("Form title", { exact: true })).toBeVisible();
}

test("write a form in place, reorder it by keyboard, and find it as it was after a reload", async ({
  page,
}) => {
  await start(page, /^Blank form/);
  await expect(page.getByLabel("Form title", { exact: true })).toBeFocused();
  await page.keyboard.type("Garden gathering");
  await page.getByLabel("Description (optional)", { exact: true }).fill("A gentle afternoon.");
  await page.getByRole("button", { name: /^Edit question 1/ }).click();
  // The question being edited is ready to type in, and the next one follows it.
  await expect(page.getByLabel("Question", { exact: true })).toBeFocused();
  await page.keyboard.type("Your favourite flower");
  await page.getByRole("switch", { name: "Needs an answer" }).click();
  await button(page, "Duplicate Your favourite flower").click();
  await expect(page.getByLabel("Question", { exact: true })).toBeFocused();
  await page.getByLabel("Question", { exact: true }).fill("Your favourite tree");
  await page.getByRole("combobox", { name: "Answer type" }).click();
  await page.getByRole("option", { name: "One choice", exact: true }).click();
  await page.getByLabel("Choice 1", { exact: true }).fill("Rowan");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Choice 2", { exact: true })).toBeFocused();
  await page.keyboard.type("Birch");
  await button(page, "Add question after this one").click();
  await page.keyboard.type("Anything else?");
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(button(page, "Edit question 3: Anything else?")).toBeFocused();

  const live = page.locator('[id^="DndLiveRegion"]');
  await button(page, "Move Your favourite tree").focus();
  await page.keyboard.press("Space");
  await expect(live).toContainText(/position 2 of 3\./);
  // dnd-kit measures after pick-up, so a step can land before the layout settles.
  for (let step = 0; step < 6; step++) {
    await page.keyboard.press("ArrowUp");
    if ((await live.textContent())?.includes("is over position 1 of 3.")) break;
  }
  await expect(live).toContainText("Your favourite tree is over position 1 of 3.");
  await page.keyboard.press("Space");
  await expect(live).toContainText("Your favourite tree was dropped at position 1 of 3.");
  await button(page, "Edit question 1: Your favourite tree").click();
  await button(page, "Move Your favourite tree down").click();
  await expect(
    page.getByText("Your favourite tree is now question 2 of 3.", { exact: true }),
  ).toBeAttached();

  // A deleted question can be brought straight back to where it was.
  await button(page, "Delete Your favourite tree").click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Question", { exact: true })).toHaveValue("Your favourite tree");
  await saved(page);
  await page.reload();
  await expect(page.getByLabel("Form title", { exact: true })).toHaveValue("Garden gathering");
  await expect(button(page, "Edit question 1: Your favourite flower")).toBeVisible();
  await expect(button(page, "Edit question 2: Your favourite tree")).toBeVisible();
  await expect(page.getByText("Birch", { exact: true })).toBeVisible();
  await expect(button(page, "Edit question 3: Anything else?")).toBeVisible();

  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await expect(page).toHaveURL(/view=preview/);
  await expect(page.getByRole("radio", { name: "Rowan", exact: true })).toBeVisible();
  await accessible(page);
  await page.goBack();
  await expect(page.getByLabel("Form title", { exact: true })).toBeVisible();
});

test("words typed just before leaving are kept", async ({ page }) => {
  await start(page, /^Feedback/);
  await page.getByLabel("Form title", { exact: true }).fill("Typed and left");
  await page.getByRole("link", { name: "All forms", exact: true }).last().click();
  await expect(
    page.getByRole("link", { name: "Typed and left", exact: true }).last(),
  ).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) >= 1024)
    for (const name of ["All forms", "Typed and left"])
      await expect(
        page
          .getByRole("navigation", { name: "Forms", exact: true })
          .getByRole("link", { name, exact: true })
          .locator("svg"),
      ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Typed and left", exact: true }).last(),
  ).toBeVisible();
});

test("open a form, answer it, read the answers, and close it again", async ({ page }) => {
  await start(page, /^Sign-up sheet/);
  await page.getByLabel("Form title", { exact: true }).fill("Cake rota");
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Nobody else can see this form.")).toBeVisible();
  await expect(dialog.getByLabel("Link to send people")).toBeHidden();
  await accessible(page);
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  const link = await dialog.getByLabel("Link to send people", { exact: true }).inputValue();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button(page, "Share")).toBeFocused();

  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "Cake rota" })).toBeVisible();
  await button(page, "Send answers").click();
  await expect(page.getByText("2 answers need another look.")).toBeVisible();
  const name = page.getByRole("textbox", { name: /^Your name/ });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await accessible(page);
  await name.fill("=Robin");
  await page.getByRole("checkbox", { name: "Morning", exact: true }).click();
  await page.getByRole("checkbox", { name: "Evening", exact: true }).click();
  await page.reload();
  await expect(page.getByText("We kept the answers you had started")).toBeVisible({
    timeout: 60_000,
  });
  await expect(name).toHaveValue("=Robin");
  await button(page, "Send answers").click();
  await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();
  await accessible(page);
  await button(page, "Send another answer").click();
  await expect(name).toHaveValue("");

  await list(page);
  await page.getByRole("link", { name: "1 answer to Cake rota", exact: true }).click();
  await expect(page.getByRole("heading", { name: "1 answer", exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("tab", { name: "One by one", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("They didn't say who they are.");
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await expect(page.getByRole("table")).toContainText("Morning, Evening");
  await expect(page).toHaveURL(/show=table/);
  await page.reload();
  await expect(page.getByRole("table")).toContainText("=Robin");
  await accessible(page);
  const downloaded = page.waitForEvent("download");
  await button(page, "Download as CSV").click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("cake-rota-answers.csv");
  const csv = await (await file.createReadStream()).toArray();
  expect(Buffer.concat(csv).toString("utf8")).toContain(`"'=Robin"`);
  await button(page, "Delete answer 1").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No answers yet" })).toBeVisible();

  await button(page, "Share").click();
  await dialog.getByRole("button", { name: "Stop taking answers", exact: true }).click();
  await expect(dialog.getByText("Nobody else can see this form.")).toBeVisible();
  await page.goto(link);
  await expect(page.getByText("Only you can see this form.")).toBeVisible();
  await expect(button(page, "Send answers")).toBeDisabled();
});

test("the list copies and deletes forms, and the samples have answers", async ({ page }) => {
  await list(page);
  const card = (name: string) =>
    page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const help = card("Can you help at the open day?");
  await expect(help).toContainText("Open to anyone");
  await expect(help).toContainText("3 answers");
  await accessible(page);
  await button(page, "More for Can you help at the open day?").click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  const copy = card("Copy of Can you help at the open day?");
  // A copy starts private and empty: only its author can see it.
  await expect(copy).toContainText("Not open yet");
  await expect(copy).toContainText("0 answers");
  // With no answers to lose, it is deleted at once and can be brought back.
  await button(page, "More for Copy of Can you help at the open day?").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(copy).toBeHidden();
  await button(page, "Undo").click();
  await expect(copy).toBeVisible();
  // A notice stays while the pointer rests on it, over the card below on a phone.
  await page.mouse.move(0, 0);
  await button(page, "More for Can you help at the open day?").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("its 3 answers");
  await accessible(page);
  await button(page, "Delete form").click();
  await expect(help).toBeHidden();
  // It leaves the list at once, and is said to be deleted when every answer has gone.
  await expect(page.getByText("Deleted “Can you help at the open day?”")).toBeVisible();
  await page.reload();
  await expect(copy).toContainText("0 answers");
  await expect(help).toBeHidden();
});

test("the header search finds a form by its title, and the round button makes one on phones", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await list(page);
  await page.locator("input[data-global-search]").fill("open day");
  await page.getByRole("option", { name: /Can you help at the open day/ }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Can you help at the open day?" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await list(page);
  await button(page, "New form").click();
  await expect(page.getByLabel("Form title", { exact: true })).toBeVisible();
});

test("someone with no account can open the answer page, and other links are explained", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const asked: string[] = [];
  await context.route("https://forms.example/**", (route) => {
    asked.push(`${route.request().method()} ${route.request().url()}`);
    expect(route.request().headers().authorization).toBeUndefined();
    return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto(
    `/forms/f?form=${encodeURIComponent("https://forms.example/alice/forms/a.ttl#form")}`,
  );
  await expect(page.getByRole("heading", { name: "This form isn't open to everyone" })).toBeVisible(
    { timeout: 60_000 },
  );
  expect(new URL(page.url()).pathname).toBe("/forms/f");
  await accessible(page);
  expect(new Set(asked)).toEqual(new Set(["GET https://forms.example/alice/forms/a.ttl"]));
  await page.goto("/forms/f?form=http%3A%2F%2Fforms.example%2Fa.ttl");
  await expect(page.getByRole("heading", { name: "This link doesn't lead to a form" })).toBeVisible(
    { timeout: 60_000 },
  );
  await page.goto("/forms/f");
  await expect(page.getByRole("heading", { name: "This form link is incomplete" })).toBeVisible({
    timeout: 60_000,
  });
  await context.close();
});
