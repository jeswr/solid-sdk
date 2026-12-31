// AUTHORED-BY GPT-6.3 Astra
import { parseMailbox } from "@jeswr/solid-mail";
import { expect, type Page, test } from "@playwright/test";
import { editSavedPod, savedSnapshot } from "../demo-storage";
import { allowMailFaults, mailFault, resetMailDemo } from "./helpers";

test.use({ locale: "en" });
async function settings(page: Page) {
  await resetMailDemo(page);
  await page.goto("/mail/settings");
  const field = page.getByRole("textbox", { name: "Signature", exact: true });
  await expect(field).toBeEnabled();
  await expect(page.getByText("Checking signature…")).toHaveCount(0);
  return field;
}
async function signatureSnapshot(page: Page, text: string) {
  const snapshot = await savedSnapshot(page);
  const resource = snapshot.resources.find(
    ([url]) => url.endsWith("/settings.ttl") && new URL(url).pathname.includes("/mail/"),
  );
  if (!resource) throw new Error("No Mail settings in the pod");
  const [url, { body }] = resource;
  const mailbox = await parseMailbox(new TextDecoder().decode(body), url);
  expect(mailbox.findSettings(url)?.signature).toBe(text);
  return snapshot;
}
test("A signature follows the pod to another device", async ({ page, browser }) => {
  const first = await settings(page);
  await first.fill("Robin\nPlot 12");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const snapshot = await signatureSnapshot(page, "Robin\nPlot 12");
  const second = await browser.newPage({
    viewport: page.viewportSize(),
    locale: "en",
    baseURL: new URL(page.url()).origin,
  });
  try {
    await settings(second);
    await editSavedPod(second, () => snapshot);
    await second.goto("/mail/compose");
    await expect(second.getByLabel("Message", { exact: true })).toHaveValue(
      "\n\n-- \nRobin\nPlot 12",
    );
  } finally {
    await second.close();
  }
});
test("Two offline tabs keep both signature edits after closing", async ({ page, context }) => {
  await allowMailFaults(page);
  const field = await settings(page);
  const other = await context.newPage();
  try {
    await allowMailFaults(other);
    await other.goto(page.url());
    const first = other.getByRole("textbox", { name: "Signature", exact: true });
    await expect(first).toBeEnabled();
    await expect(other.getByText("Checking signature…")).toHaveCount(0);
    await mailFault(other, "signature");
    await first.fill("At the allotment");
    await expect(other.getByText("Saved on this device", { exact: true })).toBeVisible();
    await expect(
      other.getByRole("region", { name: "Signature" }).getByRole("button", { name: "Retry" }),
    ).toBeVisible();
  } finally {
    await other.close();
  }
  await mailFault(page, "signature");
  await field.fill("At the office");
  const signature = page.getByRole("region", { name: "Signature" });
  await expect(signature.getByText("Saved on this device", { exact: true })).toBeVisible();
  await expect(signature.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.reload();
  await expect(signature.getByRole("button", { name: "Keep my text" })).toBeVisible();
  const choice = await field.inputValue();
  expect([choice, await signature.locator("pre").innerText()].sort()).toEqual([
    "At the allotment",
    "At the office",
  ]);
  await signature.getByRole("button", { name: "Keep my text" }).click();
  await expect(signature.getByText("Saved", { exact: true })).toBeVisible();
  await signatureSnapshot(page, choice);
  await page.reload();
  await expect(field).toHaveValue(choice);
  await expect(signature.getByRole("button", { name: "Keep my text" })).toHaveCount(0);
});
test("Two devices changing the signature keep both texts until a choice", async ({
  page,
  browser,
}) => {
  const first = await settings(page);
  const second = await browser.newPage({
    viewport: page.viewportSize(),
    locale: "en",
    baseURL: new URL(page.url()).origin,
  });
  try {
    await first.fill("Original");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    const initial = await signatureSnapshot(page, "Original");
    const other = await settings(second);
    await editSavedPod(second, () => initial);
    await second.reload();
    await expect(other).toHaveValue("Original");
    await other.fill("On the phone");
    await expect(second.getByText("Saved", { exact: true })).toBeVisible();
    const snapshot = await signatureSnapshot(second, "On the phone");
    // Supply only the remote changes. The first device still has its original editor open.
    await editSavedPod(page, () => snapshot);
    await first.fill("At home");
    await expect(page.getByText("On the phone", { exact: true })).toBeVisible();
    await expect(first).toHaveValue("At home");
    await page.getByRole("button", { name: "Keep my text" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await signatureSnapshot(page, "At home");
    await page.reload();
    await expect(first).toHaveValue("At home");
  } finally {
    await second.close();
  }
});
