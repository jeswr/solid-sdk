// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { answersFolder, formDocument } from "../src/apps/forms/lib/form-url";
import { fadedIn } from "./axe-results";
import { editSavedPod, savedPod, savedSnapshot } from "./demo-storage";
import { capture, demo, localOnly } from "./forms-publish";
import { historySettled } from "./history";

test.beforeEach(demo);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const accessible = async (page: Page) => {
  await fadedIn(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};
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

test("Enter chooses the one match for Only people I name, without opening the form yet", async ({
  page,
}) => {
  await start(page, /^Sign-up sheet/);
  await page.getByLabel("Form title", { exact: true }).fill("Garden jobs");
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /Only people I name/ }).click();
  const open = dialog.getByRole("button", { name: "Open for answers", exact: true });
  await expect(open).toBeDisabled();
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill("bob");
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await picker.press("Enter");
  await expect(dialog.getByRole("list", { name: "Selected people" })).toContainText("Bob Meadow");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue("");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(open).toBeEnabled();
  await expect(dialog.getByLabel("Link to send people")).toBeHidden();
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
  // Deleting asks nothing: answers and all, it can be brought back at once or from Trash.
  await button(page, "More for Can you help at the open day?").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(help).toBeHidden();
  await button(page, "Undo").click();
  await expect(help).toContainText("Open to anyone");
  await expect(help).toContainText("3 answers");
  // A notice stays while the pointer rests on it, over the card below on a phone.
  await page.mouse.move(0, 0);
  for (const name of ["Can you help at the open day?", "Copy of Can you help at the open day?"]) {
    await button(page, `More for ${name}`).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByText(`Deleted “${name}”`)).toBeVisible();
  }
  await page.goto("/forms?view=trash");
  await expect(help).toContainText("3 answers · Deleted for good on or after");
  await capture(page, "forms-trash-dates");
  await accessible(page);
  await button(page, "Delete forever: Copy of Can you help at the open day?").click();
  await expect(page.getByRole("alertdialog")).toContainText("This can't be undone");
  await accessible(page);
  await button(page, "Delete forever").click();
  await expect(copy).toBeHidden();
  await button(page, "Restore Can you help at the open day?").click();
  await expect(page.getByText("Trash is empty")).toBeVisible();
  await list(page);
  await expect(help).toContainText("Closed");
  await expect(help).toContainText("3 answers");
  await expect(copy).toBeHidden();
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
  await localOnly(context);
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

/** The page fits the screen it is on. */
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

