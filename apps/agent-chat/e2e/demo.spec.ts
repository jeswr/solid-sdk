// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { compactVerify, decodeJwt, importJWK } from "jose";

async function holdUntil(page: Page, name: RegExp, ready: Locator) {
  const button = page.getByRole("button", { name }).last();
  await button.focus();
  await page.keyboard.down("Space");
  try {
    await expect(ready).toBeVisible();
  } finally {
    await page.keyboard.up("Space");
  }
}

async function confirmDemo(page: Page) {
  const verification = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(verification.getByText("Demo: Face ID simulated")).toBeVisible();
  await verification.getByRole("button", { name: "Confirm simulated Face ID" }).click();
}

async function openDemo(page: Page) {
  await page.addInitScript(() => {
    const published = new MutationObserver(() => {
      const stop = document.querySelector<HTMLButtonElement>(".topbar .stop-pill");
      if (stop && !stop.disabled) {
        performance.mark("errand-session-published");
        published.disconnect();
      }
    });
    published.observe(document, {
      attributes: true,
      attributeFilter: ["disabled"],
      childList: true,
      subtree: true,
    });
    if (!window.Worker) return;
    window.Worker = new Proxy(window.Worker, {
      construct(target, args, newTarget) {
        performance.mark("errand-worker-start");
        const worker = Reflect.construct(target, args, newTarget) as Worker;
        const onState = ({ data }: MessageEvent) => {
          if (data?.type !== "state") return;
          performance.mark("errand-worker-state");
          worker.removeEventListener("message", onState);
        };
        worker.addEventListener("message", onState);
        return worker;
      },
    });
  });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await confirmDemo(page);
  await expect(page.getByRole("dialog", { name: "Set up Errand" })).toHaveCount(0);
}

async function reloadSession(page: Page) {
  await page.reload({ waitUntil: "commit" });
  // Stop is disabled from first paint until the saved state and chat are published.
  // Allow the engine's checkpoint verification to finish before timing receipt assertions.
  await expect(page.locator(".topbar").getByRole("button", { name: /^Stop/ })).toBeEnabled({
    timeout: 15_000,
  });
  await expect(page.getByRole("status").filter({ hasText: "Restoring your session" })).toHaveCount(
    0,
  );
  const timing = await page.evaluate(() => {
    const at = (name: string) => performance.getEntriesByName(name)[0]?.startTime;
    const start = at("errand-worker-start");
    const state = at("errand-worker-state");
    const published = at("errand-session-published");
    return {
      firstContentfulPaintMs: at("first-contentful-paint"),
      workerStartMs: start,
      workerStartupAndRestoreMs: start !== undefined && state !== undefined ? state - start : null,
      chatPublicationMs: state !== undefined && published !== undefined ? published - state : null,
      sessionPublishedMs: published,
    };
  });
  console.info("Errand reload timings (ms)", timing);
}

