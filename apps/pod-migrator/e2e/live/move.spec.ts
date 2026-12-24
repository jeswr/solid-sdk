// AUTHORED-BY Claude Opus 5.6
// One person moves a pod between two providers, entirely through the screens: sign in to both,
// review, run, and check what arrived from outside the app.
import { type BrowserContext, chromium, expect, type Page, test } from "@playwright/test";
import { type CssAccount, createAccount } from "../../test/css/account.js";
import { ownerRule, setAccess } from "../../test/css/fixtures.js";
import { APP_ORIGIN, NEW_ORIGIN, OLD_ORIGIN, type Stack, startStack } from "./stack.js";

let stack: Stack;
let oldPod: CssAccount;
let newPod: CssAccount;
let friend: CssAccount;
let newProfile: string;
let context: BrowserContext;

const photo = Buffer.from(Uint8Array.from({ length: 4096 }, (_, index) => (index * 73) % 256));
const files: [path: string, body: string | Buffer, type: string][] = [
  ["notes/diary.txt", "Only I can read this.\n", "text/plain"],
  ["notes/plan.ttl", '<#plan> <http://schema.org/name> "Move house".\n', "text/turtle"],
  ["photos/garden.bin", photo, "application/octet-stream"],
  ["shared/recipe.txt", "Flour, water, salt.\n", "text/plain"],
];

test.beforeAll(async () => {
  test.setTimeout(240_000);
  stack = await startStack();
  const origins = [`${OLD_ORIGIN}/`, `${NEW_ORIGIN}/`];
  oldPod = await createAccount(`${OLD_ORIGIN}/`, origins, stack.fetch);
  // This profile does not say where its pod is, as when the box on the server's form is unticked.
  newPod = await createAccount(`${NEW_ORIGIN}/`, origins, stack.fetch, false);
  newProfile = await (await stack.fetch(newPod.webId)).text();
  friend = await createAccount(`${OLD_ORIGIN}/`, origins, stack.fetch);
  // The new pod already has a folder with something in it.
  const there = await newPod.fetch(`${newPod.podRoot}photos/new.txt`, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "Already here.",
  });
  expect(there.status).toBe(201);
  for (const [path, body, type] of files) {
    const made = await oldPod.fetch(`${oldPod.podRoot}${path}`, {
      method: "PUT",
      headers: { "content-type": type },
      body: typeof body === "string" ? body : new Uint8Array(body),
    });
    expect(made.status, path).toBe(201);
  }
  await setAccess(oldPod.side, "acp", `${oldPod.podRoot}shared/`, [
    ownerRule(oldPod.webId, true),
    { agent: friend.webId, allow: ["read"], scope: "both" },
  ]);
  const browser = await chromium.launch({
    executablePath: process.env.SUITE_E2E_CHROMIUM,
    args: stack.browserArgs,
  });
  // This run's own certificate is self-signed.
  context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: APP_ORIGIN });
});
test.afterAll(async () => {
  await context?.browser()?.close();
  await stack?.stop();
});

/** Types the WebID into this side's card, then completes the server's own login and consent. */
async function signIn(page: Page, side: "source" | "target", account: CssAccount) {
  const card = page.getByRole("region", {
    name: side === "source" ? "Your old pod" : "Your new pod",
  });
  await card.getByRole("textbox", { name: "Account ID" }).fill(account.webId);
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    card.getByRole("button", { name: "Continue", exact: true }).click(),
  ]);
  await popup.locator("#email").fill(account.login.email);
  await popup.locator("#password").fill(account.login.password);
  await popup.getByRole("button", { name: "Log in", exact: true }).click();
  const agree = popup.getByRole("button", { name: "Authorize", exact: true });
  // The consent page ignores clicks until its script has listed the WebID.
  await popup.getByRole("radio").first().waitFor();
  await Promise.all([popup.waitForEvent("close"), agree.click()]);
  await expect(card.getByText("Connected", { exact: true })).toBeVisible();
  await expect(card.getByText(account.podRoot, { exact: true })).toBeVisible();
}

test("moves a pod from one provider to another", async () => {
  test.setTimeout(180_000);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await signIn(page, "source", oldPod);
  await page.getByRole("button", { name: "Continue to your new pod" }).click();
  await signIn(page, "target", newPod);
  await page.getByRole("button", { name: "Continue to options" }).click();
  await page.getByRole("button", { name: "Make the plan" }).click();

  const start = page.getByRole("button", { name: "Start the move" });
  await expect(start).toBeVisible({ timeout: 60_000 });
  await expect(start).toBeDisabled();
  // Take every suggestion, as most people would.
  await page.getByRole("button", { name: "Use all suggestions" }).click();
  await expect(page.getByText("No file is left out.")).toBeVisible();
  await page.getByRole("checkbox", { name: /I have checked where/ }).check();
  await page.screenshot({ path: "e2e/screens/live-plan.png", fullPage: true });
  await start.click();
  await expect(
    page.getByRole("heading", { name: "Your move is finished", exact: true }),
  ).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByText("The copies are checked", { exact: true })).toBeVisible();
  await page.screenshot({ path: "e2e/screens/live-result.png", fullPage: true });

  // What arrived, asked by each person with their own credentials and by a stranger with none.
  for (const [path, body] of files) {
    const url = `${newPod.podRoot}${path}`;
    const mine = await newPod.fetch(url);
    expect(mine.status, path).toBe(200);
    expect(Buffer.from(await mine.arrayBuffer()).equals(Buffer.from(body)), path).toBe(true);
    expect((await stack.fetch(url)).status, `${path} for a stranger`).toBe(401);
    expect((await friend.fetch(url)).status, `${path} for the friend`).toBe(
      path.startsWith("shared/") ? 200 : 403,
    );
    const change = { method: "PUT", headers: { "content-type": "text/plain" }, body: "changed" };
    expect((await friend.fetch(url, change)).status, `${path} changed by the friend`).toBe(403);
    // The source stays as it was.
    const old = await oldPod.fetch(`${oldPod.podRoot}${path}`);
    expect(Buffer.from(await old.arrayBuffer()).equals(Buffer.from(body)), path).toBe(true);
  }
  // The new account keeps its own profile, so it can still sign in.
  const profile = await stack.fetch(newPod.webId);
  expect(await profile.text()).toBe(newProfile);
  expect(errors).toEqual([]);
});
