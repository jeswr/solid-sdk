// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Forms on a real server: who can answer, who can read the answers, and what closing a form stops.

import { type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, newContext, pageErrors, type SignedIn, settled, signedIn } from "./people";

/** No page in a journey may throw. Refusals are not failures here: they are what is tested. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const TITLE = "Swap day";
const QUESTION = "What will you bring?";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Alice writes a form with one question that needs an answer, and comes back to it. */
async function writeForm(alice: SignedIn) {
  const page = await alice.context.newPage();
  await page.goto("/forms");
  await page.getByRole("button", { name: /^Blank form/ }).click();
  await page.getByLabel("Form title", { exact: true }).fill(TITLE);
  await page.getByRole("button", { name: /^Edit question 1/ }).click();
  await page.getByLabel("Question", { exact: true }).fill(QUESTION);
  await page.getByRole("switch", { name: "Needs an answer" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await settled(page);
  await page.reload();
  await expect(button(page, `Edit question 1: ${QUESTION}`)).toBeVisible();
  return page;
}
/** Choose who can answer, open the form, and hand over the link and the addresses behind it. */
async function openTo(page: Page, audience: RegExp, name?: string) {
  await button(page, "Share").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: audience }).click();
  if (name) {
    await dialog.getByRole("combobox").fill(name);
    await dialog.getByRole("combobox").press("Enter");
  }
  await dialog.getByRole("button", { name: "Open for answers", exact: true }).click();
  const link = await dialog.getByLabel("Link to send people", { exact: true }).inputValue();
  await page.keyboard.press("Escape");
  const form = (new URL(link).searchParams.get("form") as string).split("#")[0] as string;
  return { link, form, folder: form.replace(/\.ttl$/, "-answers/") };
}
async function answer(page: Page, words: string) {
  await page.getByRole("textbox", { name: QUESTION }).fill(words);
  await button(page, "Send answers").click();
}
const sent = (page: Page) =>
  expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeVisible();
/** Ask the server directly, as this page's visitor and without the suite's own rules. */
const status = (page: Page, url: string, method = "GET") =>
  page.evaluate(
    async ([url, method]) =>
      (
        await fetch(url, {
          method,
          credentials: "omit",
          cache: "no-store",
          ...(method === "PUT" || method === "POST"
            ? { body: "", headers: { "content-type": "text/turtle" } }
            : {}),
        })
      ).status,
    [url, method] as const,
  );

