// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// The page and what surrounds it: the phone's keyboard, an upright tablet, a dark screen, the
// "@" list, the formatting bar's keys and what the save status says out loud.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

async function start(page: Page) {
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await expect(body).toBeFocused({ timeout: 30_000 });
  return body;
}
const box = async (locator: Locator) => {
  const value = await locator.boundingBox();
  if (!value) throw new Error("Not on the screen");
  return value;
};
const formatting = (page: Page) => page.getByRole("toolbar", { name: "Formatting", exact: true });
/** Where the caret is on the screen. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const range = getSelection()?.getRangeAt(0).cloneRange() as Range;
    const { left, top, bottom } = range.getClientRects()[0] ?? range.getBoundingClientRect();
    return { left, top, bottom };
  });
const viewMenu = async (page: Page) => {
  await page.getByRole("menuitem", { name: "View", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Show outline" })).toBeVisible();
};

test("on a phone the formatting bar sits on the keyboard, clear of the line being typed", async ({
  page,
}) => {
  const { width } = page.viewportSize() as { width: number };
  test.skip(width > 767, "Phones only");
  const body = await start(page);
  for (let line = 1; line <= 30; line++) {
    await page.keyboard.insertText(`Line ${line}`);
    await page.keyboard.press("Enter");
  }
  await body.getByText("Line 24", { exact: true }).click();
  // The app's shell sets this mark while the keyboard shortens the page, and hides its tab bar.
  await page.evaluate(() => document.documentElement.setAttribute("data-phone-keyboard", ""));
  await page.setViewportSize({ width, height: 380 });
  await expect(page.locator(".suite-bottom-tabs")).toBeHidden();
  const bar = await box(formatting(page));
  expect(Math.abs(bar.y + bar.height - 380)).toBeLessThanOrEqual(1);
  await expect.poll(async () => (await caret(page)).bottom).toBeLessThanOrEqual(bar.y);
  await page.keyboard.press("End");
  for (let line = 1; line <= 12; line++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`New ${line}`);
    const { bottom } = await box(body.getByText(`New ${line}`, { exact: true })).then((at) => ({
      bottom: at.y + at.height,
    }));
    expect(bottom).toBeLessThanOrEqual(bar.y + 1);
  }
});

test("an upright tablet shows the whole width of the page, with the outline one tap away", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  const body = await start(page);
  await page.keyboard.insertText(
    "A long line that fills the page from one edge to the other. ".repeat(4),
  );
  const wrap = page.locator(".docs-page-wrap");
  const sideways = () => wrap.evaluate((element) => element.scrollWidth - element.clientWidth);
  await expect(page.getByRole("button", { name: "Show outline" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Document outline" })).toBeHidden();
  expect(await sideways()).toBeLessThanOrEqual(0);
  const words = await box(body);
  expect(words.x + words.width).toBeLessThanOrEqual(820);
  await page.screenshot({ path: "../../artifacts/screens/docs/tablet.png" });
  await page.getByRole("button", { name: "Show outline" }).click();
  await expect(page.getByRole("navigation", { name: "Document outline" })).toBeVisible();
  expect(await sideways()).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1080, height: 800 });
  expect(await sideways()).toBeLessThanOrEqual(0);
});

test('the "@" list opens beside the words it is for', async ({ page }, info) => {
  await start(page);
  await page.keyboard.type("Ask ");
  const near = async () => {
    const list = page.getByRole("dialog", { name: "Insert a mention" });
    const at = await caret(page);
    await page.keyboard.type("@");
    await expect(list.getByRole("option").first()).toBeVisible();
    await expect
      .poll(async () => {
        const place = await box(list);
        const { width, height } = page.viewportSize() as { width: number; height: number };
        const inside =
          place.x >= 0 &&
          place.y >= 0 &&
          place.x + place.width <= width &&
          place.y + place.height <= height;
        const across = at.left >= place.x - 20 && at.left <= place.x + place.width;
        const gap = Math.max(place.y - at.bottom, at.top - (place.y + place.height));
        return inside && across && gap >= -2 && gap < 24;
      })
      .toBe(true);
    await page.screenshot({
      path: `../../artifacts/screens/docs/mention-${info.project.name}.png`,
    });
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await page.keyboard.press("Backspace");
  };
  await near();
  for (let line = 0; line < 30; line++) await page.keyboard.press("Enter");
  await page.keyboard.type("And ");
  await near();
});

test("the save status is spoken only when saving stops and when it is well again", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const element = target instanceof Element ? target : target.parentElement;
        const live = element?.closest("[aria-live],[role=status],[role=alert]");
        const politeness = live?.getAttribute("aria-live") ?? (live ? "polite" : "off");
        if (politeness === "off" || !live?.matches(".docs-save, .docs-save-news")) continue;
        const text = live.textContent ?? "";
        if (text && said.at(-1) !== text) said.push(text);
      }
    }).observe(document, { childList: true, characterData: true, subtree: true });
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
  await start(page);
  const status = page.locator(".docs-save");
  for (const word of ["One ", "two ", "three "]) {
    await page.keyboard.type(word);
    await expect(status).toContainText("Saved to your pod", { timeout: 15_000 });
  }
  expect(await said()).toEqual([]);
  await context.setOffline(true);
  await expect(status).toContainText("Offline");
  await page.keyboard.type("four");
  await expect(status).toContainText("Offline. Saved on this device");
  expect(await said()).toEqual(["You're offline"]);
  await context.setOffline(false);
  await expect(status).toContainText("Saved to your pod", { timeout: 30_000 });
  await expect.poll(said).toEqual(["You're offline", "Back online. Saved to your pod"]);
});

test("the whole font size fits, including a heading and half points", async ({ page }) => {
  await start(page);
  await page.keyboard.press("Control+Alt+1");
  const size = page.getByRole("spinbutton", { name: "Font size in points" });
  if (!(await size.isVisible())) {
    await page.getByRole("button", { name: "More formatting" }).click();
    await page.getByRole("menuitem", { name: "Font size", exact: true }).click();
  }
  await expect(size).toBeVisible();
  for (const value of ["24", "95.5"]) {
    await size.fill(value);
    await expect(size).toHaveValue(value);
    const { available, used } = await size.evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input);
      const sample = document.createElement("span");
      sample.style.font = style.font;
      sample.style.position = "absolute";
      sample.textContent = input.value;
      document.body.append(sample);
      const used = sample.getBoundingClientRect().width;
      sample.remove();
      return {
        available:
          input.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
        used,
      };
    });
    expect(available).toBeGreaterThanOrEqual(used);
  }
});

test("the arrow keys go through the whole formatting bar, the font size included", async ({
  page,
}) => {
  await start(page);
  const bar = formatting(page);
  const size = bar.getByRole("spinbutton", { name: "Font size in points" });
  test.skip(!(await size.isVisible()), "The size is under More here");
  const names = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  await size.focus();
  await page.keyboard.press("ArrowRight");
  expect(await names()).toBe("Increase font size");
  await page.keyboard.press("ArrowLeft");
  await expect(size).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  expect(await names()).toBe("Decrease font size");
  await size.focus();
  await page.keyboard.press("End");
  await expect(size).not.toBeFocused();
  await size.focus();
  await page.keyboard.press("Home");
  await expect(bar.getByRole("button", { name: /^Undo/ })).toBeFocused();
  // Up and Down still change the size.
  await size.focus();
  const before = Number(await size.inputValue());
  await page.keyboard.press("ArrowUp");
  expect(Number(await size.inputValue())).toBeGreaterThan(before);
});

const RED = `rgb${"("}192, 0, 0)`;
const YELLOW = `rgb${"("}255, 230, 120)`;
/** Lightness, 0 to 1, of the ink and of what is behind it, as the screen shows them. */
const lightness = (locator: Locator) =>
  locator.evaluate((element) => {
    const read = (value: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d") as CanvasRenderingContext2D;
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0] = [...context.getImageData(0, 0, 1, 1).data].map((channel) => {
        const part = channel / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let behind: Element | null = element;
    while (behind && /, 0\)$/.test(getComputedStyle(behind).backgroundColor))
      behind = behind.parentElement;
    const ink = read(getComputedStyle(element).color);
    const ground = read(getComputedStyle(behind as Element).backgroundColor);
    const [high, low] = ink > ground ? [ink, ground] : [ground, ink];
    return { ground, contrast: (high + 0.05) / (low + 0.05) };
  });

test("in dark mode the page is dark and every colour on it can be read; a light page is remembered", async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const body = await start(page);
  await page.evaluate(
    ([red, yellow]) => {
      const data = new DataTransfer();
      data.setData(
        "text/html",
        `<p>Plain words</p><p><span style="color:${red}">Red words</span></p><p><span style="color:rgb${"("}31, 31, 31)">Nearly black words</span></p><p><span style="background-color:${yellow}">Highlighted words</span></p><p><span style="background-color:rgb${"("}255, 255, 255)">Pasted words</span></p>`,
      );
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    },
    [RED, YELLOW],
  );
  const lines = [
    "Plain words",
    "Red words",
    "Nearly black words",
    "Highlighted words",
    "Pasted words",
  ];
  await expect(body.getByText("Pasted words", { exact: true })).toBeVisible();
  const sheet = page.getByRole("article", { name: "Document page" });
  expect((await lightness(sheet)).ground).toBeLessThan(0.05);
  for (const line of lines) {
    const seen = await lightness(body.getByText(line, { exact: true }));
    expect(seen.contrast, line).toBeGreaterThan(4.5);
    if (line === "Highlighted words") expect(seen.ground).toBeGreaterThan(0.5);
    else expect(seen.ground, line).toBeLessThan(0.05);
  }
  await page.screenshot({ path: `../../artifacts/screens/docs/dark-${info.project.name}.png` });
  // On paper it is the document as written.
  await page.emulateMedia({ colorScheme: "dark", media: "print" });
  expect((await lightness(sheet)).ground).toBe(1);
  expect(
    await body.getByText("Red words").evaluate((element) => getComputedStyle(element).color),
  ).toBe(RED);
  await page.emulateMedia({ colorScheme: "dark", media: "screen" });
  await expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 15_000 });

  await viewMenu(page);
  await page.getByRole("menuitemcheckbox", { name: "Light page" }).click();
  await expect.poll(async () => (await lightness(sheet)).ground).toBe(1);
  expect(
    await body.getByText("Red words").evaluate((element) => getComputedStyle(element).color),
  ).toBe(RED);
  await page.reload();
  await expect(body.getByText("Plain words")).toBeVisible({ timeout: 30_000 });
  expect((await lightness(sheet)).ground).toBe(1);
  await viewMenu(page);
  await page.getByRole("menuitemcheckbox", { name: "Light page" }).click();
  await expect.poll(async () => (await lightness(sheet)).ground).toBeLessThan(0.05);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(async () => (await lightness(sheet)).ground).toBe(1);
  await viewMenu(page);
  await expect(page.getByRole("menuitemcheckbox", { name: "Light page" })).toHaveCount(0);
});

