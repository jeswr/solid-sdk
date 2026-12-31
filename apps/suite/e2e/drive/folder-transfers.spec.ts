// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { signInDemo } from "./fixtures";

const work = `${DEMO_ROOT}drive/Work/`;

for (const action of ["Move", "Trash", "Restore"] as const) {
  test(`a folder shows progress and can stop between files during ${action}`, async ({ page }) => {
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, (route) => route.abort());
    // Hold a read of the second original, after the first removal is durable.
    // A Cancel here must not let the second DELETE through.
    await page.addInitScript(
      ({ work, action }) => {
        let pod: typeof window.__suiteDemoPod;
        let released = false;
        const resume = new Promise<void>((resolve) =>
          window.addEventListener(
            "continue-transfer",
            () => {
              released = true;
              resolve();
            },
            { once: true },
          ),
        );
        Object.defineProperty(window, "__suiteDemoPod", {
          get: () => pod,
          set(next: NonNullable<typeof pod>) {
            if (pod === next) return;
            const send = next.fetch;
            let removed = 0;
            const checked: typeof fetch = async (input, init) => {
              const url = input instanceof Request ? input.url : String(input);
              const file =
                action !== "Restore"
                  ? url.startsWith(work)
                  : url.includes("/.trash/") && url.includes("/Work/");
              if (file && !url.endsWith("/")) {
                if (removed === 1 && !released && init?.method === "HEAD") await resume;
                if (init?.method === "DELETE")
                  sessionStorage.setItem("originals-removed", String(++removed));
              }
              return send(input, init);
            };
            pod = Object.assign(next, { fetch: checked });
          },
        });
      },
      { work, action },
    );
    await signInDemo(page);
    await page.waitForFunction(() => !!window.__suiteDemoPod);
    const names = Array.from({ length: 8 }, (_, index) => `Draft ${index}.txt`);
    await page.evaluate(
      async ({ work, names }) => {
        const pod = window.__suiteDemoPod;
        if (!pod) throw new Error("Missing demo storage");
        for (const name of names) {
          const made = await pod.fetch(work + encodeURIComponent(name), {
            method: "PUT",
            headers: { "content-type": "text/plain" },
            body: name,
          });
          if (!made.ok) throw new Error("Could not prepare the folder");
        }
      },
      { work, names },
    );
    const row = page
      .locator("tr[data-url]")
      .filter({ has: page.getByText("Work", { exact: true }) });
    if (action === "Move") {
      await row.press("m");
      const dialog = page.getByRole("dialog", { name: 'Move "Work"' });
      await dialog.getByRole("treeitem", { name: "Archive", exact: true }).click();
      await dialog.getByRole("button", { name: "Move", exact: true }).press("Enter");
    } else {
      await row.press("Shift+F10");
      await page.getByRole("menuitem", { name: /^Delete/ }).click();
    }
    const messages = page.locator('[aria-live="polite"] [data-sonner-toast]');
    const restore = page.getByRole("button", { name: "Restore: Work", exact: true });
    if (action === "Restore") {
      await expect(messages.filter({ hasText: "Deleted 'Work'" })).toBeVisible();
      await page.goto("/drive/trash", { waitUntil: "domcontentloaded" });
      await restore.press("Enter");
    }
    const progress = messages.filter({ hasText: "1 of 11 originals removed" });
    const cancel = progress.getByRole("button", { name: "Cancel", exact: true });
    await expect(cancel).toBeInViewport();
    // Use the notification region's keyboard shortcut, then the normal
    // tab order. Programmatic focus could hide an unreachable action.
    await page.keyboard.press("Alt+t");
    await expect(page.locator("[data-sonner-toaster]")).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(messages.filter({ hasText: "stopping" })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("continue-transfer")));
    await expect(
      messages.filter({
        hasText: action === "Move" ? /move stopped.*originals/i : /stopped.*Restore/i,
      }),
    ).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("originals-removed"))).toBe("1");
    if (action === "Move") {
      const copy = `${DEMO_ROOT}drive/Archive/Work/`;
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!window.__suiteDemoPod);
      expect(
        await page.evaluate(
          async ({ copy, work, names }) => {
            const pod = window.__suiteDemoPod;
            if (!pod) throw new Error("Missing demo storage");
            const files = ["Budget 2026.csv", ...names, "Report.pdf"].map(encodeURIComponent);
            const present = (under: string) =>
              Promise.all(
                files.map(async (file) => (await pod.fetch(under + file, { method: "HEAD" })).ok),
              );
            return [
              (await present(work)).filter(Boolean).length,
              (await present(copy)).filter(Boolean).length,
            ];
          },
          { copy, work, names },
        ),
      ).toEqual([9, 10]);
      return;
    }
    // The retry goes through the on-pod record after reloading the app.
    await page.goto("/drive/trash", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => window.dispatchEvent(new Event("continue-transfer")));
    await restore.press("Enter");
    await expect(messages.filter({ hasText: "Restored Work" })).toBeVisible();
    await expect(restore).toHaveCount(0);
    await page.getByRole("link", { name: "Go to My Drive", exact: true }).press("Enter");
    await page.waitForURL("/drive/my");
    await row.press("Enter");
    await page.waitForURL(/\/drive\/f\//);
    await expect(page.getByRole("heading", { level: 1, name: "Work", exact: true })).toBeVisible();
    await expect(page.locator("tbody .drv-name")).toHaveText([
      "Budget 2026.csv",
      ...names,
      "Report.pdf",
    ]);
    expect(
      await page.evaluate(
        async ({ work, names }) => {
          const pod = window.__suiteDemoPod;
          if (!pod) throw new Error("Missing demo storage");
          return Promise.all(
            names.map(async (name) => (await pod.fetch(work + encodeURIComponent(name))).text()),
          );
        },
        { work, names },
      ),
    ).toEqual(names);
  });
}
