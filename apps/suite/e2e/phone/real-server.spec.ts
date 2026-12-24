// AUTHORED-BY Claude Opus 5.6
// The bundled app signed in to a real Solid server (Community Solid Server over TLS).
import { expect, test } from "@playwright/test";
import { APP, openPhone } from "../../test/phone/phone.mjs";
import { startPod } from "../../test/phone/server.mjs";

test.use({
  launchOptions: {
    ...(process.env.SUITE_E2E_CHROMIUM ? { executablePath: process.env.SUITE_E2E_CHROMIUM } : {}),
    // The pod is on this machine, which a browser page may not reach by default.
    args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests"],
  },
});

test("signs in, stays signed in, and opens without a network on what was read before", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const pod = await startPod();
  const phone = await openPhone(browser, { account: pod.account });
  const { page } = phone;
  const greeting = page.getByRole("heading", { level: 1, name: /, Mobile$/ });
  try {
    await phone.launch();
    await page.waitForURL(`${APP}/signin/`);
    await phone.signIn(pod.account.webId);
    await page.waitForURL(`${APP}/home/`, { timeout: 30_000 });
    await expect(greeting).toBeVisible();
    await phone.launch();
    await page.waitForURL(`${APP}/home/`);
    await expect(greeting).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await phone.open("/notes/");
    const note = page.getByRole("main").getByText("Seed order");
    await page
      .getByRole("main")
      .getByRole("button", { name: "Create a note", exact: true })
      .click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Seed order");
    const saved = page.waitForResponse(
      (answer) =>
        /\/notes\/[^/]+$/.test(answer.url()) && answer.request().method() === "PUT" && answer.ok(),
    );
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await saved;
    await expect(note).toBeVisible();
    // An app opens its folder with checks and descriptions as well as reads. Those are kept too.
    await phone.open("/forms/");
    await expect(page.getByRole("heading", { name: "Your forms" })).toBeVisible();
    await phone.open("/notes/");
    await expect(note).toBeVisible();
    await page.waitForLoadState("networkidle");

    await phone.network(false);
    await phone.launch();
    await page.waitForURL(`${APP}/home/`);
    await expect(greeting).toBeVisible();
    await phone.open("/forms/");
    await expect(page.getByRole("heading", { name: "Your forms" })).toBeVisible();
    await phone.open("/notes/");
    await expect(note).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    await phone.network(true);
    // The storage answers again, so the account goes on with no new sign-in.
    await expect(page.getByText("You're offline", { exact: true })).toHaveCount(0);
    await expect(note).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(
      phone.calls.filter((call: { method: string }) => call.method === "authenticate"),
    ).toHaveLength(1);
  } finally {
    await phone.close();
    await pod.stop();
  }
});
