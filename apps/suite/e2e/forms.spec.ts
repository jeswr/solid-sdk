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

test("make a form from the keyboard, with an own answer and a section that follows from an answer", async ({
  page,
}) => {
  await start(page, /^Blank form/);
  await page.keyboard.type("Allotment open day");
  // Every question can be added and written without leaving the keyboard.
  await page.getByRole("button", { name: /^Edit question 1/ }).press("Enter");
  await expect(page.getByLabel("Question", { exact: true })).toBeFocused();
  await page.keyboard.type("Will you come?");
  await page.getByRole("combobox", { name: "Answer type" }).click();
  await page.getByRole("option", { name: "One choice", exact: true }).click();
  await page.getByLabel("Question", { exact: true }).press("Enter");
  await expect(page.getByLabel("Choice 1", { exact: true })).toBeFocused();
  await page.keyboard.type("Yes");
  await page.keyboard.press("Enter");
  await page.keyboard.type("No");
  await button(page, "Add “Other”").click();
  await expect(page.getByText("People write their own answer")).toBeVisible();
  await page.getByRole("switch", { name: "Needs an answer" }).click();
  await accessible(page);

  await button(page, "Add section").click();
  await page.keyboard.type("Food");
  await page.getByRole("combobox", { name: "Who is asked this section" }).click();
  await page.getByRole("option", { name: "It depends on “Will you come?”" }).click();
  const asked = page.getByRole("group", { name: "Asked if the answer is" });
  await expect(asked.getByRole("checkbox", { name: "Yes" })).toBeChecked();
  await asked.getByRole("checkbox", { name: "Yes" }).click();
  await expect(page.getByText("Choose at least one answer.", { exact: false })).toBeVisible();
  await asked.getByRole("checkbox", { name: "Yes" }).click();
  await button(page, "Add question to this section").click();
  await page.keyboard.type("What do you eat?");
  await page.getByRole("switch", { name: "Needs an answer" }).click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.keyboard.type("Any allergies?");
  await accessible(page);
  // A deleted section comes back with its questions and its rule.
  await button(page, "Delete section Food, keeping its questions").click();
  await expect(asked).toBeHidden();
  await button(page, "Undo").click();
  await expect(asked.getByRole("checkbox", { name: "Yes" })).toBeChecked();
  await saved(page);
  await page.reload();
  await expect(asked.getByRole("checkbox", { name: "Yes" })).toBeChecked();

  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  const eat = page.getByRole("textbox", { name: /^What do you eat\?/ });
  await expect(page.getByRole("radio", { name: "Yes", exact: true })).toBeVisible();
  await expect(eat).toBeHidden();
  await page.getByRole("radio", { name: "Yes", exact: true }).click();
  await expect(eat).toBeVisible();
  await accessible(page);
  await button(page, "Check answers").click();
  await expect(eat).toBeFocused();
  // Writing beside "Other" chooses it, and the section is no longer asked or needed.
  await page.getByRole("textbox", { name: "Other: your answer" }).fill("Only in the morning");
  await expect(page.getByRole("radio", { name: "Other", exact: true })).toBeChecked();
  await expect(eat).toBeHidden();
  await expect(page.getByText("needs another look", { exact: false })).toBeHidden();
  await button(page, "Check answers").click();
  await expect(page.getByText("needs another look", { exact: false })).toBeHidden();
});