test("an invitation asks only people who are coming, takes own answers, and thanks them", async ({
  page,
}) => {
  await start(page, /^Event RSVP/);
  await page.getByLabel("Form title", { exact: true }).fill("Midwinter supper");
  // The section is only for some answers, and the author can see and change which.
  const needs = page.getByRole("region", { name: "Section: If you're coming" });
  await expect(needs.getByRole("combobox", { name: "Who sees this section" })).toContainText(
    "Can you come?",
  );
  await expect(needs.getByRole("checkbox", { name: "Yes", exact: true })).toBeChecked();
  await expect(needs.getByRole("checkbox", { name: "No", exact: true })).not.toBeChecked();
  await page.getByLabel("Thank-you message (optional)").fill("See you on the 21st!");
  await accessible(page);
  await fits(page);
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  const link = await dialog.getByLabel("Link to send people", { exact: true }).inputValue();
  await dialog.getByRole("button", { name: "Show QR code", exact: true }).click();
  await expect(dialog.getByRole("img", { name: /^QR code of the link/ })).toBeVisible();
  await accessible(page);
  await fits(page);
  const picture = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save as a picture", exact: true }).click();
  expect((await picture).suggestedFilename()).toBe("form-qr-code.png");

  await page.goto(link);
  const name = page.getByRole("textbox", { name: /^Your name/ });
  await page.getByRole("radio", { name: "No", exact: true }).click();
  await expect(button(page, "Send answers")).toBeVisible();
  await page.getByRole("radio", { name: "Yes", exact: true }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await name.fill("Ash");
  await accessible(page);
  await fits(page);
  await button(page, "Next").click();
  await expect(page.getByRole("group", { name: "Page 2 of 2" })).toBeFocused();
  await page.getByRole("checkbox", { name: "Nuts", exact: true }).click();
  await page.getByRole("checkbox", { name: "Other", exact: true }).click();
  await page.getByRole("textbox", { name: /^Your own answer/ }).fill("Celery");
  await accessible(page);
  await fits(page);
  await button(page, "Back").click();
  await expect(name).toHaveValue("Ash");
  await button(page, "Next").click();
  await button(page, "Send answers").click();
  await expect(page.getByText("See you on the 21st!")).toBeVisible();
  await accessible(page);
  // Someone who can't come is asked two things, and nothing about food.
  await button(page, "Send another answer").click();
  await page.getByRole("radio", { name: "No", exact: true }).click();
  await name.fill("Robin");
  await button(page, "Send answers").click();
  await expect(page.getByText("See you on the 21st!")).toBeVisible();

  await list(page);
  await expect(page.getByText("2 new", { exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("link", { name: /^2 answers to Midwinter supper/ }).click();
  await expect(page.getByRole("heading", { name: "Their own answers" })).toBeVisible();
  await expect(page.getByText("Celery", { exact: true })).toBeVisible();
  await accessible(page);
  await list(page);
  await expect(page.getByText("2 new", { exact: true })).toBeHidden();

  // The answers open as a spreadsheet, with a column for each question.
  await page.getByRole("link", { name: "2 answers to Midwinter supper", exact: true }).click();
  await button(page, "Open in Sheets").click();
  await expect(page).toHaveURL(/\/sheets\/s\//, { timeout: 60_000 });
  await expect(
    page.getByRole("heading", { level: 1, name: /^Midwinter supper: answers on/ }),
  ).toBeAttached({ timeout: 60_000 });
});

test("changes to a form can be taken back and made again, also after a pause", async ({ page }) => {
  await start(page, /^Blank form/);
  const title = page.getByLabel("Form title", { exact: true });
  await title.fill("Lunch");
  await saved(page);
  await button(page, "Add question").click();
  await page.getByLabel("Question", { exact: true }).fill("Soup?");
  await saved(page);
  await page.keyboard.press("Escape");
  await expect(button(page, "Edit question 2: Soup?")).toBeVisible();
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(button(page, "Edit question 2: Soup?")).toBeHidden();
  await page.getByRole("button", { name: /^Redo/ }).click();
  await expect(button(page, "Edit question 2: Soup?")).toBeVisible();
  await title.focus();
  while (await page.getByRole("button", { name: /^Undo/ }).isEnabled())
    await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveValue("Untitled form");
  await expect(button(page, "Edit question 2: Soup?")).toBeHidden();
  await fits(page);
  // What was taken back is taken back in storage too.
  await saved(page);
  await page.reload();
  await expect(title).toHaveValue("Untitled form");
});

test("a form with a last day closes by itself", async ({ page }) => {
  await start(page, /^Feedback/);
  await page.getByLabel("Form title", { exact: true }).fill("Harvest survey");
  const day = (ahead: number) => {
    const date = new Date(Date.now() + ahead * 86_400_000);
    const two = (part: number) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  };
  await page.getByLabel("Last day for answers (optional)").fill(day(1));
  await saved(page);
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  const link = await dialog.getByLabel("Link to send people", { exact: true }).inputValue();
  await expect(dialog.getByText(/Open to anyone until/)).toBeVisible();
  await page.keyboard.press("Escape");
  await historySettled(page);
  await list(page);
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Harvest survey", exact: true }) });
  await expect(card).toContainText("Open to anyone until");
  // Three days later nobody has done anything, and the form has closed everywhere.
  await page.clock.setSystemTime(new Date(Date.now() + 3 * 86_400_000));
  await list(page);
  await expect(card).toContainText("Closed");
  await expect(card).not.toContainText("until");
  await page.goto(link);
  await expect(page.getByText(/The last day for answers has passed/)).toBeVisible();
  await expect(button(page, "Send answers")).toBeDisabled();
  await accessible(page);
});

test("every size of screen has one button in view for a new form", async ({ page }) => {
  for (const [width, height] of [
    [1280, 900],
    [1024, 768],
    [820, 1180],
    [768, 1024],
    [600, 960],
    [375, 812],
  ] as const) {
    await page.setViewportSize({ width, height });
    await list(page);
    await expect(button(page, "New form"), `${width}`).toHaveCount(1);
    await expect(button(page, "New form"), `${width}`).toBeInViewport({ ratio: 1 });
  }
  await button(page, "New form").click();
  await expect(page.getByLabel("Form title", { exact: true })).toBeVisible();
});

const pick = async (page: Page, box: string, option: string) => {
  await page.getByRole("combobox", { name: box, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
};
async function openToAll(page: Page) {
  await saved(page);
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  return dialog.getByLabel("Link to send people", { exact: true }).inputValue();
}

test("a grid asks for every row, and a file comes with the answer", async ({ page }) => {
  await start(page, /^Blank form/);
  await page.getByLabel("Form title", { exact: true }).fill("Harbour walk");
  await button(page, "Edit question 1: Untitled question").click();
  await page.getByLabel("Question", { exact: true }).fill("How was it?");
  await pick(page, "Answer type", "Grid, one choice a row");
  await page.getByLabel("Row 1", { exact: true }).fill("The route");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Row 2", { exact: true })).toBeFocused();
  await page.keyboard.type("The food");
  await page.getByLabel("Choice 1", { exact: true }).fill("Poor");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Good");
  await page.getByRole("switch", { name: "Needs an answer in every row" }).click();
  await accessible(page);
  await fits(page);
  await button(page, "Add question after this one").click();
  await page.getByLabel("Question", { exact: true }).fill("A photo");
  await pick(page, "Answer type", "File upload");
  await pick(page, "What people can send", "Pictures");
  await pick(page, "How many files at most", "5");
  await accessible(page);
  await fits(page);
  const link = await openToAll(page);

  // A chat that shows the link says what it is for, before anything of the form is read.
  const seen = await (await page.request.get(link)).text();
  expect(seen).toContain('property="og:title" content="You&#x27;re invited to answer a form"');
  await page.goto(link);
  const row = (name: string) => page.getByRole("radiogroup", { name });
  await row("The route").getByRole("radio", { name: "Good" }).click();
  await button(page, "Send answers").click();
  await expect(page.getByText("Please answer every row.")).toBeVisible();
  // The row that is missing, not the first one.
  await expect(row("The food").getByRole("radio", { name: "Poor" })).toBeFocused();
  await accessible(page);
  await row("The food").getByRole("radio", { name: "Poor" }).click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC",
    "base64",
  );
  await page.locator("input[type=file]").setInputFiles([
    { name: "harbour.png", mimeType: "image/png", buffer: png },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no") },
  ]);
  await expect(page.getByText("“notes.txt” isn't a picture.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Files to send" })).toContainText("harbour.png");
  await accessible(page);
  await fits(page);
  await button(page, "Send answers").click();
  await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();

  await list(page);
  await page.getByRole("link", { name: "1 answer to Harbour walk", exact: true }).click();
  await expect(page.getByRole("region", { name: "How was it?" })).toContainText("The food");
  await accessible(page);
  await fits(page);
  await page.getByRole("tab", { name: "One by one", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("The route: Good");
  await expect(page.getByRole("img", { name: "harbour.png" })).toBeVisible();
  await accessible(page);
  await fits(page);
  const downloaded = page.waitForEvent("download");
  await button(page, "Download harbour.png").click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("harbour.png");
  expect(Buffer.concat(await (await file.createReadStream()).toArray())).toEqual(png);
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "How was it?: The food" })).toBeVisible();
  await expect(page.getByRole("table")).toContainText("harbour.png");
  await button(page, "Delete answer 1").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No answers yet" })).toBeVisible();
});

test("a paragraph, an instant, a link and shuffled grid rows keep their marks across a reload", async ({
  page,
}) => {
  await start(page, /^Blank form/);
  const label = (name: string) => page.getByLabel(name, { exact: true });
  await label("Form title").fill("Plant quiz");
  await page.getByRole("switch", { name: "Mark the answers" }).press("Space");
  await page.getByRole("switch", { name: /^Show people their marks/ }).press("Space");
  await button(page, "Edit question 1: Untitled question").click();
  const ask = async (name: string, type: string) => {
    await label("Question").fill(name);
    await pick(page, "Answer type", type);
  };
  await ask("What helps plants grow?", "Paragraph");
  await label("Right answer").fill("Water and\nlight");
  await label("Marks").fill("3");
  await label("Right answer").evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, "quiz-paragraph");
  const next = () => button(page, "Add question after this one").click();
  await next();
  await ask("When do we start?", "Date and time");
  await label("Right answer").fill("2027-07-14T10:15");
  await label("Right answer").evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, "quiz-moment");
  await next();
  await ask("Where are the notes?", "Link");
  await label("Right answer").fill("example.org/Plants");
  await label("Right answer").evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, "quiz-link");
  await next();
  await ask("Which part?", "Grid, one choice a row");
  for (const [what, first, second] of [
    ["Row", "Collects light", "Takes up water"],
    ["Choice", "Leaf", "Root"],
  ] as const) {
    await page.getByRole("textbox", { name: `${what} 1`, exact: true }).fill(first);
    await page.keyboard.press("Enter");
    await page.getByRole("textbox", { name: `${what} 2`, exact: true }).fill(second);
  }
  await page.getByRole("switch", { name: "Shuffle columns" }).press("Space");
  const key = page.getByRole("group", { name: "Right answers", exact: true });
  const tick = (row: string, name: string) =>
    key.getByRole("group", { name: row }).getByRole("checkbox", { name });
  await tick("Collects light", "Leaf").press("Space");
  await tick("Takes up water", "Root").press("Space");
  await label("Marks per row").fill("2");
  await expect(page.getByText("The questions are worth 9 in all.")).toBeVisible();
  await saved(page);
  await page.reload();
  await button(page, "Edit question 4: Which part?").click();
  await expect(tick("Takes up water", "Root")).toBeChecked();
  await expect(label("Marks per row")).toHaveValue("2");
  await tick("Collects light", "Leaf").press("Space");
  await expect(tick("Collects light", "Leaf")).not.toBeChecked();
  await page.getByRole("button", { name: /^Undo \(/ }).click();
  await expect(tick("Collects light", "Leaf")).toBeChecked();
  await key.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, "quiz-grid-key");
  await fits(page);
  await accessible(page);
  await page.getByRole("tab", { name: "Preview" }).click();
  await button(page, "Check answers").press("Enter");
  await expect(page.getByRole("heading", { name: "Test result" })).toBeFocused();
  const check = page.getByRole("region", { name: "Your marks" });
  await expect(check).toContainText("You got 0 of 9 marks");
  await check.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, "quiz-preview");
  await fits(page);
  await accessible(page);
  await page.getByRole("tab", { name: "Questions" }).click();
  const link = await openToAll(page);
  await page.goto(link);
  await page.getByRole("textbox", { name: /^What helps plants grow/ }).fill("WATER  and light");
  await page.getByLabel(/^When do we start/).fill("2027-07-14T10:15");
  await page
    .getByRole("textbox", { name: /^Where are the notes/ })
    .fill("https://EXAMPLE.org/plants");
  await capture(page, "quiz-fill");
  for (const row of ["Collects light", "Takes up water"]) {
    await page.getByRole("radiogroup", { name: row }).getByRole("radio", { name: "Leaf" }).click();
  }
  await accessible(page);
  await fits(page);
  await button(page, "Send answers").click();
  const marks = page.getByRole("region", { name: "Your marks" });
  await expect(marks).toContainText("You got 6 of 9 marks");
  await expect(marks).toContainText("Right answer: example.org/Plants");
  await expect(marks).toContainText("Right answer: Root");
  await capture(page, "quiz-result");
  await accessible(page);
  await fits(page);
  await list(page);
  await page.getByRole("link", { name: "1 answer to Plant quiz", exact: true }).click();
  const grid = page.getByRole("region", { name: "Which part?" });
  await expect(grid).toContainText("1 right. Right answer: Leaf");
  await expect(grid).toContainText("0 right. Right answer: Root");
  await grid.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, "quiz-grid-summary");
  await fits(page);
  await accessible(page);
  await page.getByRole("tab", { name: "One by one" }).click();
  const article = page.getByRole("article");
  await expect(article).toContainText("6 of 9");
  await expect(article).toContainText("Which part? · Takes up water");
  await expect(article).toContainText("Not right · 0 of 2 marks");
  await article.scrollIntoViewIfNeeded();
  await capture(page, "quiz-each");
  await fits(page);
  await accessible(page);
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await expect(page.getByRole("table")).toContainText("6 of 9");
  await expect(
    page.getByRole("columnheader", { name: "Which part?: Takes up water" }),
  ).toBeVisible();
});

