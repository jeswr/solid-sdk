// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
import { expect, test, type Worker } from "@playwright/test";
import type { FromHost } from "../src/engine/worker/protocol.js";
import { confirmDemo, send, virtualPasskey } from "./browser.ts";

async function pauseSigning(worker: Worker, fail = false) {
  await worker.evaluate((fail) => {
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    const gate = new Promise<void>((resolve) => Reflect.set(globalThis, "releaseSigning", resolve));
    Reflect.set(globalThis, "signingEntered", false);
    crypto.subtle.sign = async (...args) => {
      crypto.subtle.sign = sign;
      Reflect.set(globalThis, "signingEntered", true);
      await gate;
      if (fail) throw new Error("Signing failed after verification.");
      return sign(...args);
    };
  }, fail);
}

for (const simulated of [true, false]) {
  test(`verification ends before delayed signing (simulated=${simulated})`, async ({ page }) => {
    if (!simulated) await virtualPasskey(page);
    await page.goto(simulated ? "/?demo=1" : "/");
    await page.getByRole("button", { name: "Confirm setup", exact: true }).click();
    if (simulated) await confirmDemo(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await send(page, "buy socks");

    const worker = page.workers()[0];
    if (!worker) throw new Error("Missing the engine worker");
    const approve = page.getByRole("button", { name: "Approve once", exact: true });
    await expect(approve).toBeVisible();
    for (const fail of [true, false]) {
      // Delay the actual device signature after verification, first failing it and then
      // allowing a retry to drive the real signed purchase to completion.
      await pauseSigning(worker, fail);
      await approve.click();
      const verification = page.getByRole("dialog", { name: "Confirm it is you" });
      if (simulated) await confirmDemo(page);
      const signing = page.getByRole("dialog", { name: "Signing…" });
      await expect(signing).toBeVisible();
      await expect
        .poll(() => worker.evaluate(() => Reflect.get(globalThis, "signingEntered")))
        .toBe(true);
      await expect(verification).toHaveCount(0);
      await page.keyboard.press("Escape");
      const cancel = page.getByRole("button", { name: "Cancel verification" });
      await expect(cancel).toHaveCount(0);
      await expect(cancel.click({ timeout: 200 })).rejects.toThrow();
      await expect(signing).toBeVisible();
      const stop = page.getByRole("button", { name: "Stop Errand", exact: true });
      await expect(stop).toBeEnabled();
      await expect(stop).toBeFocused();
      expect(await stop.evaluate((element) => !!element.closest("[inert]"))).toBe(false);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.locator(".receipt-head")).toHaveCount(0);
      await worker.evaluate(() => Reflect.get(globalThis, "releaseSigning")());
      await expect(signing).toHaveCount(0);
      if (fail) {
        await expect(page.getByRole("alert")).toHaveText("Signing failed after verification.");
        await expect(approve).toBeFocused();
        await expect(page.locator(".receipt-head")).toHaveCount(0);
      } else {
        await expect(page.locator(".receipt-head")).toHaveCount(1);
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(page.locator("#composer")).toBeFocused();
      }
      await expect(page.getByText(/Nothing was approved|Verification was cancelled/)).toHaveCount(
        0,
      );
    }
    await expect(
      page.locator(".progress").filter({ hasText: "Checking the purchase" }),
    ).toContainText("1 of 1 done");
  });

  test(`Stop during signing prevents the verified purchase (simulated=${simulated})`, async ({
    page,
  }) => {
    if (!simulated) await virtualPasskey(page);
    await page.goto(simulated ? "/?demo=1" : "/");
    await page.getByRole("button", { name: "Confirm setup", exact: true }).click();
    if (simulated) await confirmDemo(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await send(page, "buy socks");
    const approve = page.getByRole("button", { name: "Approve once", exact: true });
    await expect(approve).toBeVisible();
    const worker = page.workers()[0];
    if (!worker) throw new Error("Missing the engine worker");
    await pauseSigning(worker);
    await worker.evaluate(() => {
      const post = self.postMessage.bind(self);
      self.postMessage = (message: FromHost) => {
        if (message.type === "error")
          Reflect.set(globalThis, "signingRefusal", message.error.message);
        post(message);
      };
    });
    await approve.click();
    if (simulated) await confirmDemo(page);
    await expect(page.getByRole("dialog", { name: "Signing…" })).toBeVisible();
    await expect
      .poll(() => worker.evaluate(() => Reflect.get(globalThis, "signingEntered")))
      .toBe(true);
    await expect(page.getByRole("dialog", { name: "Confirm it is you" })).toHaveCount(0);
    await expect(page.locator(".receipt-head")).toHaveCount(0);

    await page.getByRole("button", { name: "Stop Errand", exact: true }).click();
    await expect(page.locator(".stopped-banner")).toContainText(
      "Stopped. Errand will take no action until you resume.",
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Cancelled by stop:/ })).toBeVisible();
    const progress = page.locator(".progress").filter({ hasText: "Checking the purchase" });
    await expect(progress).toContainText("0 of 1 done");
    await expect(progress.locator(".steps .stopped")).toHaveCount(1);

    // Let the already verified signature finish and wait for the host's final refusal.
    await worker.evaluate(() => Reflect.get(globalThis, "releaseSigning")());
    await expect
      .poll(() => worker.evaluate(() => Reflect.get(globalThis, "signingRefusal")))
      .toBe("The shopping session changed.");
    await expect(page.locator(".receipt-head")).toHaveCount(0);
    await expect(progress).not.toContainText("needs you");
    await expect(
      page.getByText(/You approved this|Nothing was approved|Verification was cancelled/),
    ).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".stopped-banner")).toBeVisible();
    await expect(page.locator(".receipt-head")).toHaveCount(0);
    await expect(progress.locator(".steps .stopped")).toHaveCount(1);
    await expect(progress).toContainText("0 of 1 done");
    await expect(page.getByRole("button", { name: /^Cancelled by stop:/ })).toBeVisible();
  });
}

