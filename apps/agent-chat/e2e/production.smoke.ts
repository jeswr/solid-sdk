// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30)
// AUTHORED-BY Claude Opus 5.5 (smoke fix)
import { readFile } from "node:fs/promises";
import { readTraceText } from "@jeswr/agent-reference/host";
import { expect, test } from "@playwright/test";
import type { FromHost } from "../src/engine/worker/protocol.js";
import { holdUntil, openBackgroundPage, send, virtualPasskey } from "./browser.ts";
import { cspWorkerPath, productionOrigin, productionPaths } from "./production-server.ts";

test("worker, passkey approval, reload, cross-tab Stop and trace export", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const violations: string[] = [];
  context.on("console", (message) => {
    if (/securitypolicyviolation|content security policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      console.error("securitypolicyviolation", event.effectiveDirective, event.blockedURI);
    });
  });

  const artifact = testInfo.project.name === "artifact";
  const { cdp, authenticatorId } = await virtualPasskey(page);
  const worker = page.waitForEvent("worker");
  const response = await page.goto(".");
  expect(response?.ok()).toBe(true);
  const policy = page.locator('meta[http-equiv="Content-Security-Policy"]');
  const workerUrl = new URL((await worker).url());
  if (artifact) {
    const header = await response?.headerValue("content-security-policy");
    expect(header).toMatch(/worker-src 'self' blob:/);
    expect(header).toBe(`${await policy.getAttribute("content")}; frame-ancestors 'none'`);
    expect(workerUrl.protocol).toBe("blob:");
  } else {
    await expect(policy).toHaveAttribute("content", /(?:^|; )worker-src 'self'(?:;|$)/);
    expect(workerUrl.origin).toBe(new URL(page.url()).origin);
    expect(workerUrl.pathname).toMatch(new RegExp(`^${productionPaths.pages}assets/.+\\.js$`));
  }
  expect(violations).toEqual([]);

  const composer = page.getByRole("textbox", { name: "Message Errand" });
  await page.getByRole("button", { name: "Confirm setup" }).click();
  await expect(composer).toBeEnabled();
  const before = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  expect(before.credentials).toHaveLength(1);
  const purchase = "buy socks";
  await send(page, purchase);
  await page.getByRole("button", { name: "Set a spending limit" }).click();
  await page.getByLabel("Up to, per month").fill("43");
  await holdUntil(page, /Hold to set limit/, page.getByText(/New rule: Up to \$43/));
  await expect(page.getByRole("button", { name: /^Covered by your new limit/ })).toBeVisible();
  const receipts = page.locator(".receipt-head");
  await expect(receipts).toHaveCount(1);
  const after = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  expect(after.credentials).toHaveLength(1);
  expect(after.credentials[0]?.credentialId).toBe(before.credentials[0]?.credentialId);
  expect(after.credentials[0]?.signCount).toBeGreaterThan(before.credentials[0]?.signCount ?? 0);
  await expect(page.getByText("Demo: Face ID simulated")).toHaveCount(0);

  await page.reload();
  await expect(composer).toBeEnabled();
  await expect(receipts).toHaveCount(1);
  await expect(page.locator(".limit-chip").last()).toContainText("$12 of $43");
  await expect(page.getByRole("dialog", { name: "Set up Errand" })).toHaveCount(0);

  await send(page, "buy jacket");
  await expect(page.getByRole("button", { name: "Raise limit", exact: true })).toBeVisible();
  const second = await openBackgroundPage(context);
  await second.goto(".");
  await expect(second.getByText(/Errand is open in another tab/)).toBeVisible();
  await expect(second.getByRole("textbox", { name: "Message Errand" })).toBeDisabled();
  await second.getByRole("button", { name: "Stop Errand" }).click();
  await expect(second.locator(".stopped-banner")).toBeVisible();
  await expect(page.locator(".stopped-banner")).toContainText("until you resume");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Cancelled by stop/ })).toBeVisible();
  await expect(receipts).toHaveCount(1);

  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download this session as a trace" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("errand-session.json");
  const json = await readFile(await download.path(), "utf8");
  // Errand exports the compact format. The reference reader verifies its records and expands it.
  expect(JSON.parse(json).schema).toBe("agent-trace/0.2");
  const trace = readTraceText(json);
  expect(trace.schema).toBe("agent-trace/0.1");
  expect(trace.events).toContainEqual(
    expect.objectContaining({ chat: { who: "principal", text: purchase } }),
  );
  if (artifact) {
    await page.getByRole("link", { name: "Open in the explorer" }).click();
    await expect(page).toHaveURL(new URL("../#/explore?local=session", baseURL).href);
    expect(await page.evaluate(() => sessionStorage.getItem("agent-explorer:local-trace"))).toBe(
      json,
    );
  }
  expect(violations).toEqual([]);
});

test("reports exactly one CSP violation for blocked eval in a worker", async ({ page }) => {
  const started = page.waitForEvent("worker");
  await page.goto(new URL(productionPaths.pages, productionOrigin).href);
  const entry = (await started).url();
  const probe = new URL(cspWorkerPath, productionOrigin);
  probe.searchParams.set("entry", entry);
  const result = await page.evaluate(
    (url) =>
      new Promise<{ blocked: boolean; diagnostics: FromHost[] }>((resolve, reject) => {
        const worker = new Worker(url, { type: "module" });
        const diagnostics: FromHost[] = [];
        let blocked = false;
        worker.addEventListener(
          "error",
          (event) => {
            worker.terminate();
            reject(new Error(event.message));
          },
          { once: true },
        );
        worker.addEventListener(
          "message",
          ({
            data,
          }: MessageEvent<
            | FromHost
            | {
                type: "probe";
                blocked: boolean;
              }
          >) => {
            if (data.type === "diagnostic") diagnostics.push(data);
            if (data.type === "probe") {
              blocked = data.blocked;
              // Keep listening through a protocol round trip after the eval attempt.
              worker.postMessage({ type: "open", id: 1, options: { commit: "csp-smoke" } });
            }
            if (data.type === "result" || data.type === "error") {
              worker.terminate();
              if (data.type === "error") reject(new Error(data.error.message));
              else resolve({ blocked, diagnostics });
            }
          },
        );
      }),
    probe.href,
  );
  expect(result).toEqual({
    blocked: true,
    diagnostics: [
      {
        type: "diagnostic",
        diagnostic: "securitypolicyviolation",
        effectiveDirective: "script-src",
        blockedURI: "eval",
        disposition: "enforce",
      },
    ],
  });
});
