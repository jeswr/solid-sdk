// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import type { createAccount } from "./account.js";
import {
  ambientRead,
  type BrowserResponse,
  observeTraffic,
  sessionState,
  signedOutRead,
} from "./traffic.js";

type Account = Awaited<ReturnType<typeof createAccount>>;
type Traffic = ReturnType<typeof observeTraffic>;

// Playwright belongs to the web projects. Only require the actions used here.
interface Controls {
  getByRole(
    role: "button" | "textbox" | "menuitem",
    options: { name: string; exact: true },
  ): {
    fill(value: string): Promise<void>;
    click(): Promise<void>;
  };
  locator(selector: string): { fill(value: string): Promise<void> };
}

interface HostPage extends Controls {
  on(event: "request", listener: Traffic["request"]): unknown;
  on(event: "response", listener: Traffic["response"]): unknown;
  on(event: "popup", listener: () => void): unknown;
  waitForEvent(event: "popup"): Promise<Controls>;
  waitForResponse(predicate: (response: BrowserResponse) => boolean): Promise<unknown>;
  goto(url: string): Promise<unknown>;
  reload(): Promise<unknown>;
  evaluate(fn: typeof ambientRead, url: string): Promise<number>;
  evaluate(fn: typeof sessionState): ReturnType<typeof sessionState>;
  keyboard: { press(key: string): Promise<void> };
}

export async function signIn(page: HostPage, account: Account) {
  await page.getByRole("textbox", { name: "Account ID", exact: true }).fill(account.webId);
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const login = await popup;
  await login.locator("#email").fill(account.email);
  await login.locator("#password").fill(account.password);
  await login.getByRole("button", { name: "Log in", exact: true }).click();
  await login.getByRole("button", { name: "Authorize", exact: true }).click();
}

/** Drive both real development hosts, including independent reads from each new document. */
export async function exerciseSession(
  page: HostPage,
  account: Account,
  resource: string,
  view: {
    expectPrivate(): Promise<void>;
    expectAccountMenu(): Promise<void>;
    expectSignedOut(): Promise<void>;
  },
) {
  const traffic = observeTraffic(account.webId, resource);
  let popups = 0;
  page.on("request", traffic.request);
  page.on("response", traffic.response);
  page.on("popup", () => {
    popups++;
  });

  const expectDenied = async (probe: typeof ambientRead) => {
    // Wait for the wire observation as well as the result in the page. They
    // arrive over separate browser events and either one can finish first.
    const [, status] = await Promise.all([
      page.waitForResponse((response) => {
        const request = response.request();
        return request.method() === "GET" && request.url() === resource;
      }),
      page.evaluate(probe, resource),
    ]);
    assert.equal(status, 401);
    await traffic.expectDenied();
  };
  const expectPrivate = async () => {
    await view.expectPrivate();
    assert.deepEqual(await page.evaluate(sessionState), {
      webId: account.webId,
      remembered: [account.webId],
    });
    await traffic.expectRead();
    await expectDenied(ambientRead);
    await page.getByRole("button", { name: "Account menu", exact: true }).click();
    await view.expectAccountMenu();
  };
  const expectSignedOut = async () => {
    await view.expectSignedOut();
    await traffic.expectIdle();
    // Ambient fetch was public even during login. Probe the app's own core as
    // well, without allowing this negative check to launch interactive login.
    await expectDenied(signedOutRead);
    await expectDenied(ambientRead);
    traffic.expectGrants(["authorization_code", "refresh_token"], 1);
    assert.equal(popups, 1);
  };

  await page.goto("/");
  await view.expectSignedOut();
  await expectDenied(ambientRead);
  await signIn(page, account);
  await expectPrivate();
  traffic.expectGrants(["authorization_code"], 1);
  await page.keyboard.press("Escape");

  await page.reload();
  await expectPrivate();
  traffic.expectGrants(["authorization_code", "refresh_token"], 1);
  assert.equal(popups, 1);
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expectSignedOut();
  await page.reload();
  await expectSignedOut();
}
