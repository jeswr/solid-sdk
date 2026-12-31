// AUTHORED-BY Codex GPT-6
import { expect, type Page } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

/** Fail one kind of operation on the in-tab demo pod, including calls through a bound fetch. */
export async function collectionDemo(page: Page) {
  await seedDemoSession(page);
  await page.addInitScript(() => {
    type Pod = { fetch: typeof fetch };
    let pod: Pod | undefined;
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set: (value: Pod | undefined) => {
        pod = value;
        if (!value) return;
        const read = value.fetch.bind(value);
        value.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const failure = sessionStorage.getItem("refuse-operation");
          if (failure && `${method} ${url.pathname}`.startsWith(failure))
            return new Response(null, { status: 403 });
          return read(input, init);
        };
      },
    });
  });
}

export const refuse = (page: Page, request = "") =>
  page.evaluate((op) => sessionStorage.setItem("refuse-operation", op), request);

export const carol = /^(Carol Wilder|https:\/\/carol\.demo\.pod\/)/;
/** A large warning must leave both choices, especially the focused Cancel, in view. */
export async function checkLargeWarning(page: Page) {
  const warning = page.getByRole("alertdialog");
  const cancel = warning.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  const style = await page.addStyleTag({ content: "html {font-size: 200% !important}" });
  await expect(cancel).toBeInViewport({ ratio: 0.99 });
  await expect(warning.getByRole("button", { name: "Add and share" })).toBeInViewport({ ratio: 0.99 });
  await expect(warning.getByRole("heading")).toBeInViewport({ ratio: 0.99 });
  await style.evaluate((node) => node.remove());
  await expect(cancel).toBeFocused();
}

export async function shareWithCarol(page: Page, button: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  const share = page.getByRole("dialog", { name: /^Share/ });
  await share
    .getByRole("combobox", { name: "Add people" })
    .fill("https://carol.demo.pod/profile/card#me");
  await share.getByRole("button", { name: "Share", exact: true }).click();
  await expect(share.getByRole("listitem", { name: carol })).toBeVisible({ timeout: 45_000 });
  await share.getByRole("button", { name: "Done", exact: true }).click();
  await expect(share).toBeHidden();
  await expect(page.getByText("Shared with 1 person")).toBeVisible({ timeout: 45_000 });
}