test("cancelled verification closes before a delayed refusal and restores the unlocked trigger", async ({
  page,
}) => {
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Confirm setup", exact: true }).click();
  await confirmDemo(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await send(page, "buy socks");
  const approve = page.getByRole("button", { name: "Approve once", exact: true });
  await expect(approve).toBeVisible();
  const worker = page.workers()[0];
  if (!worker) throw new Error("Missing the engine worker");
  await worker.evaluate(() => {
    const post = self.postMessage.bind(self);
    self.postMessage = (message: FromHost) => {
      if (message.type === "error") {
        self.postMessage = post;
        Reflect.set(globalThis, "releaseRefusal", () => post(message));
      } else post(message);
    };
  });
  await approve.click();
  const verification = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(verification).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(verification).toHaveCount(0);
  await expect
    .poll(() => worker.evaluate(() => typeof Reflect.get(globalThis, "releaseRefusal")))
    .toBe("function");
  await expect(approve).toBeDisabled();
  await expect(page.getByRole("dialog", { name: "Signing…" })).toHaveCount(0);
  await worker.evaluate(() => Reflect.get(globalThis, "releaseRefusal")());
  await expect(approve).toBeEnabled();
  await expect(approve).toBeFocused();
  await expect(page.getByRole("alert")).toContainText(
    "Verification was cancelled. Nothing was approved.",
  );
  await expect(page.locator(".receipt-head")).toHaveCount(0);
});

test("setup mandate details can be reached and expanded with the keyboard", async ({ page }) => {
  await page.goto("/?demo=1");
  const confirm = page.getByRole("button", { name: "Confirm setup", exact: true });
  await expect(confirm).toBeVisible();
  await confirm.focus();
  await page.keyboard.press("Shift+Tab");
  const summary = page.locator("summary", { hasText: "Mandate and representation to sign" });
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sheet details")).toHaveAttribute("open", "");
  await expect(page.locator(".sheet details pre")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator(".sheet details")).not.toHaveAttribute("open", "");
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
});

test("dialog focus includes editable content and native media controls", async ({ page }) => {
  await page.goto("/?demo=1");
  const confirm = page.getByRole("button", { name: "Confirm setup", exact: true });
  await expect(confirm).toBeVisible();
  await page.locator(".sheet-body").evaluate((body) => {
    const editable = document.createElement("div");
    editable.id = "dialog-editable";
    editable.contentEditable = "true";
    editable.textContent = "Editable note";
    const nested = document.createElement("div");
    nested.contentEditable = "true";
    editable.append(nested);
    const skipped = document.createElement("div");
    skipped.contentEditable = "true";
    skipped.tabIndex = -1;
    const audio = document.createElement("audio");
    audio.controls = true;
    const video = document.createElement("video");
    video.controls = true;
    body.append(editable, skipped, audio, video);
  });
  await confirm.focus();
  for (const selector of [
    "#dialog-editable",
    ".sheet audio",
    ".sheet video",
    "[data-dialog-stop]",
  ]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(selector)).toBeFocused();
  }
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".sheet video")).toBeFocused();
});