async function writingQuiz(page: Page, another = false) {
  await start(page, /^Blank form/);
  const label = (name: string) => page.getByLabel(name, { exact: true });
  await label("Form title").fill("Field notes");
  await page.getByRole("switch", { name: "Mark the answers" }).press("Space");
  await page.getByRole("switch", { name: /^Show people their marks/ }).press("Space");
  await button(page, "Edit question 1: Untitled question").click();
  await label("Question").fill("Describe the bird");
  await pick(page, "Answer type", "Paragraph");
  await label("Right answer").fill("Private example");
  await page.getByRole("switch", { name: "Mark by hand" }).press("Space");
  await label("Marks").fill("5");
  await expect(label("Right answer")).toHaveCount(0);
  await button(page, "Add question after this one").click();
  await label("Question").fill("Which bird?");
  await label("Right answers, one on each line").fill("Robin");
  await label("Marks").fill("2");
  if (another) {
    await button(page, "Add question after this one").click();
    await label("Question").fill("Where was it?");
    await page.getByRole("switch", { name: "Mark by hand" }).press("Space");
  }
  await saved(page);
  return openToAll(page);
}

async function writeNotes(page: Page, link: string, words: string) {
  await page.goto(link);
  await page.getByRole("textbox", { name: /^Describe the bird/ }).fill(words);
  await page.getByRole("textbox", { name: /^Which bird/ }).fill("Robin");
  await button(page, "Send answers").click();
  const marks = page.getByRole("region", { name: "Your marks" });
  await expect(marks).toContainText("Automatic marks: 2 of 2");
  await expect(marks).toContainText("To mark by hand");
  await expect(marks).not.toContainText("Private example");
}

