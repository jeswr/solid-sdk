// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { historySettled } from "../history";

test("Share mounts once per opening and keeps keyboard focus and text when the screen turns", async ({
  page,
}) => {
  await page.route(/^https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/, (route) =>
    route.abort(),
  );
  await page.goto("/dev/components/share-dialog");
  await page.getByLabel("Fixture state").selectOption("slow");
  const opener = page.getByRole("button", { name: "Open share dialog" });
  const dialog = page.getByRole("dialog", { name: "Share Project notes" });
  const title = dialog.locator("[data-share-title]");
  const input = dialog.getByRole("combobox", { name: "Add people", exact: true });
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  const first = phone ? "sheet-content" : "dialog-content";
  const next = phone ? "dialog-content" : "sheet-content";
  // Inspect inserted elements, including any first portal already removed before the
  // browser paints. Counting visible dialogs at the end would miss a remount.
  const mounts = await page.evaluateHandle(() => {
    const seen = new Set<Element>();
    const selector = '[data-slot="sheet-content"], [data-slot="dialog-content"]';
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(selector)) seen.add(node);
          for (const child of node.querySelectorAll(selector)) seen.add(child);
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return { seen, observer };
  });
  const opened = () =>
    mounts.evaluate(({ seen }) => [...seen].map((el) => el.getAttribute("data-slot")));
  await opener.press("Enter");
  await expect(input).toBeEnabled();
  await expect(phone ? title : input).toBeFocused();
  expect(await opened()).toEqual([first]);

  await input.fill("unfinished name");
  await input.press("ArrowLeft");
  const caret = await input.evaluate((field: HTMLInputElement) => field.selectionStart);
  await page.setViewportSize(phone ? { width: 1280, height: 800 } : { width: 375, height: 812 });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("unfinished name");
  expect(await input.evaluate((field: HTMLInputElement) => field.selectionStart)).toBe(caret);
  expect(await opened()).toEqual([first]);

  await input.fill("");
  await dialog.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(opener).toBeFocused();
  await historySettled(page);
  await opener.press("Enter");
  await expect(input).toBeEnabled();
  await expect(phone ? input : title).toBeFocused();
  expect(await opened()).toEqual([first, next]);
  await mounts.evaluate(({ observer }) => observer.disconnect());
});
