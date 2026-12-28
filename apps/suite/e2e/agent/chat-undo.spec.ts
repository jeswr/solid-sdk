// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// The demo's own agent answers here. The other agent specs play the agent themselves.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

const box = (page: Page) => page.getByRole("textbox", { name: "Message your agent" });
const log = (page: Page) => page.getByRole("log");
const list = (page: Page) => page.getByRole("complementary", { name: "Conversations" });
const row = (page: Page, title: string | RegExp) =>
  list(page).getByRole("listitem").filter({ hasText: title });
async function showList(page: Page) {
  const back = page.getByRole("link", { name: "All conversations", exact: true });
  if (await back.isVisible()) await back.click();
}
async function deleteRow(page: Page, title: string) {
  await showList(page);
  await list(page)
    .getByRole("button", { name: `Options for ${title}` })
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
}
/** What the pod holds with this in its address. */
const inPod = (page: Page, part: string) =>
  page.evaluate(
    (part) =>
      (window.__suiteDemoPod?.snapshot().resources ?? [])
        .map(([url]) => url)
        .filter((url) => url.includes(part))
        .sort(),
    part,
  );
/** A conversation with a file and an answer, open on the screen. */
async function start(page: Page) {
  await page.goto("/agent/chat?new=1");
  await page.getByLabel("Choose pictures or files").setInputFiles({
    name: "beds.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Beans, peas"),
  });
  await box(page).fill("Plan the garden");
  await box(page).press("Enter");
  await expect(log(page).getByRole("button", { name: "Save beds.txt" })).toBeVisible();
  await expect(page).toHaveURL(/\/agent\/chat\/c\//);
  await expect(log(page).getByRole("button", { name: "Copy message" })).toHaveCount(2);
  return new URL(page.url()).pathname.split("/").at(-1) as string;
}

test("a deleted conversation comes back whole with Undo", async ({ page }) => {
  const slug = await start(page);
  const before = await inPod(page, `/conversations/${slug}/`);
  await box(page).fill("Half a thou");
  await deleteRow(page, "Plan the garden");

  await expect(page.getByText("Deleted “Plan the garden”", { exact: true })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(row(page, "Plan the garden")).toHaveCount(0);
  await expect(page).toHaveURL(/\/agent\/chat$/);
  await expect.poll(() => inPod(page, `/conversations/${slug}/`)).toEqual([]);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  // It was open, so it opens again, with what was being written. A phone shows the list or the
  // conversation, so there it had been left before it was deleted.
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await row(page, "Plan the garden").getByRole("link").click();
  }
  await expect(page).toHaveURL(new RegExp(`/agent/chat/c/${slug}$`));
  await expect(log(page).getByRole("button", { name: "Save beds.txt" })).toBeVisible();
  await expect(box(page)).toHaveValue("Half a thou");
  await expect.poll(() => inPod(page, `/conversations/${slug}/`)).toEqual(before);
  await expect(log(page).getByRole("button", { name: "Copy message" })).toHaveCount(2);
  await page.reload();
  await expect(log(page).getByRole("button", { name: "Save beds.txt" })).toBeVisible();
  await showList(page);
  await expect(row(page, "Plan the garden")).toBeVisible();
});

test("a failed deletion immediately brings back unsent words, once even after Undo", async ({
  page,
}) => {
  const slug = await start(page);
  await box(page).fill("Keep these words");
  await page.evaluate((slug) => {
    const pod = window.__suiteDemoPod as unknown as { fetch: typeof fetch };
    const real = pod.fetch;
    pod.fetch = async (input, init) =>
      init?.method === "DELETE" && String(input).includes(`/${slug}/`)
        ? new Response(null, { status: 503 })
        : real(input, init);
  }, slug);
  await deleteRow(page, "Plan the garden");
  await expect(page.getByText(/wasn't deleted completely/)).toBeVisible();
  // Nobody is taken away from the screen they are on: the words wait in the conversation.
  await row(page, "Plan the garden").getByRole("link").click();
  await expect(box(page)).toHaveValue("Keep these words");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(box(page)).toHaveValue("Keep these words");
  await expect(log(page).getByRole("button", { name: "Copy message" })).toHaveCount(2);
});

test("Delete waits for a message on its way and Undo keeps that message", async ({ page }) => {
  const slug = await start(page);
  await page.evaluate((slug) => {
    const pod = window.__suiteDemoPod as unknown as { fetch: typeof fetch };
    const real = pod.fetch;
    pod.fetch = async (input, init) => {
      // Only the first time: Undo writes it again.
      const held = document.body.dataset.savingMessage !== undefined;
      if (init?.method === "PUT" && String(input).endsWith(`/${slug}/2.ttl`) && !held) {
        document.body.dataset.savingMessage = "yes";
        await new Promise<void>((resolve) =>
          window.addEventListener("save-message", () => resolve(), { once: true }),
        );
        document.body.dataset.savingMessage = "no";
      }
      if (init?.method === "DELETE" && document.body.dataset.savingMessage === "yes")
        document.body.dataset.deletedTooSoon = "yes";
      return real(input, init);
    };
  }, slug);
  await box(page).fill("One last thing");
  await box(page).press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-saving-message", "yes");
  await deleteRow(page, "Plan the garden");
  await expect(row(page, "Plan the garden")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("save-message")));
  await expect(page.locator("body")).not.toHaveAttribute("data-deleted-too-soon", "yes");
  await expect(page.getByText("Deleted “Plan the garden”", { exact: true })).toBeVisible();
  await expect.poll(() => inPod(page, `/conversations/${slug}/`)).toEqual([]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => inPod(page, `/${slug}/2.ttl`)).toHaveLength(1);
  if (!(await box(page).isVisible())) {
    await row(page, "Plan the garden").getByRole("link").click();
  }
  await expect(log(page).getByText("One last thing", { exact: true })).toHaveCount(1);
});

test("deleting asks first when the conversation couldn't be brought back", async ({ page }) => {
  const slug = await start(page);
  // Something that Chat didn't put there and doesn't know.
  await page.evaluate(async (slug) => {
    const pod = window.__suiteDemoPod;
    const file = pod?.snapshot().resources.find(([url]) => url.includes(`/${slug}/0.ttl`))?.[0];
    await pod?.fetch(new URL("drawings/", file).href, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
    });
  }, slug);
  await deleteRow(page, "Plan the garden");
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("can't be brought back");
  await question.getByRole("button", { name: "Cancel" }).click();
  const options = list(page).getByRole("button", { name: "Options for Plan the garden" });
  await expect(options).toBeFocused();
  expect(await inPod(page, `/${slug}/0.ttl`)).toHaveLength(1);
  await deleteRow(page, "Plan the garden");
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Conversation deleted", { exact: true })).toBeVisible();
  await expect(row(page, "Plan the garden")).toHaveCount(0);
  await expect.poll(() => inPod(page, `/conversations/${slug}/`)).toEqual([]);
});