test("hand marks and private corrections follow the selected answer from review to export", async ({
  page,
}) => {
  const link = await writingQuiz(page);
  const shape = new URL(link).searchParams.get("form") as string;
  const form = formDocument(shape);
  const source = await (await (await savedPod(page)).fetch(form)).text();
  expect(source).not.toContain("Private example");
  await writeNotes(page, link, "A bright red breast and a brown back.");
  await writeNotes(
    page,
    link,
    "I saw a small, round bird in the hedge.\nIt had a red breast and sang at dawn.",
  );
  await capture(page, "hand-sent");
  await accessible(page);
  await fits(page);
  await list(page);
  await page.getByRole("link", { name: "2 answers to Field notes", exact: true }).click();
  await expect(page.getByText(/^2 answers to mark/)).toBeVisible();
  await expect(page.getByText("Average", { exact: true })).toBeHidden();
  await capture(page, "hand-summary");
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await expect(page.getByRole("table")).toContainText("To mark");
  await button(page, "Mark answer 1").press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Mark answer 1" })).toBeFocused();
  await expect(dialog).toContainText("sang at dawn");
  const input = dialog.getByLabel("Marks for Describe the bird", { exact: true });
  await input.fill("6");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(button(page, "Save marks")).toBeDisabled();
  await capture(page, "hand-range");
  await accessible(page);
  await input.fill("3");
  await input.press("Control+z");
  await expect(input).toHaveValue("6");
  await input.press("Control+Shift+z");
  await expect(input).toHaveValue("3");
  await capture(page, "hand-review");
  await accessible(page);
  await fits(page);
  await expect
    .poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await capture(page, "hand-discard");
  await button(page, "Keep marking").press("Enter");
  const correction = dialog.getByLabel("Marks for Which bird?", { exact: true });
  await correction.fill("1");
  await correction.press("Control+Enter");
  await expect(dialog.getByText("Marks saved")).toBeVisible();
  await expect(dialog).toContainText("4 of 7 marks");
  await dialog.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect(input).toHaveValue("");
  await dialog.getByRole("button", { name: "Redo", exact: true }).press("Enter");
  await expect(input).toHaveValue("3");
  await button(page, "Next to mark").press("Enter");
  await expect(dialog).toContainText("a brown back");
  await input.fill("0");
  await button(page, "Save marks").press("Enter");
  await expect(dialog.getByText("Marks saved")).toBeVisible();
  await button(page, "Done").click();
  await expect(dialog).toBeHidden();
  await historySettled(page);
  await page.reload();
  await expect(page.getByRole("table")).toContainText("4 of 7");
  await expect(page.getByRole("table")).toContainText("2 of 7");
  const download = page.waitForEvent("download");
  await button(page, "Download as CSV").click();
  const csv = Buffer.concat(await (await (await download).createReadStream()).toArray()).toString();
  expect(csv).toContain('"4","7","I saw');
  expect(csv).toContain('"2","7","A bright');
  await page.getByRole("tab", { name: "One by one" }).click();
  await expect(page.getByRole("article")).toContainText("Marked by hand · 3 of 5 marks");
  await button(page, "Review marks").click();
  await dialog.getByRole("button", { name: "Use automatic mark" }).click();
  await expect(dialog).toContainText("5 of 7 marks");
  await button(page, "Save marks").click();
  await button(page, "Done").click();
  await expect(page.getByRole("article")).toContainText("5 of 7");
  await capture(page, "hand-each");
  await accessible(page);
  await fits(page);
  const pod = await savedPod(page);
  expect(await (await pod.fetch(form)).text()).toBe(source);
  const reviews = await (await pod.fetch(form.replace("/forms/", "/forms/reviews/"))).text();
  expect(reviews).toContain("ratingValue");
  expect(reviews).not.toMatch(/Private example|sang at dawn|Robin|#response/);
});

test("the remaining count moves between unfinished questions and skips automatic results and zero", async ({
  page,
}) => {
  const link = await writingQuiz(page, true);
  await writeNotes(page, link, "A brown back");
  await list(page);
  await page.getByRole("link", { name: "1 answer to Field notes", exact: true }).click();
  await button(page, "Mark answers").press("Enter");
  const dialog = page.getByRole("dialog");
  const input = dialog.getByLabel("Marks for Describe the bird", { exact: true });
  const jump = dialog.getByRole("button", { name: /Go to next unmarked question/ });
  await expect(jump).toContainText("2 left to mark");
  await jump.press("Enter");
  await expect(input).toBeFocused();
  await page.keyboard.type("0");
  await expect(jump).toContainText("1 left to mark");
  await jump.press("Enter");
  const last = dialog.getByLabel("Marks for Where was it?", { exact: true });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await capture(page, "hand-jump");
  await accessible(page);
  await fits(page);
  await last.press("Control+Enter");
  await expect(dialog.getByText("Marks saved")).toBeVisible();
  await expect(button(page, "Done")).toBeFocused();
  await button(page, "Done").press("Enter");
  await expect(button(page, "Mark answers")).toBeFocused();
  await historySettled(page);
  await page.reload();
  await button(page, "Mark answers").press("Enter");
  await expect(input).toHaveValue("0");
  await jump.press("Enter");
  await expect(last).toBeFocused();
  await last.fill("1");
  await expect(jump).toBeHidden();
  await last.press("Control+Enter");
  await expect(button(page, "Done")).toBeFocused();
  await expect(dialog).toContainText("3 of 8 marks");
});

test("two tabs can compare and choose a mark for the same response", async ({ page }) => {
  const link = await writingQuiz(page);
  await writeNotes(page, link, "A small bird with a red breast");
  await list(page);
  await page.getByRole("link", { name: "1 answer to Field notes", exact: true }).click();
  await button(page, "Mark answers").click();
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    await button(other, "Mark answers").click();
    const mark = (tab: Page) => tab.getByLabel("Marks for Describe the bird", { exact: true });
    await mark(page).fill("3");
    await mark(other).fill("4");
    await button(other, "Save marks").click();
    await expect(other.getByText("Marks saved")).toBeVisible();
    await page.bringToFront();
    await button(page, "Save marks").click();
    await expect(button(page, "Use mine (3)")).toBeFocused();
    await expect(button(page, "Save marks")).toBeDisabled();
    await capture(page, "hand-choice");
    await accessible(page);
    await fits(page);
    await button(page, "Use saved (4)").press("Enter");
    await expect(mark(page)).toHaveValue("4");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "1 answer", exact: true })).toBeFocused();
    await historySettled(page);
    await page.reload();
    const summary = page.getByRole("region", { name: "Marks", exact: true });
    await expect(summary).toContainText("Average6");
  } finally {
    await other.close();
  }
});

