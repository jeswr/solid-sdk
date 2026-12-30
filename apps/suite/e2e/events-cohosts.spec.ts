// AUTHORED-BY GPT-6.3 Astra
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { entities, type HostingActionData } from "@jeswr/solid-events";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.use({ locale: "en-GB", timezoneId: "Europe/London", actionTimeout: 20000 });
test.setTimeout(180000);
const button = (where: Page | Locator, name: string) =>
  where.getByRole("button", { name, exact: true });
const guest = "https://carol.demo.pod/profile/card#me",
  helper = "https://bob.demo.pod/profile/card#me";
const title = "Supper in the orchard";
async function screen(page: Page, name: string) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState !== "running" ||
          a.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width as number,
  );
  if (process.env.EVENTS_SHOTS) {
    const out = process.env.EVENTS_SHOTS;
    await mkdir(out, { recursive: true });
    await page.screenshot({
      path: `${out}/${test.info().project.name}-${name}.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}
async function start(page: Page) {
  await page.goto("/events");
  await expect(page.getByRole("article", { name: "Board games night" })).toBeVisible({
    timeout: 60000,
  });
  await button(page, "Host together").focus();
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog", { name: "Host together" });
  await form.getByLabel("Name", { exact: true }).fill(title);
  await form.getByLabel("Place", { exact: true }).fill("North orchard");
  await form.getByLabel(/^Description/).fill("Meet by the apple trees before sunset.");
  await expect(form.getByText("Anyone with the link")).toHaveCount(0);
  await screen(page, "draft-form");
  await button(form, "Save draft").click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await screen(page, "private");
  await page.getByLabel("Guest WebID", { exact: true }).fill(guest);
  await button(page, "Add guest").click();
  await button(page, "Publish").click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(guest);
  await screen(page, "publish");
  await button(ask, "Publish").click();
  await expect(button(page, "Add co-host")).toBeVisible();
  await screen(page, "published");
}
async function invite(page: Page) {
  await button(page, "Add co-host").click();
  await page.getByLabel("Co-host WebID", { exact: true }).fill(helper);
  await expect(page.getByLabel("Edit details", { exact: true })).toBeChecked();
  for (const name of ["Suggest guests", "Write notices", "Skip a date", "Cancel the event"]) {
    const choice = page.getByLabel(name, { exact: true });
    await expect(choice).not.toBeChecked();
    await choice.check();
  }
  await screen(page, "invite");
  await button(page, "Invite co-host").click();
  await expect(button(page, "Copy private link")).toBeVisible();
  await screen(page, "offered");
}
async function request(page: Page, proposal: HostingActionData) {
  const offer = await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    const row = pod?.snapshot().resources.find(([url]) => url.endsWith("/brief.ttl"));
    if (!row || !pod) throw Error("Missing briefing");
    const request = new URL("request.ttl", row[0]).href;
    const tag = pod.snapshot().resources.find(([url]) => url === request)?.[1].etag;
    if (!tag) throw Error("Missing version");
    return { brief: row[0], body: new TextDecoder().decode(row[1].body), request, tag };
  });
  const head = await entities.HostingAction.parseDocument(offer.brief, offer.body, "text/turtle");
  if (
    !head?.event ||
    !head.actor ||
    !head.recipient ||
    !head.requestId ||
    !head.assignmentId ||
    !head.baseVersion
  )
    throw Error("No open turn");
  const body = await entities.HostingAction.serialize(offer.request, {
    event: head.event,
    actor: head.recipient,
    recipient: head.actor,
    requestId: head.requestId,
    assignmentId: head.assignmentId,
    baseVersion: head.baseVersion,
    ...proposal,
  });
  const status = await page.evaluate(
    async ({ url, body, tag }) =>
      (
        await window.__suiteDemoPod?.fetch(url, {
          method: "PUT",
          body,
          headers: { "if-match": tag, "content-type": "text/turtle" },
        })
      )?.ok,
    { url: offer.request, tag: offer.tag, body },
  );
  expect(status).toBe(true);
  await button(page, "Check requests").click();
}
test.beforeEach(({ page }) => seedDemoSession(page));
test("a named invitation, host approval, exact edits, history, removal, withdrawal and deletion", async ({
  page,
}) => {
  await start(page);
  await invite(page);
  await request(page, { operation: "accept" });
  await screen(page, "review-accept");
  await button(page, "Confirm co-host").click();
  await expect(button(page, "Copy private link")).toHaveCount(0);
  await screen(page, "active");
  await request(page, { operation: "edit", detailField: "location", actionText: "Glasshouse" });
  const review = page.getByRole("region", { name: "Review request" });
  await expect(review).toContainText("North orchard");
  await expect(review).toContainText("Glasshouse");
  await screen(page, "review-edit");
  await button(review, "Apply edit").click();
  await expect(review).toHaveCount(0);
  await expect(page.getByText("Glasshouse", { exact: true }).first()).toBeVisible();
  await button(page, "History").click();
  await expect(page.getByRole("dialog")).toContainText("North orchard");
  await screen(page, "history");
  await page.keyboard.press("Escape");
  await button(page, "Remove co-host").click();
  await button(page.getByRole("alertdialog"), "Remove co-host").click();
  await expect(button(page, "Remove co-host")).toHaveCount(0);
  await button(page, "Stop sharing").click();
  await button(page.getByRole("alertdialog"), "Stop sharing").click();
  await button(page, "Delete event").click();
  await screen(page, "deleting");
  await button(page.getByRole("alertdialog"), "Delete event").click();
  await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
  await expect(page.getByRole("article", { name: title })).toHaveCount(0);
});
test("copying a live event leaves the original open and copies no access or online link", async ({
  page,
}) => {
  await page.goto("/events");
  await page
    .getByRole("article", { name: "Board games night" })
    .getByRole("link")
    .click({ timeout: 60000 });
  await button(page, "More actions").click();
  await page.getByRole("menuitem", { name: "Copy details to host together" }).click();
  const form = page.getByRole("dialog", { name: "Host together" });
  await expect(form).toContainText("original");
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Board games night");
  await form.getByLabel("Name", { exact: true }).fill("After work games");
  await page.reload();
  await button(page, "Host together").click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("After work games");
  await button(form, "Save draft").click();
  await expect(page.getByRole("heading", { name: "After work games" })).toBeVisible();
  await expect(page.getByText("No guests yet", { exact: true })).toBeVisible();
});
