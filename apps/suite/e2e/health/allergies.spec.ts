// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await ready(page, "/health/medications", "Medicines");
});
test("a dated statement is explicit and can be undone after deletion", async ({ page }) => {
  const list = page.getByRole("region", { name: "Allergies and intolerances" });
  await expect(list).toContainText("No allergy information recorded");
  await list.getByRole("button", { name: "Record no known allergies" }).press("Enter");
  await page.getByLabel("Statement date").fill("2026-10-12");
  await page.getByRole("button", { name: "Save statement" }).press("Enter");
  const statement = list.getByRole("button", { name: /No known allergies · stated 2026-10-12/ });
  await statement.press("Enter");
  await page.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Yes, delete" }).press("Enter");
  await expect(statement).toBeHidden();
  await list.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(statement).toBeVisible();
  await accessible(page);
});
test("an active allergy appears on Medicines and the appointment sheet with a separate sharing choice", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add allergy" }).press("Enter");
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Allergy or intolerance to").fill("Example");
  await sheet.getByLabel("Kind").selectOption("allergy");
  await sheet.getByLabel("Reaction").fill("Rash");
  await sheet.getByLabel("How serious").selectOption("moderate");
  await sheet.getByLabel("First noticed").fill("2024-02-29");
  await sheet.getByLabel("Who confirmed").fill("Clinic");
  await sheet.getByLabel("Verification").selectOption("confirmed");
  await sheet.getByLabel("Notes").fill("Private note");
  await accessible(page);
  await sheet.getByRole("button", { name: "Save allergy" }).click();
  await page.getByRole("button", { name: /Example · allergy/ }).click();
  await sheet.getByLabel("Reaction").fill("Itchy rash");
  await sheet.getByRole("button", { name: "Save allergy" }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("button", { name: "Add medicine", exact: true }).click();
  await sheet.getByLabel("Name", { exact: true }).fill("example");
  await expect(sheet).toContainText("matches your active allergy");
  await sheet.getByRole("button", { name: "Save record" }).press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
  await ready(page, "/health/export", "Export");
  const visit = page.getByRole("region", { name: /^Health summary/ });
  await expect(visit.getByRole("heading", { level: 3 }).first()).toHaveText(
    "Allergies and intolerances",
  );
  await expect(visit).toContainText("Itchy rash");
  await expect(visit).not.toContainText("Private note");
  const notes = page.getByRole("checkbox", { name: "My allergy notes" });
  await notes.check();
  await expect(visit).toContainText("Private note");
  await page.getByRole("checkbox", { name: "Allergies and intolerances" }).uncheck();
  await expect(notes).not.toBeChecked();
  await expect(visit).not.toContainText("Private note");
  await expect(visit).not.toContainText("Itchy rash");
});

test("a refused allergy save keeps every field and lets the person retry", async ({ page }) => {
  await page.evaluate(() => {
    const pod = Reflect.get(window, "__suiteDemoPod") as { fetch: typeof fetch } | undefined;
    if (!pod) throw new Error("Demo not ready");
    const send = pod.fetch;
    let refuse = true;
    pod.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (refuse && url.includes("/health/records/allergy-") && init?.method === "PUT") {
        refuse = false;
        return new Response(null, { status: 403 });
      }
      return send(input, init);
    };
  });
  await page.getByRole("button", { name: "Add allergy" }).press("Enter");
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Allergy or intolerance to").fill("Sample");
  await sheet.getByLabel("Notes").fill("My own words");
  const save = sheet.getByRole("button", { name: "Save allergy" });
  await save.press("Enter");
  await expect(sheet.getByRole("alert")).toContainText("Your entries are still here");
  await expect(sheet.getByLabel("Notes")).toHaveValue("My own words");
  await expect(sheet.getByLabel("Allergy or intolerance to")).toHaveValue("Sample");
  await save.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: /Sample · kind not sure/ })).toContainText(
    "My own words",
  );
});

