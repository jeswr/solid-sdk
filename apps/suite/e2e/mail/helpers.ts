// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const sample = fileURLToPath(new URL("../../public/samples/sample-mailbox.mbox", import.meta.url));

/** The demo runs in the page, so a browser network route cannot interrupt these requests. */
export async function allowMailFaults(page: Page) {
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (pod === next) return;
        const send = next.fetch;
        const intercept: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const flags = document.documentElement.dataset;
          if (url.includes("/mail/")) {
            if (
              flags.mailFault === "signature" &&
              method === "PUT" &&
              url.endsWith("/settings.ttl")
            )
              throw new TypeError("Offline");
            if (flags.mailFault === "original" && method === "GET" && url.endsWith(".eml"))
              throw new TypeError("Timeout");
            if (flags.mailFault === "snooze" && method === "PUT" && url.includes("/messages/")) {
              const response = await send(input, init);
              if (!response.ok) return response;
              delete flags.mailFault;
              flags.lostSnooze = "true";
              throw new TypeError("Lost response");
            }
          }
          return send(input, init);
        };
        pod = Object.assign(next, { fetch: intercept });
      },
    });
  });
}

export function mailFault(page: Page, fault: "signature" | "original" | "snooze" | "") {
  return page.evaluate((value) => {
    document.documentElement.dataset.mailFault = value;
  }, fault);
}

/** A fresh demo pod with the demo account remembered and Mail open on an empty mailbox. */
export async function resetMailDemo(page: Page) {
  await page.route("**/__mail-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__mail-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod database deletion blocked"));
    });
  });
  await page.unroute("**/__mail-test-reset");
  await seedDemoSession(page);
  await page.goto("/mail");
  await expect(page.getByRole("heading", { name: "Inbox", level: 1, exact: true })).toBeVisible();
}
/** Imports the fictional sample mailbox (18 messages, two with a file) and opens the Inbox. */
export async function importSampleMailbox(page: Page) {
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(sample);
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(page.locator("tr[data-thread]").first()).toBeVisible();
}
/** Opens a thread from the list by the subject shown in its row. */
export async function openThread(page: Page, subject: string) {
  const row = page.locator("tr[data-thread]").filter({ hasText: subject });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: subject, exact: true })).toBeVisible();
}
