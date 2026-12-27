// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { HEALTH_QUEUE_LOCK } from "../../src/apps/health/lib/browser/entry-lock";
import { HEALTH_PENDING_PREFIX } from "../../src/apps/health/lib/browser/pending-key";
import { serialiseFhirBundle } from "../../src/apps/health/lib/fhir";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await ready(page, "/health", "Summary");
});

/** Pause the real demo write after the medicine has been read. */
async function holdDosePut(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      set(pod: { fetch: typeof fetch }) {
        const send = pod.fetch;
        let first = true;
        pod.fetch = async (input, init) => {
          if (first && init?.method === "PUT" && /\/doses\/\d{4}-\d{2}\.ttl$/.test(String(input))) {
            first = false;
            document.documentElement.dataset.sendingDose = "yes";
            await new Promise<void>((resolve) =>
              window.addEventListener("sendDose", () => resolve(), { once: true }),
            );
          }
          return send(input, init);
        };
        Object.defineProperty(window, "__suiteDemoPod", { configurable: true, value: pod });
      },
    });
  });
  await ready(page, "/health", "Summary");
  return () => page.evaluate(() => window.dispatchEvent(new Event("sendDose")));
}

test("a dose saved during a change of its amount is not due again and is listed for review", async ({
  page,
  context,
}) => {
  const editor = await context.newPage();
  await editor.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await ready(editor, "/health/medications", "Medicines");
  await editor.getByRole("button", { name: "Vitamin D", exact: true }).click();
  await editor.getByRole("button", { name: "Edit medicine", exact: true }).click();
  const edit = editor.getByRole("dialog", { name: "Edit medicine" });
  await edit.getByLabel("Dose", { exact: true }).fill("2 tablets");

  const release = await holdDosePut(page);
  const taken = page.getByRole("button", { name: "Taken Vitamin D", exact: true });
  try {
    await taken.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-sending-dose", "yes");
    await edit.getByRole("button", { name: "Save record" }).press("Enter");
    await expect(edit).toBeHidden();
    await expect(editor.getByText("Saving to your pod…")).toHaveCount(0);
  } finally {
    await release();
  }
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await ready(page, "/health", "Summary");
  const medicines = page.getByRole("region", { name: "Medicines", exact: true });
  await expect(medicines).toContainText("2 tablets");
  // It used to look due again, which could have somebody take it twice.
  await expect(taken).toHaveCount(0);
  await medicines.getByText(/Review 1 dose under earlier instructions/).press("Enter");
  await expect(medicines.getByText(/Vitamin D · 1 tablet · taken/)).toBeVisible();
  await accessible(page);
});

test("answering last night's Iron still leaves tonight's dose to come", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-11-02T00:10:00Z"));
  await ready(page, "/health", "Summary");
  const evening = "Iron, Yesterday, 19:00";
  await page.getByRole("button", { name: `Taken ${evening}` }).press("Enter");
  const undo = page.getByRole("button", { name: `Undo ${evening}` });
  await expect(undo).toBeFocused();
  await undo.press("Enter");
  await page.getByRole("button", { name: `Skip ${evening}` }).press("Enter");
  await expect(undo).toBeFocused();
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await accessible(page);
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("button", { name: /Iron, Yesterday/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Taken Vitamin D, Yesterday/ })).toBeVisible();
});

