// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Mirrors src/shell/lib/registration-fixture.ts: the dev-fixture build's stand-in for
// SUITE_TEST_CAPS={"selfRegistration":true}, so one server can test both states.
const FIXTURE_KEY = "suite.test.registration.v1";

async function accessible(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function capture(page: Page, name: string, project: string) {
  await accessible(page);
  const directory = "../../artifacts/playwright/shell";
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${name}-${project}.png`, fullPage: true });
}
async function offerRegistration(page: Page, failOnce: string[] = []) {
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: FIXTURE_KEY,
    value: JSON.stringify({ available: true, failOnce }),
  });
}
/** Press Tab until `target` has focus: a keyboard-only user's path through the page. */
async function tabTo(page: Page, target: Locator, limit = 30) {
  for (let step = 0; step < limit; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}
// Next's route announcer is also role="alert" and gains text after a client navigation.
const alert = (page: Page) =>
  page
    .getByRole("alert")
    .filter({ hasText: /\S/ })
    .and(page.locator(":not(#__next-route-announcer__)"));

test("a language chosen on Welcome follows a new account through setup", async ({ page }) => {
  await offerRegistration(page, ["account-id"]);
  await page.goto("/welcome");
  const picker = page.locator(".shell-language select");
  await picker.selectOption("es");
  await expect(page.locator("h1")).toHaveText("Tus datos son tuyos en todas las aplicaciones");
  await page.getByRole("link", { name: "Crear cuenta", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Crea tu cuenta");
  await expect(page).toHaveTitle("Crea tu cuenta · Solid Suite");
  await page.getByRole("button", { name: "Crear mi cuenta", exact: true }).click();
  const name = page.locator("#signup-display-name");
  await expect(name).toBeFocused();
  await expect(page.locator("#signup-display-name-error")).toHaveText("Escribe tu nombre.");
  await picker.selectOption("ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("#signup-display-name-error")).toHaveText("أدخل اسمك.");
  await name.fill("سلمى");
  await expect(name).toHaveAttribute("dir", "auto");
  await page.locator("#signup-username").fill("salma");
  await expect(page.locator("#signup-username")).toHaveAttribute("dir", "ltr");
  await page.locator("#signup-password").fill("correct horse battery staple");
  await page.getByRole("checkbox").check();
  await accessible(page);
  await page.getByRole("button", { name: "إنشاء حسابي", exact: true }).click();
  await expect(alert(page)).toHaveText("تعذّر إنشاء معرّف حسابك. حاول مرة أخرى.");
  await page.getByRole("button", { name: "إعادة المحاولة", exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.locator("h1")).toHaveText("هذه مساحتك الخاصة");
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("اختر ما يناسبك");
  await expect(page).toHaveTitle("اختر ما يناسبك · Solid Suite");
  await expect(page.locator("h1")).toBeFocused();
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("أضف بياناتك");
  await accessible(page);
});

test("without a provider of its own, sign-up leads to one and back to first run", async ({
  page,
}, info) => {
  await page.goto("/welcome");
  await page.getByRole("link", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Get your pod");
  const provider = page
    .getByRole("list", { name: "Providers" })
    .getByRole("link", { name: /solidcommunity\.net/ });
  await expect(provider).toHaveAttribute("href", /^https:\/\/solidcommunity\.net\//);
  await expect(provider).toHaveAttribute("target", "_blank");
  // Inrupt's service is offered for signing in only, so one provider is left to choose.
  await expect(page.getByRole("list", { name: "Providers" }).getByRole("link")).toHaveCount(1);
  await capture(page, "signup-providers", info.project.name);
  // The provider's own page is another site: only that it is opened matters here.
  await page
    .context()
    .route("https://solidcommunity.net/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Sign up</title>" }),
    );
  const [tab] = await Promise.all([page.context().waitForEvent("page"), provider.click()]);
  await tab.close();
  await expect(page.getByRole("button", { name: "Sign in with solidcommunity.net" })).toBeEnabled();
  await accessible(page);
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/home$/);
});

test("signup creates an account, retries a failed step and reaches onboarding", async ({
  page,
}, info) => {
  await offerRegistration(page, ["account-id"]);
  await page.goto("/welcome");
  await page.getByRole("link", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create your account");
  await expect(page.getByText("no real account is created")).toBeVisible();
  await capture(page, "signup", info.project.name);

  const username = page.getByRole("textbox", { name: "Username" });
  const status = page.locator("#signup-username-status");
  // The username follows the name until the person writes their own; a taken one gets a number.
  const name = page.getByRole("textbox", { name: "Your name" });
  await name.fill("Alice");
  await expect(username).toHaveValue("alice-2");
  await expect(status).toHaveText("alice-2 is available.");
  await name.fill("Sam River");
  await expect(username).toHaveValue("sam-river");
  await username.fill("Sam");
  await expect(status).toHaveText("Use only lowercase letters, numbers and hyphens.");
  await accessible(page);
  await username.fill("sam-");
  await expect(status).toHaveText("Start and end with a letter or number.");
  await username.fill("alice");
  await expect(status).toHaveText("alice is taken. Try another username.");
  await accessible(page);
  await username.fill("sam-river");
  await expect(status).toHaveText("sam-river is available.");
  await expect(
    page.getByText("Your pod will be at https://sam-river.demo.example.org/"),
  ).toBeVisible();
  await expect(name).toHaveValue("Sam River");
  // The demo sends nothing anywhere, so it asks for no email address.
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveCount(0);
  // The demo provider offers no passkeys, so there is no method choice.
  await expect(page.getByRole("radio")).toHaveCount(0);
  await capture(page, "signup-available", info.project.name);

  // Submitting with gaps explains each one and focuses the first.
  const create = page.getByRole("button", { name: "Create my account" });
  await create.click();
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Use at least 12 characters.")).toBeVisible();
  await expect(page.getByText("Confirm you've read how your data is stored.")).toBeVisible();
  await accessible(page);

  await password.fill("short");
  await expect(page.getByText("Password strength: Too short")).toBeVisible();
  await password.fill("correct horse battery staple");
  await expect(page.getByText("Password strength: Strong")).toBeVisible();
  const reveal = page.getByRole("button", { name: "Show password" });
  await reveal.click();
  await expect(reveal).toHaveAttribute("aria-pressed", "true");
  await expect(password).toHaveAttribute("type", "text");
  await expect(page.getByRole("link", { name: "how my data is stored" })).toHaveAttribute(
    "href",
    "/privacy",
  );
  await page.getByRole("checkbox", { name: "I've read how my data is stored" }).check();
  await create.click();

  const panel = page.getByRole("region", { name: "Setting up your account" });
  await expect(alert(page)).toHaveText("We couldn't create your account ID. Please try again.");
  await expect(panel.getByRole("listitem")).toHaveText([
    "Creating your pod: Done",
    "Creating your account ID: Didn't finish",
    "Signing you in: Not started",
  ]);
  const retry = panel.getByRole("button", { name: "Retry" });
  await expect(retry).toBeFocused();
  // Only a pod failure offers going back to change the username.
  await expect(panel.getByRole("button", { name: "Change my details" })).toHaveCount(0);
  await capture(page, "signup-retry", info.project.name);
  await retry.click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This is your pod");
  await accessible(page);
});

test("a pod failure can go back to the form with the details kept", async ({ page }) => {
  await offerRegistration(page, ["pod"]);
  await page.goto("/signup");
  await page.getByRole("textbox", { name: "Your name" }).fill("Rowan Vale");
  await expect(page.locator("#signup-username-status")).toHaveText("rowan-vale is available.");
  await page.getByLabel("Password", { exact: true }).fill("a quiet orchard at dusk");
  await page.getByRole("checkbox", { name: "I've read how my data is stored" }).check();
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(alert(page)).toHaveText("We couldn't create your pod. Please try again.");
  await accessible(page);
  await page.getByRole("button", { name: "Change my details" }).click();
  const username = page.getByRole("textbox", { name: "Username" });
  await expect(username).toBeFocused();
  await expect(username).toHaveValue("rowan-vale");
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test("signup works with the keyboard alone", async ({ page }) => {
  await offerRegistration(page);
  await page.goto("/signin");
  const create = page.getByRole("link", { name: "Create an account" });
  await tabTo(page, create);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/signup$/);
  await tabTo(page, page.getByRole("textbox", { name: "Your name" }));
  await page.keyboard.type("Kit Moss");
  await expect(page.locator("#signup-username-status")).toHaveText("kit-moss is available.");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Username" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await page.keyboard.type("lantern meadow pebble rain");
  const consent = page.getByRole("checkbox", { name: "I've read how my data is stored" });
  await tabTo(page, consent);
  await page.keyboard.press("Space");
  await expect(consent).toBeChecked();
  await tabTo(page, page.getByRole("button", { name: "Create my account" }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/onboarding$/);
  await accessible(page);
});

test("the privacy page explains storage in plain language", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How your data is stored");
  await expect(page.getByRole("heading", { name: "Who can see it" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/WebID|LDP|ACL/u);
  await accessible(page);
});
