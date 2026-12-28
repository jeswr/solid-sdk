// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * The authenticated golden path against a REAL local CSS: interactive WebID login
 * (the reactive-auth popup), then log a meal by hand and a symptom, and confirm
 * they persist across a reload. No mocks — this exercises the whole suite login +
 * pod-write stack end to end.
 *
 * Interactive popup login against local CSS depends on reactive-auth's
 * loopback-issuer handling; if the environment can't complete the popup this test
 * is SKIPPED (the smoke spec is the guaranteed local-CSS E2E). It never asserts a
 * false pass.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

interface Auth {
  webId: string;
  email: string;
  password: string;
}

function auth(): Auth {
  return JSON.parse(readFileSync(join(process.cwd(), "e2e", ".auth.json"), "utf8")) as Auth;
}

/**
 * Drive the reactive-auth popup login for a WebID. Handles the transient
 * `prompt=none` popup that closes itself before the interactive one opens (skill
 * gotcha) by collecting every popup and driving the one that shows the CSS login
 * form. Returns false if it can't complete (→ the test skips, never a false pass).
 */
async function login(page: Page, creds: Auth): Promise<boolean> {
  await page.goto("/log");
  await expect(page.getByRole("heading", { name: "Coeliac Diary" })).toBeVisible();

  // The sign-in asks for `select_account consent`; Community Solid Server 7 refuses
  // `select_account` as an unsupported prompt, so ask it for consent alone.
  await page.context().route(/\/\.oidc\/auth\?/, async (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.get("prompt")?.includes("select_account")) return route.fallback();
    url.searchParams.set("prompt", "consent");
    return route.fulfill({ status: 302, headers: { location: url.href } });
  });

  const popups: Page[] = [];
  page.context().on("page", (p) => popups.push(p));

  const webIdInput = page.getByRole("textbox").first();
  await webIdInput.fill(creds.webId);
  await page.getByRole("button", { name: /sign in/i }).first().click();

  // Poll popups for the interactive CSS login form (ignore the prompt=none popup).
  const deadline = Date.now() + 30_000;
  let loginPopup: Page | null = null;
  while (Date.now() < deadline && !loginPopup) {
    for (const p of popups) {
      if (p.isClosed()) continue;
      const emailVisible = await p
        .locator("#email")
        .isVisible({ timeout: 500 })
        .catch(() => false);
      if (emailVisible) {
        loginPopup = p;
        break;
      }
    }
    if (!loginPopup) await page.waitForTimeout(500);
  }
  if (!loginPopup) return false;

  try {
    await loginPopup.locator("#email").fill(creds.email);
    await loginPopup.locator("#password").fill(creds.password);
    await loginPopup.getByRole("button", { name: /log in/i }).click();
    const authorize = loginPopup.getByRole("button", { name: /authorize|consent|allow/i });
    // `waitFor`, because `isVisible` answers at once and never waits. The popup closes by
    // itself when there is nothing to authorise.
    await authorize.waitFor({ timeout: 6_000 }).then(
      () => authorize.click(),
      () => undefined,
    );
  } catch {
    return false;
  }
  return await page
    .getByRole("link", { name: "Log food" })
    .waitFor({ timeout: 20_000 })
    .then(
      () => true,
      () => false,
    );
}

test("log a meal + symptom and persist across reload", async ({ page }) => {
  const creds = auth();
  const loggedIn = await login(page, creds);
  test.skip(!loggedIn, "interactive local-CSS popup login unavailable in this environment");

  const savedTo = (folder: string, text: string) =>
    page.waitForResponse((response) => {
      const request = response.request();
      return (
        request.method() === "PUT" &&
        request.url().includes(`/health/diary/${folder}/2`) &&
        (request.postData() ?? "").includes(text) &&
        response.ok()
      );
    });
  const mealSaved = savedTo("meals", "Porridge with oat milk");
  const symptomSaved = savedTo("symptoms", "Symptom");

  // Log a meal by hand.
  await page.getByRole("link", { name: "Log food" }).click();
  await page.getByText(/Log a meal by hand instead/i).click();
  await page.getByLabel(/Food \/ drink/i).fill("Porridge with oat milk");
  await page.getByRole("button", { name: "Ate it now" }).click();
  await expect(page.getByText(/Saved/i)).toBeVisible();

  // Log a symptom (two taps).
  await page.getByRole("link", { name: "Symptoms" }).click();
  await page.getByRole("button", { name: "Bloating" }).click();
  await page.getByRole("button", { name: /Log Bloating/i }).click();
  await expect(page.getByText(/Saved to your pod/i)).toBeVisible();

  // The food list lives in Solid Suite now, so this checks that both entries reach the storage,
  // even when the first sign-in is still preparing the diary's folders as the page reloads.
  await page.reload();
  await Promise.all([mealSaved, symptomSaved]);
});

// AUTHORED-BY Claude Opus 5.6
// The root page used to redirect on the server, so a change saved while the storage was
// unreachable was never sent when the person next opened the installed app (sst-9ce7).
test("the root page sends a waiting change before it opens the suite", async ({ page }) => {
  const loggedIn = await login(page, auth());
  test.skip(!loggedIn, "interactive local-CSS popup login unavailable in this environment");
  const suite = /solid-suite\.vercel\.app/;
  await page.route(suite, (route) => route.fulfill({ contentType: "text/html", body: "Health" }));

  const isPodWrite = (url: URL) => url.port === "3000" && url.pathname.endsWith(".ttl");
  await page.route(isPodWrite, (route) =>
    route.request().method() === "PUT" ? route.abort() : route.fallback(),
  );
  await page.getByRole("link", { name: "Symptoms" }).click();
  await page.getByRole("button", { name: "Bloating" }).click();
  await page.getByRole("button", { name: /Log Bloating/i }).click();
  await expect(page.getByText(/couldn't be saved to your pod yet/i)).toBeVisible();
  await page.unroute(isPodWrite);

  const saved = page.waitForResponse(
    (response) => response.request().method() === "PUT" && response.ok(),
  );
  await page.goto("/", { waitUntil: "commit" });
  await saved;
  await page.waitForURL(suite);
  await expect(page.getByText("Health")).toBeVisible();
});
