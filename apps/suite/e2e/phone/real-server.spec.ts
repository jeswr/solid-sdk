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

test("signs in, stays signed in, and says so when it opens without a network", async ({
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
    await phone.context.setOffline(true);
    await phone.launch();
    await expect(
      page.getByRole("heading", { name: /^(You're offline|Can't reach your storage)$/ }),
    ).toBeVisible();
    await phone.context.setOffline(false);
    // The storage answers again, so the account opens with no new sign-in.
    await expect(page.getByRole("alertdialog")).toHaveCount(0, { timeout: 45_000 });
    await expect(greeting).toBeVisible();
    expect(
      phone.calls.filter((call: { method: string }) => call.method === "authenticate"),
    ).toHaveLength(1);
  } finally {
    await phone.close();
    await pod.stop();
  }
});
