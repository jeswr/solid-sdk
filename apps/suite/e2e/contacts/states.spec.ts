// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import { expect, type Page } from "@playwright/test";
import {
  accessible,
  contactCount,
  contactRow,
  expectNoSearch,
  navigateContacts,
  openContacts,
  searchContacts,
  test,
} from "./helpers";

test("first-run empty state offers New contact and Import and passes axe", async ({ page }) => {
  await openContacts(page, "contacts-empty");
  const list = page.getByRole("region", { name: "All contacts", exact: true });
  await expect(list.getByRole("heading", { name: "No contacts yet", exact: true })).toBeVisible();
  await expect(list).toContainText(
    "Add the people you know, or import them from Google, iPhone or Outlook.",
  );
  await expect(list.getByRole("link", { name: "Import", exact: true })).toBeVisible();
  await accessible(page);
  const empty = list.locator(".suite-async-state");
  await empty.getByRole("link", { name: "New contact", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Full name", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(list.getByRole("heading", { name: "No contacts yet", exact: true })).toBeVisible();
  await list.getByRole("link", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose a source", exact: true })).toBeFocused();
  await accessible(page);
});

test("empty search can be cleared without losing the selected label", async ({ page }) => {
  await openContacts(page);
  await navigateContacts(page, /^Family/);
  await expect(contactCount(page)).toHaveText("14 contacts");
  const labelPath = new URL(page.url()).pathname;
  await searchContacts(page, "no-such-contact-987");
  await expect(page.getByRole("heading", { name: "No matches", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No contacts yet", exact: true })).toBeHidden();
  await accessible(page);
  const clear = page.getByRole("link", { name: "Clear search", exact: true });
  await clear.focus();
  await clear.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${labelPath}$`));
  await expect(contactCount(page)).toHaveText("14 contacts");
  await expect(contactRow(page, "Ada Fern")).toBeVisible();
  await expectNoSearch(page);
  await accessible(page);
});

/** Contacts, opened while the pod can't be reached and with nothing saved on this device. */
async function openUnreachable(page: Page) {
  await openContacts(page);
  // The demo fetch checks navigator.onLine. Keep the app server reachable while
  // making its pod transport fail on a fresh load, without a production test hook.
  // Every pod request reads the flag, so the count of reads shows that a load was attempted.
  // The first load saved a copy for offline reading (offline-cache.ts), which would stand in
  // for the pod; remove it so this test sees a device with nothing saved.
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("suite.contacts.cache.v1.")) localStorage.removeItem(key);
    }
    let reads = 0;
    Object.defineProperty(window, "offlineChecks", { get: () => reads });
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => {
        reads++;
        return false;
      },
    });
  });
  await page.reload();
  const list = page.getByRole("region", { name: "All contacts", exact: true });
  const error = list.getByRole("alert");
  await expect(error.getByRole("heading", { name: "Can't reach your storage" })).toBeVisible();
  return { list, error };
}

test("contacts load by themselves when the connection returns", async ({ page }) => {
  const { error } = await openUnreachable(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });
  await expect(contactCount(page)).toHaveText("40 contacts");
  await expect(error).toBeHidden();
});

test("unreachable pod shows an accessible error and Retry recovers the list", async ({ page }) => {
  const { list, error } = await openUnreachable(page);
  await expect(error).toContainText(
    "We couldn't load your contacts. Check your connection and try again.",
  );
  await expect(list.getByRole("heading", { name: "No contacts yet", exact: true })).toBeHidden();
  await expect(list.getByRole("link", { name: "New contact", exact: true })).toBeHidden();
  await accessible(page);
  const retry = error.getByRole("button", { name: "Retry", exact: true });
  await retry.focus();
  await expect(retry).toBeFocused();
  const checks = () =>
    page.evaluate(() => (window as unknown as { offlineChecks: number }).offlineChecks);
  const before = await checks();
  await retry.press("Enter");
  // The failed retry asked the pod again and ends in the same error, with Retry still offered.
  await expect.poll(checks).toBeGreaterThan(before);
  await expect(page.getByRole("status", { name: "Loading contacts" })).toBeHidden();
  await expect(error.getByRole("heading", { name: "Can't reach your storage" })).toBeVisible();
  await expect(retry).toBeVisible();
  // Without the browser's "online" event, which would load the list before Retry is pressed.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  });
  await retry.press("Enter");
  await expect(contactCount(page)).toHaveText("40 contacts");
  await expect(error).toBeHidden();
  await expect(contactRow(page, "Ada Fern")).toBeVisible();
  await accessible(page);
});
