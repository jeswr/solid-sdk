// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";

export const browserLaunchOptions = {
  executablePath: process.env.PW_CHROMIUM,
  // Pages includes optional Google Fonts. Use the local font fallbacks in browser tests.
  args: ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"],
};

export async function openBackgroundPage(context: BrowserContext) {
  const page = await context.newPage();
  await page.addInitScript(() => {
    // Chromium can emulate focus for every Playwright page. Exercise Stop from a waiting tab.
    Object.defineProperty(document, "hasFocus", { value: () => false });
    window.addEventListener("focus", (event) => event.stopImmediatePropagation(), true);
  });
  return page;
}

/**
 * Hold a press-and-hold control with Space the way a person does: hold until the control
 * confirms (every hold control leaves the page when its hold completes), let go, then wait for
 * the app's answer. Holding on until `ready` showed charged the 1.2 s hold to the answer's
 * window, so a slow engine turn on a loaded machine failed the test (sst-ans.62).
 */
export async function holdUntil(page: Page, name: RegExp, ready: Locator) {
  const button = page.getByRole("button", { name }).last();
  await button.focus();
  await page.keyboard.down("Space");
  try {
    await expect(button).toBeHidden();
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(ready).toBeVisible();
}

export async function confirmDemo(page: Page) {
  const verification = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(verification.getByText("Demo: Face ID simulated")).toBeVisible();
  await verification.getByRole("button", { name: "Confirm simulated Face ID" }).click();
}

export async function send(page: Page, text: string) {
  const box = page.getByRole("textbox").first();
  await box.fill(text);
  await box.press("Enter");
}

export async function virtualPasskey(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}