test("a Los Angeles morning log leaves yesterday's missed evening dose in the London summary", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2027-01-01T16:00:00Z"));
  await ready(page, "/health/import", "Import");
  const file = serialiseFhirBundle(
    {
      medications: [
        {
          id: "west",
          name: "West Coast",
          start: "2027-01-01",
          dosageText: "One, Daily at 08:00 and 20:00 (America/Los_Angeles)",
        },
      ],
      conditions: [],
      observations: [],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  const card = page.getByRole("region", { name: "Health FHIR file" });
  await card.getByLabel("Choose a Health FHIR file").setInputFiles({
    name: "medicine.json",
    mimeType: "application/json",
    buffer: Buffer.from(file),
  });
  await card
    .getByRole("checkbox", { name: "Include these medicines and dose times" })
    .press("Space");
  await card.getByRole("button", { name: "Import 1 item" }).press("Enter");
  await expect(card).toContainText("Added 1 item.");
  await ready(page, "/health", "Summary");
  await page.getByRole("button", { name: "Taken West Coast", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Undo West Coast", exact: true })).toBeFocused();
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await page.clock.setFixedTime(new Date("2027-01-03T02:00:00Z"));
  await ready(page, "/health", "Summary");
  await expect(
    page.getByRole("button", { name: /Taken West Coast, Yesterday, 0?4:00/ }),
  ).toBeVisible();
});

test("an offline answer for a previous prescription remains available only for review", async ({
  page,
  context,
}) => {
  const taken = page.getByRole("button", { name: "Taken Vitamin D", exact: true });
  await expect(taken).toBeVisible();
  // Keep the real offline device's queue aside while another device edits the demo pod.
  const offlineCopy = async () => {
    await context.setOffline(true);
    try {
      await taken.press("Enter");
      await page.getByRole("button", { name: "Keep on this device" }).press("Enter");
      await expect(page.getByRole("button", { name: "Undo Vitamin D", exact: true })).toBeVisible();
      const entry = await page.evaluate((prefix) => {
        const key = Object.keys(localStorage).find((key) => key.startsWith(prefix));
        if (!key) throw new Error("No offline dose");
        const value = localStorage.getItem(key) as string;
        localStorage.removeItem(key);
        return { key, value };
      }, HEALTH_PENDING_PREFIX);
      await page.goto("about:blank");
      return entry;
    } finally {
      await context.setOffline(false);
    }
  };
  const previous = await offlineCopy();
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "Vitamin D", exact: true }).click();
  await page.getByRole("button", { name: "Edit medicine", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit medicine" });
  await edit.getByLabel("Dose", { exact: true }).fill("10 mg");
  await edit.getByRole("button", { name: "Save record" }).press("Enter");
  await expect(edit).toBeHidden();
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), previous);
  await ready(page, "/health", "Summary");
  const waiting = page.getByRole("region", { name: "Unsent Health entries" });
  await expect(waiting).toContainText("Some entries need attention.");
  await waiting.getByText("Review unsent entries").press("Enter");
  await expect(waiting.getByRole("alert")).toContainText("The medicine changed.");
  await expect(waiting).toContainText("Vitamin D");
  await expect(taken).toBeVisible();
  await expect(page.getByRole("region", { name: "Medicines", exact: true })).toContainText("10 mg");
  await expect(page.getByRole("button", { name: "Undo Vitamin D", exact: true })).toHaveCount(0);
});

test("log a medicine as needed and see the same time on its card", async ({ page }) => {
  const medicines = page.getByRole("region", { name: "Medicines", exact: true });
  const group = medicines.getByRole("list", { name: "As needed" });
  const log = group.getByRole("button", { name: "Log a dose of Loratadine" });
  await expect(log).toBeVisible();
  const heading = medicines.getByRole("heading", { name: "As needed" });
  const gap = await heading.evaluate(
    (element) =>
      element.getBoundingClientRect().top -
      (element.previousElementSibling?.getBoundingClientRect().bottom ?? 0),
  );
  expect(gap).toBeGreaterThanOrEqual(12);
  if ((page.viewportSize()?.width ?? 0) <= 600) {
    for (const button of [
      log,
      medicines.getByRole("button", { name: "Skip Vitamin D", exact: true }),
      medicines.getByRole("button", { name: "Taken Vitamin D", exact: true }),
    ]) {
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  }
  await log.dblclick();
  await expect(group).toContainText("Last taken just now");
  await group.getByRole("button", { name: "Undo last dose of Loratadine" }).press("Enter");
  await expect(log).toBeFocused();
  await expect(group).not.toContainText("just now");
  await log.press("Enter");
  await expect(group).toContainText("Today, 12:00");
  await accessible(page);
  await page.clock.setFixedTime(new Date("2026-11-01T14:00:00Z"));
  await ready(page, "/health/medications", "Medicines");
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Loratadine" }) });
  await expect(card).toContainText("Last taken 2 h ago");
  await expect(card).toContainText("Today, 12:00");
  await page.getByRole("button", { name: "Add medicine", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add medicine" });
  await expect(form).toContainText("Health doesn't send notifications");
  await expect(form.getByLabel("Dose time", { exact: true })).toBeVisible();
  await accessible(page);
});

test("Undo in the second tab reaches a dose being sent in the first tab", async ({
  page,
  context,
}) => {
  const release = await holdDosePut(page);
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  const unsent = other.getByRole("region", { name: "Unsent Health entries" });
  try {
    const taken = page.getByRole("button", { name: "Taken Vitamin D", exact: true });
    await expect(taken).toBeVisible();
    await context.setOffline(true);
    await taken.press("Enter");
    await page.getByRole("button", { name: "Keep on this device" }).press("Enter");
    await expect(page.getByRole("button", { name: "Undo Vitamin D", exact: true })).toBeVisible();
    await context.setOffline(false);
    await expect(page.locator("html")).toHaveAttribute("data-sending-dose", "yes");
    await ready(other, "/health", "Summary");
    await expect(unsent).toContainText("Sending to your pod");
    await other.getByRole("button", { name: "Undo Vitamin D", exact: true }).press("Enter");
    await expect(other.getByRole("button", { name: "Taken Vitamin D", exact: true })).toBeVisible();
  } finally {
    await release();
    await context.setOffline(false);
  }
  await expect(unsent).toBeHidden();
  await expect(other.getByText("Saving to your pod…")).toHaveCount(0);
  await ready(other, "/health", "Summary");
  await expect(other.getByRole("button", { name: "Taken Vitamin D", exact: true })).toBeVisible();
  await expect(unsent).toBeHidden();
});

test("two tabs reconnect with one dose, then Undo stays undone after reload", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await ready(other, "/health", "Summary");
  const unsent = (tab: typeof page) => tab.getByRole("region", { name: "Unsent Health entries" });
  const recent = (tab: typeof page) => tab.getByRole("list", { name: "As needed" });
  for (const tab of [page, other])
    await expect(
      recent(tab).getByRole("button", { name: "Log a dose of Loratadine" }),
    ).toBeVisible();
  try {
    await context.setOffline(true);
    await recent(page).getByRole("button", { name: "Log a dose of Loratadine" }).press("Enter");
    await page.getByRole("button", { name: "Keep on this device" }).press("Enter");
    for (const tab of [page, other])
      await expect(unsent(tab)).toContainText("1 entry on this device");
    // Keep the lock until BOTH tabs have requested it, making the race deterministic.
    await page.evaluate((name) => {
      return new Promise<void>((ready) => {
        void navigator.locks.request(
          name,
          () =>
            new Promise<void>((release) => {
              window.addEventListener("releaseDose", () => release(), { once: true });
              ready();
            }),
        );
      });
    }, HEALTH_QUEUE_LOCK);
    await context.setOffline(false);
    await expect
      .poll(() =>
        page.evaluate(
          async (key) =>
            (await navigator.locks.query()).pending?.filter((item) => item.name === key).length,
          HEALTH_QUEUE_LOCK,
        ),
      )
      .toBe(2);
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("releaseDose")));
    await context.setOffline(false);
  }
  for (const tab of [page, other]) {
    await expect(unsent(tab)).toBeHidden();
    await expect(recent(tab)).toContainText("Last taken just now");
  }
  await recent(page).getByRole("button", { name: "Undo last dose of Loratadine" }).press("Enter");
  await expect(recent(other)).not.toContainText("just now");
  await ready(other, "/health", "Summary");
  await expect(recent(other)).toBeVisible();
  await expect(recent(other)).not.toContainText("just now");
  await expect(unsent(other)).toBeHidden();
});
