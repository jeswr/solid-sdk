// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page } from "@playwright/test";

/** Disconnect this tab alone. A second tab can still make a change on the pod. */
export async function disconnectTab(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  const network = (offline: boolean) =>
    client.send("Network.emulateNetworkConditions", {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  await network(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  return async () => {
    await network(false);
    await client.detach();
  };
}

/** Ordinary demo POSTs use a bare UUID. Additions made offline have a .ttl suffix. */
export const bookingFiles = (page: Page) =>
  page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo pod");
    return pod
      .snapshot()
      .resources.filter(
        ([url]) => /\/trips\/reservations\/[^/]+$/.test(url) && !url.endsWith(".acl"),
      ).length;
  });

export async function shareWithEditor(page: Page) {
  const share = page.getByRole("button", { name: "Share", exact: true });
  if (await share.isVisible()) await share.press("Enter");
  else {
    await page
      .getByRole("button", { name: "More actions for this trip", exact: true })
      .press("Enter");
    await page.getByRole("menuitem", { name: "Share", exact: true }).press("Enter");
  }
  const guest = "https://guest.demo.pod/profile#me";
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(guest);
  await picker.press("Enter");
  await dialog.getByRole("radio", { name: "Editor", exact: true }).check();
  await dialog.getByRole("button", { name: /^Share( anyway)?$/ }).press("Enter");
  await expect(dialog.getByRole("listitem", { name: guest, exact: true })).toContainText("Editor");
  await dialog.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();
}
