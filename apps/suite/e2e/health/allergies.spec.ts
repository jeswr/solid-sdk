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
