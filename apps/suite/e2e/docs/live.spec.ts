// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page, test } from "@playwright/test";
import { Doc, encodeStateAsUpdate, XmlElement, XmlText } from "yjs";
import { seedDemoSession } from "../demo-session";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });

test("two tabs follow the same selection and keep both edits", async ({ page, context }, info) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText("Agenda for the morning");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(body(second)).toContainText("Agenda for the morning");
  await expect(page.locator(".suite-presence")).toBeVisible();
  await body(second).click();
  await second.keyboard.press("Control+Home");
  await second.keyboard.press("Control+Shift+ArrowRight");
  const cursor = body(page).locator(".docs-remote-cursor");
  await expect(cursor).toHaveAttribute("aria-hidden", "true");
  await expect(body(page).locator(".docs-remote-selection")).toContainText("Agenda");
  await page.screenshot({ path: `e2e/screenshots/docs-cursor-${info.project.name}.png` });
  const began = await second.evaluate(() => performance.timeOrigin + performance.now());
  await second.keyboard.insertText("Plans ");
  await expect(body(page)).toContainText("Plans ");
  const seen = await page.evaluate(() => performance.timeOrigin + performance.now());
  console.info(`Same browser, input to visible edit in ${Math.round(seen - began)} ms`);
  expect(seen - began).toBeLessThan(3000);
  await body(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" and afternoon");
  await expect(body(second)).toContainText("and afternoon");
  await second.close();
  await expect(cursor).toHaveCount(0);
  await expect(page.locator(".suite-presence")).toHaveCount(0);
  await expect(page.getByText(/^Saved to your pod/).first()).toBeVisible();
  await page.reload();
  await expect(body(page)).toContainText("Plans for the morning and afternoon");
});

type TabMessages = { names: string[]; otherUpdates: number; presence: string[] };

test("browser messages announce a local save or cursor without carrying or accepting document text", async ({
  page,
  context,
}) => {
  test.slow();
  await seedDemoSession(page);
  await page.addInitScript(() => {
    const observed: TabMessages = { names: [], otherUpdates: 0, presence: [] };
    Object.assign(window, { docsMessages: observed });
    const send = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (data: unknown) {
      if (this.name.startsWith("suite.docs:") || this.name.startsWith("y-solid-presence:")) {
        if (!observed.names.includes(this.name)) observed.names.push(this.name);
        if (this.name.startsWith("suite.docs:")) {
          if (data !== null) observed.otherUpdates++;
        } else if (data !== "who") {
          observed.presence.push(
            data instanceof Uint8Array ? new TextDecoder().decode(data) : JSON.stringify(data),
          );
        }
      }
      send.call(this, data);
    };
  });
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText("Train timetable");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(body(other)).toContainText("Train timetable");
  await expect(page.locator(".suite-presence")).toBeVisible();
  await body(page).press("Control+End");
  await page.keyboard.insertText(" in October");
  await page.keyboard.press("Control+Shift+Home");
  await expect(body(other).locator(".docs-remote-selection")).toContainText(
    "Train timetable in October",
  );
  const messages = await page.evaluate(
    () => (window as Window & typeof globalThis & { docsMessages: TabMessages }).docsMessages,
  );
  expect(messages.names.some((name) => name.startsWith("suite.docs:"))).toBe(true);
  expect(messages.names.some((name) => name.startsWith("y-solid-presence:"))).toBe(true);
  expect(messages.otherUpdates).toBe(0);
  expect(messages.presence.join(" ")).toContain("cursor");
  expect(messages.presence.join(" ")).not.toMatch(/timetable|October/);

  // A well-formed edit is still only a signal to read the local copy.
  const stranger = new Doc();
  const paragraph = new XmlElement("paragraph");
  const text = new XmlText();
  stranger.getXmlFragment("prosemirror").insert(0, [paragraph]);
  paragraph.insert(0, [text]);
  text.insert(0, "Uninvited change");
  const bytes = Array.from(encodeStateAsUpdate(stranger));
  stranger.destroy();
  await page.evaluate(
    ({ names, bytes }) => {
      for (const name of names) {
        const channel = new BroadcastChannel(name);
        const data = new Uint8Array(bytes);
        channel.postMessage(data);
        channel.postMessage({ from: "someone", data, update: data });
        channel.close();
      }
    },
    { names: messages.names, bytes },
  );
  await body(other).press("Control+End");
  await other.keyboard.insertText(" and November");
  await expect(body(page)).toHaveText("Train timetable in October and November");
  await expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 15_000 });
  await other.close();
  await page.reload();
  await expect(body(page)).toHaveText("Train timetable in October and November");
});