test("shows the complete size of a heading and fractional font sizes", async ({ page }, info) => {
  const editor = await start(page);
  await editor.press("Control+Alt+1");
  await page.keyboard.type("Afternoon");
  const size = page.getByRole("spinbutton", { name: "Font size in points", exact: true });
  if (!(await size.isVisible())) {
    await page.getByRole("button", { name: "More formatting", exact: true }).click();
    const sizes = page.getByRole("menuitem", { name: "Font size", exact: true });
    await sizes.focus();
    await sizes.press("ArrowRight");
  }
  await expect(size).toHaveValue("24");
  const field = size.locator("..");
  for (const action of ["Decrease font size", "Increase font size"]) {
    await expect(field.getByRole("button", { name: action, exact: true })).toBeInViewport({
      ratio: 1,
    });
  }
  await page.screenshot({ path: `e2e/screenshots/docs-heading-size-${info.project.name}.png` });
  for (const value of ["24", "88.88"]) {
    if (value !== "24") await size.fill(value);
    const room = await size.evaluate((el: HTMLInputElement) => {
      const style = getComputedStyle(el);
      const context = document.createElement("canvas").getContext("2d");
      if (!context) throw new Error("A canvas is needed to measure the digits");
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = context.measureText(el.value).width;
      const available =
        el.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      return { text, available };
    });
    expect(room.available).toBeGreaterThanOrEqual(Math.ceil(room.text) + 2);
    await expect(size).toBeInViewport({ ratio: 1 });
  }
});

test("fits the full paragraph style name on the toolbar", async ({ page }) => {
  await start(page);
  const value = formatting(page).locator('.docs-style-select [data-slot="select-value"]');
  await expect(value).toHaveText("Normal text");
  expect(await value.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