test("Download your data includes the private allergy document", async ({ page }) => {
  await page.getByRole("button", { name: "Add allergy" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Allergy or intolerance to").fill("Sample ingredient");
  await sheet.getByLabel("Reaction").fill("Example reaction");
  await sheet.getByRole("button", { name: "Save allergy" }).click();
  await expect(sheet).toBeHidden();
  await historySettled(page);
  await page.addInitScript(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  await page.goto("/settings/export");
  await page.getByRole("button", { name: "Start export", exact: true }).click();
  const link = page.getByRole("link", { name: "Download ZIP" });
  await expect(link).toBeVisible({ timeout: 45000 });
  const downloaded = page.waitForEvent("download");
  await link.click();
  const files = unzipSync(new Uint8Array(await readFile(await (await downloaded).path())));
  const entries = Object.entries(files).filter(([path]) =>
    /^pod\/health\/records\/allergy-[\w-]+\.ttl$/.test(path),
  );
  expect(entries).toHaveLength(1);
  const body = strFromU8(entries[0]?.[1] as Uint8Array);
  expect(body).toContain("Sample ingredient");
  expect(body).toContain("Example reaction");
});

test("an allergy edited in two tabs keeps both drafts for review", async ({ page, context }) => {
  const sheet = page.getByRole("dialog");
  const list = page.getByRole("region", { name: "Allergies and intolerances" });
  await list.getByRole("button", { name: "Add allergy" }).press("Enter");
  await sheet.getByLabel("Allergy or intolerance to").fill("Penicillin");
  await sheet.getByLabel("Reaction").fill("Rash");
  await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
  const pill = list.getByRole("button", { name: /Penicillin ·/ });
  await pill.press("Enter");
  await sheet.getByLabel("Notes").fill("My own draft");
  const second = await context.newPage();
  await second.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await ready(second, "/health/medications", "Medicines");
  await second.getByRole("button", { name: /Penicillin ·/ }).press("Enter");
  const other = second.getByRole("dialog");
  await other.getByLabel("Reaction").fill("Hives");
  await other.getByRole("button", { name: "Save allergy" }).press("Enter");
  await expect(other).toBeHidden();
  await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
  await expect(sheet.getByRole("alert")).toContainText("changed elsewhere");
  await expect(sheet.getByLabel("Notes")).toHaveValue("My own draft");
  await expect(sheet).toContainText("Hives");
  await sheet.getByRole("button", { name: "Review my changes" }).press("Enter");
  await expect(sheet.getByLabel("Reaction")).toHaveValue("Hives");
  await expect(sheet.getByLabel("Notes")).toHaveValue("My own draft");
  await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
  await expect(sheet).toBeHidden();
  await ready(second, "/health/medications", "Medicines");
  await expect(second.getByRole("button", { name: /Penicillin ·/ })).toContainText("My own draft");
  await expect(pill).toContainText("Hives");
  await second.close();
  await accessible(page);
});

test("two deletions have separate Undo buttons and the question mentions unsaved changes", async ({
  page,
}) => {
  const list = page.getByRole("region", { name: "Allergies and intolerances" });
  const sheet = page.getByRole("dialog");
  for (const name of ["Milk", "Penicillin"]) {
    await list.getByRole("button", { name: "Add allergy" }).press("Enter");
    await sheet.getByLabel("Allergy or intolerance to").fill(name);
    await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
    await list.getByRole("button", { name: new RegExp(`${name} ·`) }).press("Enter");
    await sheet.getByLabel("Reaction").fill("Pending change");
    await sheet.getByRole("button", { name: "Delete", exact: true }).press("Enter");
    await expect.soft(sheet.getByRole("alert")).toContainText("unsaved");
    await sheet.getByRole("button", { name: "Yes, delete" }).press("Enter");
    await expect(sheet).toBeHidden();
  }
  const undo = list.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toHaveCount(2);
  for (const name of ["Milk", "Penicillin"]) {
    await list
      .getByRole("status")
      .filter({ hasText: name })
      .getByRole("button", { name: "Undo" })
      .press("Enter");
    await expect(list.getByRole("button", { name: new RegExp(`${name} ·`) })).toBeVisible();
  }
  await expect(undo).toHaveCount(0);
  await accessible(page);
});

test("a refused allergy check requires a decision and preserves a known warning", async ({
  page,
}) => {
  const sheet = page.getByRole("dialog");
  await page.getByRole("button", { name: "Add allergy", exact: true }).press("Enter");
  await sheet.getByLabel("Allergy or intolerance to").fill("Penicillin");
  await sheet.getByLabel("Reaction").fill("Hives");
  await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
  await expect(sheet).toBeHidden();
  await page.getByRole("button", { name: "Add medicine", exact: true }).press("Enter");
  await sheet.getByLabel("Name", { exact: true }).fill("penicillin");
  await expect(sheet).toContainText("Hives");
  await page.evaluate(() => {
    const pod = Reflect.get(window, "__suiteDemoPod") as { fetch: typeof fetch };
    const original = pod.fetch;
    pod.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.includes("/health/records/allergy-") && (init?.method ?? "GET") === "GET"
        ? Promise.resolve(new Response(null, { status: 403 }))
        : original(input, init);
    };
  });
  await sheet.getByRole("button", { name: "Save record" }).press("Enter");
  const warning = sheet.getByRole("alert").filter({ hasText: "incomplete" });
  await expect(warning).toContainText("Hives");
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue("penicillin");
  await sheet.getByRole("button", { name: "Save without check" }).press("Enter");
  await expect(sheet).toBeHidden();
  await ready(page, "/health", "Summary");
  const summary = page.getByRole("region", { name: "Medicines", exact: true });
  await expect(summary).toContainText("Hives");
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "penicillin", exact: true }).press("Enter");
  await expect(sheet).toContainText("Hives");
  await accessible(page);
});

test("a lost reply to an edit or deletion is checked against the pod and Undo is offered", async ({
  page,
}) => {
  const sheet = page.getByRole("dialog");
  const list = page.getByRole("region", { name: "Allergies and intolerances" });
  await list.getByRole("button", { name: "Add allergy" }).press("Enter");
  await sheet.getByLabel("Allergy or intolerance to").fill("Milk");
  await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
  const saved = list.getByRole("button", { name: /Milk ·/ });
  await saved.press("Enter");
  await page.evaluate(() => {
    const pod = Reflect.get(window, "__suiteDemoPod") as { fetch: typeof fetch };
    const send = pod.fetch;
    const lose = new Set(["PUT", "DELETE"]);
    pod.fetch = async (input, init) => {
      const response = await send(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (
        response.ok &&
        url.includes("/health/records/allergy-") &&
        lose.delete(init?.method ?? "GET")
      )
        throw new TypeError("Reply lost");
      return response;
    };
  });
  await sheet.getByLabel("Reaction").fill("Itching");
  await sheet.getByRole("button", { name: "Save allergy" }).press("Enter");
  await expect(sheet).toBeHidden();
  await expect(saved).toContainText("Itching");
  await saved.press("Enter");
  await sheet.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await sheet.getByRole("button", { name: "Yes, delete" }).press("Enter");
  await expect(sheet).toBeHidden();
  await list.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(saved).toContainText("Itching");
});
