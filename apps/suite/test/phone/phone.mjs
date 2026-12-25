// AUTHORED-BY Claude Opus 5.6
// A phone for the bundled app: the real `build:native` export at its real origin and CSP, in a
// touch viewport with the system bars' insets, on a stand-in for the native plugins. Sign-in opens
// a separate browser, as the platform's own does, and comes back through the app's redirect.
// It covers what the page does with the phone; the Android and iOS code has its own suites.
import { fileURLToPath } from "node:url";
import { serveExport } from "../native-browser/server.mjs";

export const APP = "https://localhost";
const REDIRECT = "org.jeswr.suite:/oauth/callback";
const bridge = fileURLToPath(new URL("./bridge.js", import.meta.url));
const www = process.env.SUITE_PHONE_EXPORT ?? fileURLToPath(new URL("../../www", import.meta.url));

const error = (code, message = code) => ({ error: { code, message } });

/** In memory, but with the versions and codes of the platform store. `refusal` names one. */
function secureStore(refusal) {
  const entries = new Map();
  let version = 0;
  let unlock = false;
  return {
    takeMigrationNotice: () => ({ signInAgain: false }),
    status: () => ({ available: true, userPresence: true, hardwareBacked: true }),
    get: ({ key }) =>
      entries.has(key) && refusal()
        ? error(refusal())
        : (entries.get(key) ?? { value: null, version: 0 }),
    set({ key, value, version: next }) {
      version = Math.max(version + 1, next ?? 0);
      entries.set(key, { value, version });
      return { version };
    },
    remove({ key }) {
      entries.delete(key);
      return {};
    },
    clear() {
      entries.clear();
      return {};
    },
    cancel: () => ({}),
    unlockPreference: () => ({ enabled: unlock }),
    setUnlockPreference({ enabled }) {
      unlock = enabled;
      return { enabled };
    },
  };
}

/** The system browser: signs in at the provider and catches the redirect back to the app. */
async function systemBrowser(browser, url, account) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const page = await context.newPage();
    const callback = new Promise((resolve) => {
      page.on("response", (response) => {
        const location = response.headers().location;
        if (location?.startsWith(REDIRECT)) resolve(location);
      });
    });
    await page.goto(url);
    await page.locator("#email").fill(account.email);
    await page.locator("#password").fill(account.password);
    await page.keyboard.press("Enter");
    await page.locator("#authorize").click();
    return await callback;
  } finally {
    await context.close();
  }
}

/**
 * Opens the app on a phone.
 * @param {import("@playwright/test").Browser} browser
 * @param {{
 *   account?: { email: string, password: string },
 *   platform?: "android" | "ios",
 *   insets?: { top: number, bottom: number },
 *   viewport?: { width: number, height: number },
 *   colorScheme?: "light" | "dark",
 * }} [options]
 */
export async function openPhone(browser, options = {}) {
  const {
    account,
    platform = "android",
    insets = { top: 24, bottom: 24 },
    viewport = { width: 412, height: 915 },
    colorScheme = "light",
  } = options;
  const server = await serveExport(www);
  const context = await browser.newContext({
    viewport,
    colorScheme,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
  });
  /** Every plugin call, for tests to read. */
  const calls = [];
  let refusal;
  const store = secureStore(() => refusal);
  const plugins = {
    SuiteSecureStore: store,
    SuiteAuthSession: {
      authenticate: async ({ url }) =>
        account ? { url: await systemBrowser(browser, url, account) } : error("USER_CANCELLED"),
      cancel: () => ({}),
    },
    SuiteShareIntake: { getPending: () => ({ batches: [] }), acknowledge: () => ({}) },
    SuitePush: {
      status: () => error("push-unavailable"),
      consumeLaunchRoute: () => ({ launchRoute: null }),
    },
    SuiteFiles: { pdfClear: () => ({}) },
    SystemBars: { setStyle: () => ({}) },
    App: { exitApp: () => ({}), minimizeApp: () => ({}) },
  };
  await context.exposeFunction("__phoneCall", async (name, method, args) => {
    calls.push({ name, method, args });
    const run = plugins[name]?.[method];
    if (!run) return error("UNIMPLEMENTED", `${name}.${method} is not on this test phone`);
    try {
      const value = await run(args);
      return value?.error ? value : { value };
    } catch (cause) {
      return error("FAILED", String(cause));
    }
  });
  await context.addInitScript(`window.__phonePlatform = ${JSON.stringify(platform)};`);
  await context.addInitScript({ path: bridge });
  await context.route(`${APP}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const response = await fetch(`${server.url}${url.pathname}${url.search}`, {
      headers: request.headers(),
    });
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(
        [...response.headers].filter(
          ([name]) =>
            !["connection", "keep-alive", "transfer-encoding", "content-length"].includes(name),
        ),
      ),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  /** Puts a page under the phone's system bars. */
  const inset = async (target) => {
    const devtools = await context.newCDPSession(target);
    await devtools.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { ...insets, left: 0, right: 0 },
    });
  };
  const page = await context.newPage();
  await inset(page);
  return {
    context,
    page,
    inset,
    calls,
    insets,
    /** Launches the app from its icon. */
    launch: () => page.goto(`${APP}/`),
    open: (path) => page.goto(`${APP}${path}`),
    /** Presses the Android back button; the page decides what it does. */
    back: async () => {
      // Not history.length: that counts the blank page this browser opened with.
      const canGoBack = await page.evaluate(() => window.navigation.canGoBack);
      return page.evaluate(
        (can) => window.__phoneEmit("App", "backButton", { canGoBack: can }),
        canGoBack,
      );
    },
    /** Waits until the app has sent nothing to the pod for a while. */
    settled: async (pod, quiet = 1500) => {
      let last = Date.now();
      const sent = (request) => {
        if (request.url().startsWith(new URL(pod).origin)) last = Date.now();
      };
      page.on("request", sent);
      while (Date.now() - last < quiet) await page.waitForTimeout(100);
      page.off("request", sent);
    },
    /**
     * Connects the phone, or takes its network away. A page Playwright opens offline still says
     * it is online, and hears of no change; a phone's web view does both.
     */
    network: async (connected) => {
      await context.setOffline(!connected);
      const tell = (value) => {
        Object.defineProperty(Navigator.prototype, "onLine", {
          configurable: true,
          get: () => value,
        });
      };
      await context.addInitScript(tell, connected);
      await page.evaluate(tell, connected);
      await page.evaluate(
        (name) => window.dispatchEvent(new Event(name)),
        connected ? "online" : "offline",
      );
    },
    /** From now on the person dismisses the fingerprint prompt ("cancelled"), or passes it. */
    refuseUnlock: (code) => {
      refusal = code;
    },
    signIn: async (webId) => {
      await page.getByRole("textbox", { name: "Account ID" }).fill(webId);
      await page.keyboard.press("Enter");
    },
    close: async () => {
      await context.close();
      await server.close();
    },
  };
}