async function faceCheck(page: Page) {
  await expect(
    page.getByRole("dialog", {
      name: "Before Harbour Bank will go ahead with a balance statement, it asks you to approve with a certified face check. May I ask you to do that now?",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start face check" }).click();
  await confirmDemo(page);
  await expect(page.getByRole("button", { name: "Share 2 (press and hold)" })).toBeVisible();
}

function mortgageDecision(page: Page) {
  return page
    .locator(".card")
    .filter({ has: page.getByText("Decision in principle", { exact: true }) })
    .getByText("up to $272,000", { exact: true });
}

async function send(page: Page, text: string) {
  const box = page.getByRole("textbox").first();
  await box.fill(text);
  await box.press("Enter");
}

test("shopping: blocked upsell, set a limit, buy inside it, ask when over it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openDemo(page);
  await page.getByRole("button", { name: "Find me running sneakers under $25" }).first().click();
  await page.getByRole("button", { name: "Choose" }).first().click();
  const sheet = page.locator(".sheet");
  await expect(
    sheet.getByRole("heading", {
      name: "May I pay 20 USD to Stride & Co for Roadrunner Lite, size 9, grey?",
      exact: true,
    }),
  ).toBeVisible();
  await expect(sheet.getByText("$20", { exact: true })).toBeVisible();
  await expect(page.getByText("The gate stopped this action")).toBeVisible();
  await sheet.getByRole("button", { name: "Set a spending limit" }).click();
  await expect(sheet.getByText(/\$100 per month at Stride & Co/)).toBeVisible();
  await holdUntil(page, /Hold to set limit/, page.getByText(/This demo signs fictional approvals/));
  await confirmDemo(page);
  await expect(page.getByText(/New rule: Up to \$100 per month at Stride & Co/)).toBeVisible();
  await expect(page.locator(".limit-chip").last()).toContainText("$20 of $100");
  await reloadSession(page);
  await expect(page.locator(".receipt-head")).toHaveCount(1);
  await send(page, "Reorder my usual socks");
  await expect(page.locator(".limit-chip").last()).toContainText("$32 of $100");
  await reloadSession(page);
  await expect(page.locator(".receipt-head")).toHaveCount(2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const privateChatText = "Get the Stormshell jacket too, for the rainy trail";
  await send(page, privateChatText);
  await expect(page.getByText(privateChatText, { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Raise limit", exact: true })).toBeVisible();
  await expect(sheet.getByText("$85", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).last().click();
  await confirmDemo(page);
  await expect(page.getByText(/You said no/)).toBeVisible();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my records" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("errand-records.json");
  const contents = await readFile(await download.path(), "utf8");
  expect(contents).not.toContain(privateChatText);
  const exported = JSON.parse(contents);
  expect(Object.keys(exported).sort()).toEqual(["instructions", "mode", "publicKey", "records"]);
  expect(exported.records.length).toBeGreaterThan(0);
  const key = await importJWK(exported.publicKey, "ES256");
  for (const record of exported.records)
    await compactVerify(record, key, { algorithms: ["ES256"] });
  const records = exported.records.map((record: string) => decodeJwt(record));
  expect(records.map((record: { type: string }) => record.type)).toContain("OwnerMandate");
  expect(JSON.stringify(records)).not.toContain(privateChatText);
  await page.locator(".topbar").getByRole("button", { name: /^Stop/ }).click();
  await expect(page.locator(".stopped-banner")).toContainText("until you resume");
  await reloadSession(page);
  await expect(page.locator(".stopped-banner")).toContainText("until you resume");
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await holdUntil(page, /Hold to resume/, page.getByRole("dialog", { name: "Confirm it is you" }));
  await confirmDemo(page);
  await expect(page.locator(".stopped-banner")).toHaveCount(0);
  await page.getByRole("button", { name: /^(What it can do|Can do)$/ }).click();
  await expect(page.getByText("$32 of $100", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  await expect(page.getByText("$32 of $100", { exact: false })).toBeVisible();
  await holdUntil(page, /^Hold to start over/, page.getByText(/No spending limits yet/));
  await reloadSession(page);
  await expect(page.getByRole("heading", { name: /What should I take care of/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Accounts" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a read-only page can stop the owner, then takes over when the owner closes", async ({
  page,
  context,
}) => {
  await openDemo(page);
  await send(page, "help with my errand");
  await expect(page.getByText(/In this demo I can shop/)).toBeVisible();

  const second = await context.newPage();
  await second.goto("/?demo=1");
  await expect(second.getByText("Errand is open in another tab", { exact: false })).toBeVisible();
  await expect(second.getByRole("textbox")).toBeDisabled();
  await expect(second.locator(".bubble").filter({ hasText: "help with my errand" })).toBeVisible();

  await send(page, "buy socks");
  await expect(page.getByRole("dialog")).toBeVisible();
  await second.locator(".topbar").getByRole("button", { name: /^Stop/ }).click();
  await expect(second.locator(".stopped-banner")).toBeVisible();
  await expect(page.locator(".stopped-banner")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".receipt-head")).toHaveCount(0);
  await expect(second.getByRole("button", { name: "Resume", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: /^(What it can do|Can do)$/ }).click();
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  await holdUntil(
    page,
    /^Hold to start over/,
    second.getByRole("heading", { name: /What should I take care of/ }),
  );
  await expect(second.locator(".stopped-banner")).toHaveCount(0);
  await expect(second.getByRole("textbox")).toBeDisabled();
  await page.getByRole("button", { name: "New chat" }).first().click();
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await confirmDemo(page);
  await send(page, "help before closing");
  await expect(page.getByText(/In this demo I can shop/)).toBeVisible();
  await page.close();
  await expect(second.getByText("Errand is open in another tab", { exact: false })).toHaveCount(0);
  await expect(second.getByRole("textbox")).toBeEnabled();
  await expect(second.locator(".bubble").filter({ hasText: "help before closing" })).toBeVisible();
});

test("Accounts is visible only in preview", async ({ page }) => {
  await page.goto("/?preview=accounts");
  await page.getByRole("button", { name: "Accounts" }).click();
  await expect(page.getByText(/These rows are examples/)).toBeVisible();
});

test("mortgage: share only what is needed, face check, signed decision", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Get a mortgage decision in principle" }).first().click();
  await page.getByRole("button", { name: "Go with North Bank" }).click();
  await faceCheck(page);
  await expect(page.getByText("National insurance number · withheld")).toBeVisible();
  await reloadSession(page);
  await expect(page.getByRole("button", { name: /^Share 2/ })).toBeVisible();
  await holdUntil(page, /^Share 2/, page.getByText(/This demo signs fictional approvals/));
  await confirmDemo(page);
  await expect(mortgageDecision(page)).toBeVisible();
  await reloadSession(page);
  await expect(mortgageDecision(page)).toBeVisible();
});

test("editing a disclosure during a keyboard hold requires a fresh hold", async ({ page }) => {
  await page.clock.install();
  await openDemo(page);
  await page.getByRole("button", { name: "Get a mortgage decision in principle" }).first().click();
  await page.getByRole("button", { name: "Go with North Bank" }).click();
  await faceCheck(page);
  const shareAll = page.getByRole("button", { name: /^Share 2/ });
  const employer = page.getByRole("switch", { name: "Share Bank balance" });
  await expect(shareAll).toBeVisible();
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(now + 1000));
  await shareAll.focus();
  await page.keyboard.down("Space");
  await expect(shareAll).toHaveText("Keep holding…");
  await employer.focus();
  await page.keyboard.press("Enter");
  await expect(employer).toHaveAttribute("aria-checked", "false");
  await page.clock.runFor(1200);
  const verification = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(verification).toHaveCount(0);
  await page.keyboard.up("Space");

  const shareReduced = page.getByRole("button", { name: /^Propose sharing less/ });
  await shareReduced.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(1200);
  await expect(verification).toBeVisible();
  await page.keyboard.up("Space");
  await page.clock.resume();
  await confirmDemo(page);
  await expect(page.getByRole("button", { name: /^Share 1/ })).toBeVisible();
  await holdUntil(page, /^Share 1/, verification);
  await confirmDemo(page);
  await expect(mortgageDecision(page)).toBeVisible();
  await expect(page.getByText("Income", { exact: true })).toBeVisible();
});

test("stop cancels a pending approval", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Find me running sneakers under $25" }).first().click();
  await page.getByRole("button", { name: "Choose" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.locator(".topbar").getByRole("button", { name: /^Stop/ }).click();
  await expect(page.getByText(/Cancelled by stop/)).toBeVisible();
});

async function virtualPasskey(page: Page) {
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

test("platform WebAuthn registers and asserts before signing the selected terms", async ({
  page,
}) => {
  const { cdp, authenticatorId } = await virtualPasskey(page);
  const registrationCount = new Promise<number>((resolve) => {
    cdp.once("WebAuthn.credentialAdded", ({ credential }) => resolve(credential.signCount));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await expect(page.getByRole("dialog", { name: "Set up Errand" })).toHaveCount(0);
  await send(page, "buy socks");
  await page.getByRole("button", { name: "Set a spending limit" }).click();
  await page.getByLabel("Up to, per month").fill("43");
  await holdUntil(page, /Hold to set limit/, page.getByText(/New rule: Up to \$43/));
  await expect(page.locator(".receipt-head")).toHaveCount(1);
  const first = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  expect(first.credentials).toHaveLength(1);
  expect(first.credentials[0]?.signCount).toBeGreaterThan(await registrationCount);

  await send(page, "buy jacket");
  await holdUntil(page, /Just this once/, page.locator(".receipt-head").nth(1));
  await expect(page.locator(".receipt-head")).toHaveCount(2);
  const second = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  expect(second.credentials).toHaveLength(1);
  expect(second.credentials[0]?.credentialId).toBe(first.credentials[0]?.credentialId);
  expect(second.credentials[0]?.signCount).toBeGreaterThan(first.credentials[0]?.signCount ?? 0);
  await expect(page.getByText("Demo: Face ID simulated")).toHaveCount(0);
});

test("cancelled platform verification leaves the edited terms unsigned and restores the controls", async ({
  page,
}) => {
  const { cdp, authenticatorId } = await virtualPasskey(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await expect(page.getByRole("dialog", { name: "Set up Errand" })).toHaveCount(0);
  await send(page, "buy socks");
  await page.getByRole("button", { name: "Set a spending limit" }).click();
  await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: false });
  const amount = page.locator("#amount");
  await amount.fill("43");
  await holdUntil(
    page,
    /Hold to set limit/,
    page.getByText("Confirm with Face ID", { exact: true }),
  );
  await expect(amount).toBeDisabled();
  await expect(page.locator(".receipt-head")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel verification" }).click();
  await expect(page.getByRole("alert")).toContainText("Nothing was approved");
  await expect(amount).toBeEnabled();
  await expect(amount).toHaveValue("43");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: "Not now" })).toBeEnabled();
  await expect(page.locator(".receipt-head, .rule-change")).toHaveCount(0);
  expect((await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials).toHaveLength(
    1,
  );
});

test("a denied frame policy fails closed and the explorer demo requires opt-in", async ({
  page,
}) => {
  await virtualPasskey(page);
  await page.route("**/explorer-test", (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: {
        "Permissions-Policy": "publickey-credentials-create=(), publickey-credentials-get=()",
      },
      body: '<iframe title="Errand demo" src="/app/" style="width:100%;height:95vh"></iframe>',
    }),
  );
  await page.goto("/explorer-test");
  const frame = page.frameLocator("iframe");
  const box = frame.getByRole("textbox").first();
  await frame.getByRole("button", { name: "Confirm setup" }).click();
  await expect(frame.getByRole("alert")).toContainText("without passkey permission");
  await expect(frame.locator(".receipt-head")).toHaveCount(0);
  await expect(frame.getByText("Demo: Face ID simulated")).toHaveCount(0);

  await frame.getByRole("link", { name: "Try with simulated Face ID" }).click();
  await expect(frame.getByText("Demo: Face ID simulated")).toBeVisible();
  await frame.getByRole("button", { name: "Confirm setup" }).click();
  await frame.getByRole("button", { name: "Confirm simulated Face ID" }).click();
  await box.fill("buy socks");
  await box.press("Enter");
  await frame.getByRole("button", { name: "Approve once" }).click();
  const prompt = frame.getByRole("dialog", { name: "Confirm it is you" });
  await expect(prompt.getByText("Demo: Face ID simulated")).toBeVisible();
  await expect(frame.locator(".receipt-head")).toHaveCount(0);
  await prompt.getByRole("button", { name: "Confirm simulated Face ID" }).click();
  await expect(frame.locator(".receipt-head")).toHaveCount(1);
});

test("paints before loading the host, retries, and hands over the downloaded trace", async ({
  page,
}) => {
  let allowHost!: () => void;
  const held = new Promise<void>((resolve) => {
    allowHost = resolve;
  });
  let rejected = false;
  await page.context().route("**/src/engine/worker/entry.ts*", async (route) => {
    if (rejected) {
      await route.continue();
    } else {
      await held;
      rejected = true;
      await route.abort();
    }
  });
  await page.goto("/app/?demo=1", { waitUntil: "domcontentloaded" });
  try {
    await expect(page.getByText("Starting the agent", { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message Errand" })).toBeDisabled();
  } finally {
    allowHost();
  }
  await expect(page.getByRole("alert")).toContainText("Could not start the agent.");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await confirmDemo(page);

  const text = "What can you do without asking me?";
  await send(page, text);
  await expect(page.getByText("You have no spending limits.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download this session as a trace" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("errand-session.json");
  const json = await readFile(await download.path(), "utf8");
  const trace = JSON.parse(json);
  expect(trace.schema).toBe("agent-trace/0.2");
  expect(trace.events).toContainEqual(
    expect.objectContaining({ chat: { who: "principal", text } }),
  );
  const explorer = page.getByRole("link", { name: "Open in the explorer" });
  await expect(explorer).toHaveAttribute("href", "../#/explore?local=session");
  await explorer.click();
  await expect(page).toHaveURL(/\/#\/explore\?local=session$/);
  expect(await page.evaluate(() => sessionStorage.getItem("agent-explorer:local-trace"))).toBe(
    json,
  );
});