test("hand on the link or its QR code, and find the new answers in a chart and in Sheets", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await start(page, /^Event RSVP/);
  await page.getByLabel("Form title", { exact: true }).fill("Harvest supper");
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  const link = await dialog.getByLabel("Link to send people", { exact: true }).inputValue();
  const code = dialog.getByRole("button", { name: "QR code", exact: true });
  await code.click();
  await expect(dialog.getByRole("img", { name: "QR code that opens the form" })).toBeVisible();
  await accessible(page);
  const downloaded = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save as a picture", exact: true }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("harvest-supper-qr-code.png");
  const png = Buffer.concat(await (await file.createReadStream()).toArray());
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  // Browsers that can read a code find the link in the picture we saved.
  const read = await page
    .evaluate(async (base64) => {
      if (!("BarcodeDetector" in window)) return undefined;
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${base64}`)).blob(),
      );
      const Detector = window.BarcodeDetector as new (
        options: object,
      ) => {
        detect(image: ImageBitmap): Promise<{ rawValue: string }[]>;
      };
      return (await new Detector({ formats: ["qr_code"] }).detect(bitmap))[0]?.rawValue;
    }, png.toString("base64"))
    .catch(() => undefined);
  if (read !== undefined) expect(read).toBe(link);
  await page.keyboard.press("Escape");
  await button(page, "Copy link").click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  for (const [name, diet] of [
    ["Robin", "Celery"],
    ["Sam", undefined],
  ]) {
    await page.goto(link);
    await page.getByRole("textbox", { name: /^Your name/ }).fill(name as string);
    if (diet) {
      await page.getByRole("radio", { name: "Yes", exact: true }).click();
      await page.getByRole("checkbox", { name: "Nuts", exact: true }).click();
      await page.getByRole("textbox", { name: "Other: your answer" }).fill(diet);
      await expect(page.getByRole("checkbox", { name: "Other", exact: true })).toBeChecked();
    } else await page.getByRole("radio", { name: "No", exact: true }).click();
    await button(page, "Send answers").click();
    await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();
  }

  // The author is told, on the list and in the suite's notifications.
  await list(page);
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Harvest supper", exact: true }) });
  await expect(card).toContainText("2 new");
  await expect(card).toContainText("Edited now");
  // A panel beside the bell on a computer, a page of its own on a phone.
  await page
    .getByRole("button", { name: /^Notifications/ })
    .or(page.getByRole("link", { name: /^Notifications/ }))
    .filter({ visible: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Open 2 new answers to “Harvest supper”", exact: true }),
  ).toBeVisible();
  if (page.url().includes("/notifications")) await list(page);
  else await page.keyboard.press("Escape");
  await card.getByRole("link", { name: /^2 answers to Harvest supper/ }).click();
  await expect(page.getByText("2 new", { exact: true }).first()).toBeVisible();
  const diets = page.getByRole("region", { name: "Anything you don't eat?" });
  await expect(diets).toContainText("1 of 2 answered");
  await expect(diets.getByRole("listitem").filter({ hasText: "Other" })).toContainText("100%");
  await expect(diets).toContainText("Celery");
  await accessible(page);
  await page.getByRole("tab", { name: "One by one", exact: true }).click();
  // Sam can't come, so nobody asked Sam about food.
  await expect(page.getByRole("article")).toContainText("Not asked");
  await button(page, "Older answer").click();
  await expect(page.getByRole("article")).toContainText("Celery");

  await button(page, "Open in Sheets").click();
  await expect(page).toHaveURL(/\/sheets\/s\//, { timeout: 60_000 });
  await expect(page).toHaveTitle(/Harvest supper \(answers\)/, { timeout: 60_000 });
  // They have been looked at now.
  await list(page);
  await expect(card).toContainText("2 answers");
  await expect(card).not.toContainText("new");
});

test("somebody with no account answers, and what they started stays for the visit only", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const form = "https://forms.example/alice/forms/tea.ttl";
  const sent: { url: string; body: string; headers: Record<string, string> }[] = [];
  await context.route("https://forms.example/**", (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
      "access-control-expose-headers": "*",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.url() === form && request.method() === "GET")
      return route.fulfill({
        status: 200,
        headers: { ...headers, "content-type": "text/turtle", etag: '"1"' },
        body: `@prefix sh: <http://www.w3.org/ns/shacl#>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>. @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.
<#form> a sh:NodeShape; rdfs:label "Tea on Sunday"; sh:targetClass <https://schema.org/Answer>;
  sh:property [ a sh:PropertyShape; sh:path <https://jeswr.org/ns/forms/answer/name>; sh:name "Your name"; sh:datatype xsd:string; sh:minCount 1; sh:maxCount 1; sh:order 0 ].`,
      });
    if (request.method() === "PUT" || request.method() === "POST") {
      sent.push({
        url: request.url(),
        body: request.postData() ?? "",
        headers: request.headers(),
      });
      return route.fulfill({ status: 201, headers: { ...headers, location: `${form}-x` } });
    }
    return route.fulfill({ status: 404, headers });
  });
  const link = `/forms/f?form=${encodeURIComponent(`${form}#form`)}`;
  const name = page.getByRole("textbox", { name: /^Your name/ });
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "Tea on Sunday" })).toBeVisible({
    timeout: 60_000,
  });
  await accessible(page);
  // A chat that shows the link says what it is for, before anything of the form is read.
  const seen = await (await context.request.get(link)).text();
  expect(seen).toContain('property="og:title" content="You&#x27;re invited to answer a form"');
  await name.fill("Robin");
  await page.reload();
  await expect(name).toHaveValue("Robin", { timeout: 60_000 });
  // The next person at this computer opens the same link and finds it empty.
  const next = await context.newPage();
  await next.goto(link);
  await expect(next.getByRole("textbox", { name: /^Your name/ })).toHaveValue("", {
    timeout: 60_000,
  });
  expect(await next.evaluate(() => JSON.stringify(localStorage))).not.toContain("Robin");
  await next.close();
  await button(page, "Send answers").click();
  await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeFocused();
  expect(sent.some(({ body }) => body.includes("Robin"))).toBe(true);
  for (const { url, headers } of sent) {
    expect(url).toMatch(/^https:\/\/forms\.example\/alice\/forms\/tea-answers\//);
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
  }
  await context.close();
});