test("a form open to anyone takes answers that only its author can read, until it closes", async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
  const page = await writeForm(alice);
  const { link, form, folder } = await openTo(page, /^Anyone with the link/);

  const visitorContext = await newContext(browser);
  const visitor = await visitorContext.newPage();
  await test.step("a visitor with no account answers", async () => {
    await visitor.goto(link);
    await expect(visitor.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
    await expect(visitor.getByText("Other people who answer can't see them.")).toBeVisible();
    await button(visitor, "Send answers").click();
    await expect(visitor.getByText("Please answer this question.")).toBeVisible();
    await visitor.getByRole("textbox", { name: QUESTION }).fill("Garlic");
    // Answers survive a closed tab until they are sent.
    await visitor.reload();
    await expect(visitor.getByRole("textbox", { name: QUESTION })).toHaveValue("Garlic");
    await button(visitor, "Send answers").click();
    await sent(visitor);
  });
  const theirs = await bob.context.newPage();
  await test.step("Bob answers while signed in, and says who he is", async () => {
    const credentials: string[] = [];
    theirs.on("request", (request) => {
      if (request.url().startsWith(alice.person.storage) && request.headers().authorization)
        credentials.push(request.url());
    });
    await theirs.goto(link);
    await theirs.getByRole("checkbox", { name: /Tell them who I am/ }).click();
    await answer(theirs, "Leeks");
    await sent(theirs);
    // An open form needs no account, so his is never sent to Alice's storage.
    expect(credentials).toEqual([]);
  });
  await test.step("The author sees new arrivals before opening any answer", async () => {
    const notices = await alice.context.newPage();
    const reads: string[] = [];
    notices.on("request", (request) => {
      if (request.url().startsWith(folder) && request.url() !== folder) reads.push(request.url());
    });
    await notices.goto("/notifications");
    await expect(
      notices.getByRole("link", { name: `Open 2 new answers to “${TITLE}”` }),
    ).toBeVisible();
    expect(reads).toEqual([]);
    await notices.close();
  });
  const names: string[] = [];
  await test.step("Alice reads both", async () => {
    page.on("request", (request) => {
      if (request.url().startsWith(folder) && request.url() !== folder) names.push(request.url());
    });
    const answers = page.getByRole("tab", { name: /^Answers/ });
    await answers.click();
    await expect(answers).toHaveAttribute("aria-selected", "true");
    await page.reload();
    await expect(page.getByRole("heading", { name: "2 answers", exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Table", exact: true }).click();
    const table = page.getByRole("table");
    await expect(table).toContainText("Garlic");
    await expect(table).toContainText("Leeks");
    // The newest is Bob's. Who he said he is comes with the address he gave, unchecked.
    await page.getByRole("tab", { name: "One by one", exact: true }).click();
    await expect(page.getByRole("article")).toContainText(bob.person.webId);
    await expect(page.getByRole("article")).toContainText("This hasn't been checked.");
    expect(names.length).toBeGreaterThan(1);
  });
  await test.step("nobody else can list, read, change or delete them", async () => {
    const stored = names.find((name) => name.endsWith(".ttl")) as string;
    expect(await status(visitor, form)).toBe(200);
    for (const [url, method] of [
      [folder, "GET"],
      [folder, "HEAD"],
      [folder, "DELETE"],
      [stored, "GET"],
      [stored, "HEAD"],
      [stored, "PUT"],
      [stored, "DELETE"],
      [`${folder}.acl`, "GET"],
      [`${folder}mine.ttl`, "PUT"],
      [form, "PUT"],
      [`${form}.acl`, "GET"],
      [new URL(".", form).href, "GET"],
    ] as const)
      expect(await status(visitor, url, method), `${method} ${url}`).toBe(401);
  });
  await test.step("closing the form refuses new answers and keeps the old ones", async () => {
    await button(visitor, "Send another answer").click();
    await visitor.getByRole("textbox", { name: QUESTION }).fill("Too late");
    await button(page, "Share").click();
    await button(page, "Stop taking answers").click();
    await expect(page.getByText("Nobody else can see this form.")).toBeVisible();
    await page.keyboard.press("Escape");
    await button(visitor, "Send answers").click();
    await expect(visitor.getByText("This form isn't taking answers any more.")).toBeVisible();
    await expect(visitor.getByRole("textbox", { name: QUESTION })).toHaveValue("Too late");
    expect(await status(visitor, folder, "POST")).toBe(401);
    expect(await status(visitor, form)).toBe(401);
    await visitor.reload();
    await expect(
      visitor.getByRole("heading", { name: "This form isn't open to everyone" }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "2 answers", exact: true })).toBeVisible();
  });
  await Promise.all([alice.context, bob.context, visitorContext].map((context) => context.close()));
});

test("a form for one person asks before using their account, and refuses everyone else", async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
  const page = await writeForm(alice);
  const { link, folder } = await openTo(page, /^Only people I name/, bob.person.webId);

  const visitorContext = await newContext(browser);
  const visitor = await visitorContext.newPage();
  await visitor.goto(link);
  await expect(visitor.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  expect(await status(visitor, folder, "POST")).toBe(401);

  const theirs = await bob.context.newPage();
  const credentials: string[] = [];
  theirs.on("request", (request) => {
    if (request.url().startsWith(alice.person.storage) && request.headers().authorization)
      credentials.push(request.url());
  });
  await theirs.goto(link);
  const agree = button(theirs, "Open with your account");
  await expect(agree).toBeVisible();
  expect(credentials).toEqual([]);
  await agree.click();
  await answer(theirs, "Quinces");
  await sent(theirs);

  await page.getByRole("tab", { name: /^Answers/ }).click();
  await expect(page.getByText("Quinces").first()).toBeVisible();
  await Promise.all([alice.context, bob.context, visitorContext].map((context) => context.close()));
});

test("a form decides what to ask, takes own answers, and closes for good after its last day", async ({
  browser,
}) => {
  const alice = await signedIn(browser, "Alice");
  const page = await alice.context.newPage();
  await page.goto("/forms");
  await page.getByRole("button", { name: /^Event RSVP/ }).click();
  await page.getByLabel("Form title", { exact: true }).fill("Barn dance");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const { link, form, folder } = await openTo(page, /^Anyone with the link/);

  const visitorContext = await newContext(browser);
  const visitor = await visitorContext.newPage();
  await visitor.goto(link);
  await visitor.getByRole("radio", { name: "Yes", exact: true }).click();
  await visitor.getByRole("textbox", { name: /^Your name/ }).fill("Ash");
  await button(visitor, "Next").click();
  await visitor.getByRole("checkbox", { name: "Other", exact: true }).click();
  await visitor.getByRole("textbox", { name: /^Your own answer/ }).fill("Celery");
  await button(visitor, "Send answers").click();
  await sent(visitor);
  await expect(visitor.getByText("Thanks for letting us know!")).toBeVisible();

  await page.goto("/forms");
  await expect(page.getByText("1 new", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /^1 answer to Barn dance/ }).click();
  await expect(page.getByText("Celery", { exact: true })).toBeVisible();

  // The day passes while the form is open. Everyone is told, and the next time its author looks
  // the server stops taking answers as well.
  await page.getByRole("tab", { name: "Questions", exact: true }).click();
  await page.getByLabel("Last day for answers (optional)").fill("2020-05-01");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await settled(page);
  await visitor.reload();
  await expect(visitor.getByText(/took answers until/)).toBeVisible();
  await page.goto("/forms");
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  await expect.poll(() => status(visitor, folder, "POST")).toBe(401);
  expect(await status(visitor, form)).toBe(401);
  await Promise.all([alice.context, visitorContext].map((context) => context.close()));
});

test("a quiz keeps its right answers, and the files people send, from everyone but its author", async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
  const page = await alice.context.newPage();
  await page.goto("/forms");
  await page.getByRole("button", { name: /^Quiz/ }).click();
  await page.getByLabel("Form title", { exact: true }).fill("Night sky");
  await page
    .getByRole("switch", { name: "Show people their marks once they have answered" })
    .click();
  await button(page, "Add question").click();
  await page.getByLabel("Question", { exact: true }).fill("Your drawing");
  await page.getByRole("combobox", { name: "Answer type" }).click();
  await page.getByRole("option", { name: "File upload", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const { link, form, folder } = await openTo(page, /^Anyone with the link/);
  const marks = new URL(`marks/${form.split("/").at(-1)}`, form).href;

  const visitorContext = await newContext(browser);
  const visitor = await visitorContext.newPage();
  await test.step("the form that people read doesn't give the answers away", async () => {
    await visitor.goto(link);
    const read = await visitor.evaluate(async (url) => (await fetch(url)).text(), form);
    expect(read).toContain("Mercury");
    expect(read).not.toMatch(/acceptedAnswer|AssessAction|"120"/);
    const theirs = await bob.context.newPage();
    await theirs.goto(link);
    for (const person of [visitor, theirs])
      for (const url of [marks, new URL(".", marks).href, `${marks}.acl`])
        expect(await status(person, url), url).toBe(401);
  });

  const files: string[] = [];
  await test.step("a visitor sends a file with their answers", async () => {
    visitor.on("response", (response) => {
      const at = response.headers().location;
      if (response.request().method() === "POST" && at)
        files.push(new URL(at, response.url()).href);
    });
    await visitor.getByRole("textbox", { name: /^Your name/ }).fill("Ash");
    await visitor.getByRole("radio", { name: "Mercury", exact: true }).click();
    await visitor.locator("input[type=file]").setInputFiles({
      name: "moon <b>.html",
      mimeType: "text/html",
      buffer: Buffer.from("<script>alert(1)</script>"),
    });
    await button(visitor, "Send answers").click();
    await sent(visitor);
    await expect(visitor.getByRole("region", { name: "Your marks" })).toBeHidden();
    const stored = files.filter((url) => url.startsWith(folder) && url.includes("-file-"));
    expect(stored).toHaveLength(1);
    for (const method of ["GET", "HEAD", "PUT", "DELETE"])
      expect(await status(visitor, stored[0] as string, method), method).toBe(401);
  });

  await test.step("only the author sees the marks and the file, which is never run", async () => {
    await page.goto("/forms");
    await page.getByRole("link", { name: /^1 answer to Night sky/ }).click();
    await page.getByRole("tab", { name: "One by one", exact: true }).click();
    const article = page.getByRole("article");
    await expect(article).toContainText(/of 4/);
    const type = page.waitForResponse((response) => response.url().includes("-file-"));
    const downloaded = page.waitForEvent("download");
    await article.getByRole("button", { name: /^Download moon/ }).click();
    expect((await type).headers()["content-type"]).toContain("application/octet-stream");
    const file = await downloaded;
    expect(Buffer.concat(await (await file.createReadStream()).toArray()).toString()).toBe(
      "<script>alert(1)</script>",
    );
  });
  await Promise.all([alice.context, bob.context, visitorContext].map((context) => context.close()));
});

test("a form's pictures are seen by whoever can see the form, and by nobody else", async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
  const page = await writeForm(alice);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC",
    "base64",
  );
  const add = async (words: string) => {
    await page
      .getByTestId("picture-top of the form")
      .setInputFiles({ name: "stall.png", mimeType: "image/png", buffer: png });
    // The button has this name again once the new picture is in the form. Until then the words
    // would be said of the one it replaces, which is still shown and saved.
    await expect(button(page, "Replace picture: top of the form")).toBeEnabled();
    await page.getByLabel("What the picture shows", { exact: true }).fill(words);
    await expect(page.getByAltText(words)).toBeVisible();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await settled(page);
  };
  await add("The swap stall");
  const { link, form } = await openTo(page, /^Anyone with the link/);
  const pictures = form.replace(/\.ttl$/, "-pictures/");

  const visitorContext = await newContext(browser);
  const visitor = await visitorContext.newPage();
  const theirs = await bob.context.newPage();
  const asked: string[] = [];
  visitor.on("request", (request) => {
    if (request.url().startsWith(pictures)) asked.push(request.url());
  });
  await test.step("a visitor sees it, and can't change it or put another there", async () => {
    await visitor.goto(link);
    await expect(visitor.getByAltText("The swap stall")).toBeVisible();
    const [first] = asked as [string];
    expect(await status(visitor, first)).toBe(200);
    for (const [url, method] of [
      [first, "PUT"],
      [first, "DELETE"],
      [pictures, "POST"],
      [pictures, "DELETE"],
      [`${pictures}.acl`, "GET"],
    ] as const)
      expect(await status(visitor, url, method), `${method} ${url}`).toBe(401);
  });
  await test.step("a replaced picture is gone, and the new one is seen", async () => {
    await add("The new stall");
    expect(await status(visitor, asked[0] as string)).toBe(404);
    await visitor.reload();
    await expect(visitor.getByAltText("The new stall")).toBeVisible();
  });
  const last = asked.at(-1) as string;
  await test.step("only the person it is opened to sees it after that", async () => {
    await button(page, "Share").click();
    await button(page, "Stop taking answers").click();
    await expect(page.getByText("Nobody else can see this form.")).toBeVisible();
    await page.keyboard.press("Escape");
    for (const url of [last, pictures]) expect(await status(visitor, url), url).toBe(401);
    await openTo(page, /^Only people I name/, bob.person.webId);
    expect(await status(visitor, last)).toBe(401);
    await theirs.goto(link);
    await button(theirs, "Open with your account").click();
    await expect(theirs.getByAltText("The new stall")).toBeVisible();
  });
  await test.step("a form in Trash shows it to nobody", async () => {
    await page.goto("/forms");
    await button(page, `More for ${TITLE}`).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByText(`More for ${TITLE}`)).toBeHidden();
    await settled(page);
    await theirs.reload();
    await expect(theirs.getByAltText("The new stall")).toBeHidden();
    expect(await status(visitor, last)).toBe(401);
  });
  await Promise.all([alice.context, bob.context, visitorContext].map((context) => context.close()));
});