test("a visitor in another time zone can retry a quiz and the author counts it once", async ({
  page,
  browser,
}) => {
  await start(page, /^Blank form/);
  await page.getByLabel("Form title", { exact: true }).fill("Meeting time");
  await page.getByRole("switch", { name: "Mark the answers" }).click();
  await page.getByRole("switch", { name: /^Show people their marks/ }).click();
  await button(page, "Edit question 1: Untitled question").click();
  await page.getByLabel("Question", { exact: true }).fill("When do we meet?");
  await pick(page, "Answer type", "Date and time");
  const local = "2027-07-14T10:15";
  await page.getByLabel("Right answer", { exact: true }).fill(local);
  const instant = await page.evaluate((time) => new Date(time).getTime(), local);
  const link = await openToAll(page);
  const shape = new URL(link).searchParams.get("form") as string;
  const file = formDocument(shape);
  const folder = answersFolder(shape);
  const pod = await savedPod(page);
  const guest = await browser.newContext({
    timezoneId: "Pacific/Auckland",
    viewport: page.viewportSize(),
  });
  try {
    await localOnly(guest);
    const attempts: string[] = [];
    // The visitor may read the one form and post to its inbox. All requests
    // are served by the local copy, including the lost reply on the first send.
    await guest.route(
      (url) => url.origin === new URL(file).origin,
      async (route) => {
        const request = route.request();
        const method = request.method();
        const url = request.url();
        expect(request.headers().authorization).toBeUndefined();
        const headers = {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type, slug",
          "access-control-allow-methods": "GET, POST",
        };
        if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
        if (method === "GET") {
          expect(url).toBe(file);
          const response = await pod.fetch(file);
          return route.fulfill({
            status: response.status,
            headers,
            contentType: "text/turtle",
            body: await response.text(),
          });
        }
        expect([method, url]).toEqual(["POST", folder]);
        const slug = request.headers().slug as string;
        attempts.push(slug);
        const response = await pod.fetch(folder, {
          method: "POST",
          headers: { "content-type": "text/turtle", slug },
          body: request.postData(),
        });
        expect(response.ok).toBe(true);
        return route.fulfill({ status: attempts.length === 1 ? 503 : 201, headers });
      },
    );
    const visitor = await guest.newPage();
    await visitor.goto(link);
    const when = visitor.getByLabel(/^When do we meet/);
    const there = await visitor.evaluate((time) => {
      const date = new Date(time);
      return new Date(time - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    }, instant);
    expect(there).not.toBe(local);
    await when.fill(there);
    await guest.setOffline(true);
    await button(visitor, "Send answers").click();
    await expect(visitor.getByText(/^You're offline/)).toBeVisible();
    expect(attempts).toHaveLength(0);
    await guest.setOffline(false);
    await button(visitor, "Send answers").click();
    await expect(visitor.getByText(/^We couldn't tell whether/)).toBeVisible();
    await expect(when).toHaveValue(there);
    await button(visitor, "Send answers").click();
    await expect(visitor.getByRole("region", { name: "Your marks" })).toContainText(
      "You got 1 of 1 mark",
    );
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toBe(attempts[1]);
    await editSavedPod(page, () => pod.snapshot());
    await list(page);
    await page.getByRole("link", { name: "1 answer to Meeting time", exact: true }).click();
    await expect(page.getByRole("region", { name: "When do we meet?" })).toContainText(
      "1 of 1 answered, 1 right",
    );
  } finally {
    await guest.close();
  }
});

test("a quiz adds up the marks for its author, and for people when they may see them", async ({
  page,
}) => {
  await start(page, /^Quiz/);
  await page.getByLabel("Form title", { exact: true }).fill("Space quiz");
  await expect(page.getByText("The questions are worth 4 in all.")).toBeVisible();
  await button(page, "Edit question 2: Which planet is closest to the sun?").click();
  await expect(button(page, "Choice 1 is right")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Marks", { exact: true }).fill("3");
  await expect(page.getByText("The questions are worth 6 in all.")).toBeVisible();
  await accessible(page);
  await fits(page);
  const link = await openToAll(page);

  const answer = async (planet: string, name: string) => {
    await page.goto(link);
    await page.getByRole("textbox", { name: /^Your name/ }).fill(name);
    await page.getByRole("radio", { name: planet, exact: true }).click();
    await page.getByRole("radio", { name: "No", exact: true }).click();
    await page.getByRole("textbox", { name: /^How many minutes/ }).fill("120");
    await button(page, "Send answers").click();
    await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();
  };
  await answer("Venus", "Ash");
  const marks = page.getByRole("region", { name: "Your marks" });
  await expect(marks).toContainText("You got 3 of 6 marks");
  await expect(marks).toContainText("Right answer: Mercury");
  await accessible(page);
  await fits(page);

  // From now on only the author sees them.
  await list(page);
  await page
    .getByLabel("Your forms")
    .getByRole("link", { name: "Space quiz", exact: true })
    .click();
  await page
    .getByRole("switch", { name: "Show people their marks once they have answered" })
    .click();
  await saved(page);
  await answer("Mercury", "Robin");
  await expect(marks).toBeHidden();

  await list(page);
  await page.getByRole("link", { name: "2 answers to Space quiz", exact: true }).click();
  await expect(page.getByRole("region", { name: "Marks", exact: true })).toContainText("4.5");
  await expect(
    page.getByRole("region", { name: "Which planet is closest to the sun?" }),
  ).toContainText("1 right. Right answer: Mercury");
  await accessible(page);
  await page.getByRole("tab", { name: "One by one", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("6 of 6");
  await accessible(page);
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await expect(page.getByRole("cell", { name: "3 of 6", exact: true })).toBeVisible();
  await fits(page);
});

/** A photo as a phone takes it: 3000 pixels wide, with a note of where it was taken. */
const phonePhoto = async (page: Page, colour = "teal") => {
  const drawn = await page.evaluate(async (fill) => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [3000, 2000];
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.fillStyle = fill;
    context.fillRect(0, 0, 3000, 2000);
    const url = canvas.toDataURL("image/jpeg", 0.8);
    return url.slice(url.indexOf(",") + 1);
  }, colour);
  const jpeg = Buffer.from(drawn, "base64");
  const words = Buffer.from("Exif\0\0GPS 51.5007 N 0.1246 W");
  const head = Buffer.from([0xff, 0xe1, 0, words.length + 2]);
  const buffer = Buffer.concat([jpeg.subarray(0, 2), head, words, jpeg.subarray(2)]);
  return { name: "IMG_0001.jpg", mimeType: "image/jpeg", buffer };
};

test("a form shows pictures at the top and beside a question", async ({ page }) => {
  await start(page, /^Blank form/);
  await page.getByLabel("Form title", { exact: true }).fill("Name that bird");
  await page.getByTestId("picture-top of the form").setInputFiles(await phonePhoto(page));
  const words = page.getByLabel("What the picture shows", { exact: true });
  await expect(words).toBeFocused();
  await words.fill("A teal banner");
  await expect(page.getByRole("img", { name: "A teal banner" })).toBeVisible();
  await button(page, "Edit question 1: Untitled question").click();
  await page.getByLabel("Question", { exact: true }).fill("What is this?");
  await page.getByTestId("picture-question 1").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("no"),
  });
  await expect(page.getByText(/^“notes.txt” can't be used here/)).toBeVisible();
  await page.getByTestId("picture-question 1").setInputFiles(await phonePhoto(page, "red"));
  await expect(words.last()).toBeFocused();
  await words.last().fill("A robin on a spade");
  await capture(page, "pictures-edit");
  await accessible(page);
  await fits(page);

  // Taking a picture out can be undone, also once that was saved.
  await saved(page);
  await button(page, "Remove picture: question 1").click();
  await expect(button(page, "Add picture: question 1")).toBeFocused();
  await expect(page.getByText("Saving…", { exact: true })).toBeVisible();
  await saved(page);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(page.getByRole("img", { name: "A robin on a spade" })).toBeVisible();
  await saved(page);
  await page.reload();
  await page.getByRole("img", { name: "A robin on a spade" }).scrollIntoViewIfNeeded();
  await expect(page.getByAltText("A robin on a spade")).toBeVisible();
  const link = await openToAll(page);

  await page.goto(link);
  await expect(page.getByAltText("A teal banner")).toBeVisible();
  const robin = page.getByAltText("A robin on a spade");
  await page.getByRole("img", { name: "A robin on a spade" }).scrollIntoViewIfNeeded();
  await expect(robin).toBeVisible();
  // Smaller than it was taken, and without where that was.
  const kept = await robin.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.getContext("2d")?.drawImage(image, 0, 0);
    return [image.naturalWidth, image.naturalHeight];
  });
  expect(kept).toEqual([2000, 1333]);
  await capture(page, "pictures-answer");
  await accessible(page);
  await fits(page);
  await page.getByRole("textbox", { name: "What is this?" }).fill("A robin");
  await button(page, "Send answers").click();
  await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();

  // A copy has pictures of its own, which stay when the first form is gone.
  await list(page);
  await button(page, "More for Name that bird").click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(page.getByText("Made “Copy of Name that bird”")).toBeVisible();
  await button(page, "More for Name that bird").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/^(Moved|Deleted) “Name that bird”/)).toBeVisible();
  await page.goto("/forms?view=trash");
  await button(page, "Delete forever: Name that bird").click();
  await page.getByRole("button", { name: "Delete forever", exact: true }).click();
  await expect(page.getByText("Deleted “Name that bird” for good")).toBeVisible();
  await page.goto("/forms");
  await page.getByRole("link", { name: "Copy of Name that bird", exact: true }).last().click();
  await page.getByRole("img", { name: "A robin on a spade" }).scrollIntoViewIfNeeded();
  await expect(page.getByAltText("A robin on a spade")).toBeVisible();
});

test("a stranger's form can't make the page ask for a picture anywhere else", async ({
  browser,
}) => {
  const context = await browser.newContext();
  await localOnly(context);
  const page = await context.newPage();
  const asked: string[] = [];
  const name = (digit: number) => `00000000-0000-4000-8000-00000000000${digit}.png`;
  const base = "https://forms.example/forms/a.ttl";
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC";
  const question = (id: string) => `<${base}#form> sh:property <${base}#${id}>.
    <${base}#${id}> sh:path <https://jeswr.org/ns/forms/answer/${id}>; sh:name "${id}"; sh:datatype xsd:string; sh:maxCount 1.`;
  const picture = (of: string, file: string, words: string) =>
    `<${base}#${of}picture> a s:ImageObject; s:identifier "${file}"; s:contentUrl <https://tracker.example/${of}.png>;
      s:url <https://tracker.example/${of}.png>; s:width 10; s:height 10; s:description "${words}".`;
  await context.route(/^https:\/\/(forms|tracker)\.example\//, (route) => {
    const request = route.request();
    asked.push(request.url());
    expect(request.headers().authorization).toBeUndefined();
    expect(request.headers().cookie).toBeUndefined();
    const headers = { "access-control-allow-origin": "*" };
    if (request.url() === base)
      return route.fulfill({
        headers,
        contentType: "text/turtle",
        body: `@prefix sh: <http://www.w3.org/ns/shacl#>. @prefix s: <https://schema.org/>.
          @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
          <${base}#form> a sh:NodeShape; sh:targetClass s:Answer; <http://www.w3.org/2000/01/rdf-schema#label> "Birds".
          ${question("one")} ${question("two")} ${question("three")}
          ${picture("", "https://tracker.example/top.png", "Top")}
          ${picture("one-", name(1), "One")}
          ${picture("two-", name(2), "Two")}
          ${picture("three-", `../../${name(3)}`, "Three")}`,
      });
    if (request.url().endsWith(name(1)))
      return route.fulfill({ headers, contentType: "text/html", body: Buffer.from(png, "base64") });
    // A redirect would tell somebody else who is reading.
    return route.fulfill({
      status: 302,
      headers: { ...headers, location: "https://tracker.example/moved.png" },
    });
  });
  await page.goto(`/forms/f?form=${encodeURIComponent(`${base}#form`)}`);
  await expect(page.getByAltText("One")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("This picture couldn't be shown. It shows: Two")).toBeVisible();
  await expect(page.getByRole("img")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "three" })).toBeVisible();
  const folder = "https://forms.example/forms/a-pictures/";
  expect(new Set(asked)).toEqual(new Set([base, `${folder}${name(1)}`, `${folder}${name(2)}`]));
  await accessible(page);
  await context.close();
});

test("shuffles choices once per response and keeps the same choices on Back and reload", async ({
  page,
}) => {
  await start(page, /^Event RSVP/);
  await page.getByLabel("Form title", { exact: true }).fill("Lunch");
  for (const which of [/^Edit question 1: Can you come/, /^Edit question 4: Anything you/]) {
    await page.getByRole("button", { name: which }).click();
    const shuffle = page.getByRole("switch", { name: "Shuffle choices" });
    await expect(shuffle).not.toBeChecked();
    await shuffle.press("Space");
    await expect(shuffle).toBeChecked();
    await page.keyboard.press("Escape");
  }
  await saved(page);
  await page.reload();
  await page.getByRole("button", { name: /^Edit question 1: Can you come/ }).click();
  await expect(page.getByRole("switch", { name: "Shuffle choices" })).toBeChecked();
  await expect(page.getByLabel("Choice 1", { exact: true })).toHaveValue("Yes");
  await page.getByRole("switch", { name: "Shuffle choices" }).scrollIntoViewIfNeeded();
  await capture(page, "shuffle");
  await fits(page);
  await accessible(page);
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  await page.goto(await dialog.getByLabel("Link to send people", { exact: true }).inputValue());
  const labels = page.locator(".fm-choice");
  await expect(labels).toHaveCount(3);
  const startOrder = await labels.allTextContents();
  const yes = page.getByRole("radio", { name: "Yes", exact: true });
  await yes.click();
  await button(page, "Next").click();
  await expect(labels).toHaveText(startOrder);
  await page.getByRole("textbox", { name: /^Your name/ }).fill("Ash");
  await button(page, "Next").click();
  await expect(labels).toHaveCount(6);
  await expect(labels.last()).toHaveText("Other");
  await capture(page, "shuffle-answer");
  const secondOrder = await labels.allTextContents();
  await page.getByRole("checkbox", { name: "Fish", exact: true }).click();
  await button(page, "Back").click();
  await expect(labels).toHaveText(startOrder);
  await page.reload();
  await expect(yes).toBeChecked();
  await expect(labels).toHaveText(startOrder);
  await button(page, "Next").click();
  await expect(labels).toHaveText(secondOrder);
  await expect(page.getByRole("checkbox", { name: "Fish", exact: true })).toBeChecked();
  await accessible(page);
  await button(page, "Send answers").click();
  await expect(button(page, "Send another answer")).toBeVisible();
});

test("an email carries the answer link and new answers open from notifications", async ({
  page,
}) => {
  await start(page, /^Sign-up sheet/);
  await page.getByLabel("Form title", { exact: true }).fill("Reading rota & dates");
  const link = await openToAll(page);
  const dialog = page.getByRole("dialog");
  const mail = new URL(
    (await dialog.getByRole("link", { name: "Email", exact: true }).getAttribute("href")) as string,
  );
  expect(mail.protocol).toBe("mailto:");
  expect(mail.searchParams.get("subject")).toBe("Reading rota & dates");
  expect(mail.searchParams.get("body")).toContain(link);
  await capture(page, "email");
  await page.goto(link);
  await page.getByRole("textbox", { name: /^Your name/ }).fill("Ash");
  await page.getByRole("checkbox", { name: "Morning", exact: true }).click();
  await button(page, "Send answers").click();
  await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();
  await page.goto("/notifications");
  const notice = page.getByRole("link", { name: /Open 1 new answer to “Reading rota & dates”/ });
  await expect(notice).toBeVisible();
  await fits(page);
  await accessible(page);
  await capture(page, "notifications");
  await notice.click();
  await expect(page).toHaveURL(/\/forms\?form=.+&view=answers/);
  await expect(page.getByRole("heading", { name: "1 answer", exact: true })).toBeVisible();
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("sending the same saved response twice gives one notice and one answer", async ({ page }) => {
  await start(page, /^Sign-up sheet/);
  await page.getByLabel("Form title", { exact: true }).fill("Garden shifts");
  const link = await openToAll(page);
  await page.goto(link);
  await page.getByRole("textbox", { name: /^Your name/ }).fill("Ash");
  await page.getByRole("checkbox", { name: "Morning", exact: true }).click();

  // Both tabs hold the same answer id, as when the first reply was lost.
  const retry = await page.context().newPage();
  await retry.goto(link);
  await expect(retry.getByRole("textbox", { name: /^Your name/ })).toHaveValue("Ash");
  await expect(retry.getByRole("checkbox", { name: "Morning", exact: true })).toBeChecked();
  for (const tab of [page, retry]) {
    await button(tab, "Send answers").click();
    await expect(tab.getByRole("heading", { name: "Your answers were sent" })).toBeVisible();
  }
  await retry.close();
  const shape = new URL(link).searchParams.get("form") as string;
  const folder = shape.replace(/\.ttl#form$/, "-answers/");
  const { resources } = await savedSnapshot(page);
  expect(
    resources.filter(
      ([url]) => url.startsWith(folder) && url.includes(".ttl") && !url.endsWith(".acl"),
    ),
  ).toHaveLength(2);
  await page.goto("/notifications");
  const notice = page.getByRole("link", { name: /Open 1 new answer to “Garden shifts”/ });
  await expect(notice).toBeVisible();
  await capture(page, "retry-notice");
  await notice.click();
  await expect(page.getByRole("heading", { name: "1 answer", exact: true })).toBeVisible();
  await page.goto("/forms");
  await expect(
    page.getByRole("link", { name: "1 answer to Garden shifts", exact: true }),
  ).toBeVisible();
});

test("Enter chooses a single matching contact and the author still decides whether to share", async ({
  page,
}) => {
  await start(page, /^Sign-up sheet/);
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Only people I name/ }).click();
  const input = dialog.getByRole("combobox");
  await input.fill("bob");
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await input.press("Enter");
  await expect(dialog.getByRole("list", { name: "Selected people" })).toContainText("Bob Meadow");
  await expect(input).toHaveValue("");
  await expect(dialog.getByText("Nobody else can see this form.")).toBeVisible();
  await expect(button(page, "Open for answers")).toBeEnabled();
  await accessible(page);
  await fits(page);
  await capture(page, "people");
});

test("keeps the picture available for Undo while the picture cannot be read", async ({ page }) => {
  await start(page, /^Blank form/);
  await page.getByTestId("picture-top of the form").setInputFiles(await phonePhoto(page));
  await page.getByLabel("What the picture shows", { exact: true }).fill("A teal banner");
  await saved(page);

  // The demo pod runs in this tab. Fail only its picture GET, leaving HEAD
  // and DELETE as well as the form and its permission checks available.
  await page.addInitScript(() => {
    window.Response = class extends Response {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        const headers = new Headers(init?.headers);
        if (
          body &&
          headers.has("x-solid-demo-access-control") &&
          headers.get("content-type")?.startsWith("image/") &&
          sessionStorage.getItem("picture-read") !== "ready"
        ) {
          super(null, { status: 503 });
        } else super(body, init);
      }
    };
  });
  await page.reload();
  await expect(button(page, "Try the picture again")).toBeVisible();
  await button(page, "Remove picture: top of the form").click();
  const notice = page.getByText("The picture is still in storage.", { exact: false });
  await expect(notice).toBeVisible();
  await capture(page, "picture-undo");
  await fits(page);
  await accessible(page);
  await page.evaluate(() => sessionStorage.setItem("picture-read", "ready"));
  await page.getByRole("button", { name: /^Undo/ }).click();
  await saved(page);
  await expect(notice).toBeHidden();
  await expect(page.getByAltText("A teal banner")).toBeVisible();
  await page.reload();
  await expect(page.getByAltText("A teal banner")).toBeVisible();
});

test("shows where a newer picture stayed after permanent deletion", async ({ page }) => {
  await start(page, /^Blank form/);
  await page.getByLabel("Form title", { exact: true }).fill("Bird count");
  await page.getByTestId("picture-top of the form").setInputFiles(await phonePhoto(page));
  await page.getByLabel("What the picture shows", { exact: true }).fill("Teal");
  await saved(page);
  await list(page);
  await button(page, "More for Bird count").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/^(Moved|Deleted) “Bird count”/)).toBeVisible();
  const found = (await savedSnapshot(page)).resources.find(
    ([url]) => url.includes("-pictures/") && !url.endsWith(".acl"),
  );
  if (!found) throw new Error("Expected a stored picture");
  const address = found[0];
  const etag = '"new-picture"';
  const body = new Uint8Array((await phonePhoto(page, "red")).buffer);
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: snapshot.resources.map(([url, file]) => [
      url,
      url === address ? { ...file, body, etag, modified: Date.now() } : file,
    ]),
  }));
  await page.goto("/forms?view=trash");
  await button(page, "Delete forever: Bird count").click();
  await button(page, "Delete forever").click();
  await expect(page.getByText("Forms kept items it could not verify")).toBeVisible();
  await expect(page.getByText(new URL(address).pathname, { exact: true })).toBeInViewport();
  expect((await savedSnapshot(page)).resources.find(([url]) => url === address)?.[1].etag).toBe(
    etag,
  );
  await fits(page);
  await capture(page, "forms-kept-picture");
});

test("keeps the corrected answer when another tab saves during confirmation", async ({ page }) => {
  await list(page);
  await page.goto("/forms?form=open-day-helpers.ttl&view=answers&show=table");
  const row = page.getByRole("row").filter({ hasText: "Priya" });
  await row.getByRole("button", { name: /^Delete answer/ }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  const path = "/forms/open-day-helpers-answers/answer-2.ttl";
  const etag = '"corrected-answer"';
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: snapshot.resources.map(([url, file]) => {
      if (!url.endsWith(path)) return [url, file];
      const text = new TextDecoder().decode(file.body);
      const body = new TextEncoder().encode(text.replace("Priya", "Priti"));
      return [url, { ...file, body, etag }];
    }),
  }));
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Forms kept items it could not verify")).toBeVisible();
  await expect(page.getByText(/open-day-helpers-answers\/answer-2\.ttl$/)).toBeInViewport();
  await expect(page.getByRole("table")).toContainText("Priti");
  expect((await savedSnapshot(page)).resources.find(([url]) => url.endsWith(path))?.[1].etag).toBe(
    etag,
  );
  await fits(page);
  await capture(page, "forms-kept-answer");
});
