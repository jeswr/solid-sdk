// AUTHORED-BY GPT-6.3 Astra
// Use real sign-in, private pod reads and independent browser contexts throughout.
// Each page signs in to its own account.
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { type Locator, type Page, test } from "@playwright/test";
import {
  expect,
  onWrite,
  pageErrors,
  type SignedIn,
  setConnected,
  settled,
  signedIn,
} from "./people";

const button = (where: Page | Locator, name: string) =>
  where.getByRole("button", { name, exact: true });
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const field = (page: Page | Locator, name: string) => page.getByLabel(name, { exact: true });
const confirm = (page: Page, name: string) => button(page.getByRole("alertdialog"), name).click();
const changed = { timeout: 120_000 };
const title = "Orchard supper";
const label = process.env.SUITE_CSS_ACCESS ?? "wac";
const SUPPER_DATE = "2032-04-15";
const weekAfter = "2032-04-22";
async function screen(page: Page, name: string) {
  const width = page.viewportSize()?.width;
  const out = process.env.EVENTS_SHOTS;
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
    width as number,
  );
  if (out) {
    await mkdir(out, { recursive: true });
    const initial = await page.evaluate(() =>
      matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    );
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({
        path: `${out}/${label}-${width}-${colorScheme}-${name}.png`,
        fullPage: true,
        animations: "disabled",
      });
    }
    await page.emulateMedia({ colorScheme: initial });
  }
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map((n) => [n.target, n.failureSummary]),
    })),
  ).toEqual([]);
}
async function copy(page: Page, name: string) {
  await button(page, name).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).origin).toBe(new URL(page.url()).origin);
  return link;
}
async function draft(page: Page) {
  await page.goto("/events");
  await button(page, "Host together").first().click();
  const form = page.getByRole("dialog", { name: "Host together", exact: true });
  await field(form, "Name").fill(title);
  await field(form, "Place").fill("Orchard gate");
  await form.getByLabel(/^Description/).fill("Chairs under the trees.");
  await field(form, "Start date").fill(SUPPER_DATE);
  await field(form, "Start time").fill("18:30");
  await field(form, "Repeats").selectOption("week");
  await form.getByLabel("Ends repeating").selectOption("count");
  await form.getByLabel(/^Number of dates/).fill("4");
  await button(form, "Save draft").click();
  return form;
}
async function offer(host: Page, helper: Page, webId: string) {
  await button(host, "Add co-host").click();
  await field(host, "Co-host WebID").fill(webId);
  for (const name of ["Suggest guests", "Write notices", "Skip a date", "Cancel the event"])
    await field(host, name).check();
  await button(host, "Invite co-host").click();
  await expect(button(host, "Copy private link")).toBeEnabled(changed);
  const link = await copy(host, "Copy private link");
  const brief = new URL(link).searchParams.get("cohost") as string;
  expect(brief).toMatch(/\/brief\.ttl$/);
  const protectedReads: string[] = [];
  const record = (req: import("@playwright/test").Request) => {
    if (req.url().startsWith(new URL(".", brief).href)) protectedReads.push(req.url());
  };
  helper.on("request", record);
  await helper.goto(link);
  await expect(button(helper, "Check invitation")).toBeEnabled();
  await screen(helper, "claim");
  await button(helper, "Check invitation").click();
  const permission = region(helper, "Open with your account");
  await expect(permission).toContainText("brief.ttl");
  await expect(permission).toContainText("request.ttl");
  await screen(helper, "permission");
  helper.off("request", record);
  expect(protectedReads).toEqual([]);
  await button(permission, "Open with your account").click();
  await expect(button(helper, "Accept")).toBeVisible();
  await expect(helper.getByText("Chairs under the trees.")).toHaveCount(0);
  await screen(helper, "offer");
  return link;
}
async function check(host: Page) {
  await button(host, "Check requests").click();
  const review = region(host, "Review request");
  await expect(review).toBeVisible(changed);
  return review;
}
async function apply(host: Page, review: Locator, action: string, confirmation = false) {
  await button(review, action).click();
  if (confirmation) await confirm(host, action);
  await expect(review).toBeHidden(changed);
  await expect(host.getByRole("alert")).toHaveCount(0);
}
async function send(page: Page, confirmation = false) {
  await button(region(page, "Propose a change"), "Send to host").click();
  if (confirmation) await confirm(page, "Send to host");
  await expect(page.getByRole("heading", { name: "Waiting for host" })).toBeVisible(changed);
}
async function reloadBrief(page: Page) {
  await button(page, "Check again").click();
  await expect(button(page, "Check again")).toBeEnabled(changed);
  await expect(region(page, "Propose a change")).toBeVisible(changed);
}
async function readGuest(guest: Page, link: string) {
  await guest.goto(link);
  await button(guest, "Open with your account").click();
  await expect(guest.getByRole("heading", { name: title, exact: true })).toBeVisible(changed);
}
async function answer(host: Page, helper: Page, guest: Page, guestLink: string) {
  await readGuest(guest, guestLink);
  const consent = guest.getByRole("checkbox", { name: /Share this answer and date with/ });
  await expect(consent).not.toBeChecked();
  await field(guest, "Note for the host (optional)").fill("Private note for one person");
  await consent.check();
  await field(guest, "Name for co-hosts (optional)").fill("Ari");
  await screen(guest, "guest-consent");
  await button(guest, "Send reply").click();
  await expect(guest.getByText("Your reply has been sent")).toBeVisible(changed);
  await settled(guest);
  await button(host, "Refresh replies").click();
  await expect(host.getByText("Shared answers updated", { exact: true })).toBeVisible(changed);
  await expect(region(host, "Replies")).toContainText("Private note for one person");
  await reloadBrief(helper);
  const answers = region(helper, "Guests who shared with you");
  await expect(answers).toContainText("Ari");
  await expect(helper.locator("body")).not.toContainText("Private note for one person");
  await screen(helper, "shared-answer");
  await button(guest, "Can't go").click();
  await expect(consent).not.toBeChecked();
  await button(guest, "Update reply").click();
  await expect(guest.getByRole("heading", { name: "You replied: Can't go" })).toBeVisible(changed);
  await settled(guest);
  await button(host, "Refresh replies").click();
  await expect(button(host, "Refresh replies")).toBeEnabled(changed);
  await reloadBrief(helper);
  await expect(answers).toContainText("No shared answers yet");
}
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));
if (label === "acp-open") {
  test("an open ACP root blocks a private co-hosted draft and keeps the form", async ({
    browser,
  }) => {
    const who = await signedIn(browser, "Opal");
    try {
      const page = await who.context.newPage();
      const form = await draft(page);
      await expect(form.getByRole("alert")).toBeVisible(changed);
      await expect(field(form, "Name")).toHaveValue(title);
      await expect(button(page, "Add co-host")).toHaveCount(0);
    } finally {
      await who.close();
    }
  });
} else {
  for (const width of [1280, 375]) {
    test(`co-hosts on ${label} at ${width}px · decide, share one answer, leave, revoke and delete`, async ({
      browser,
    }) => {
      test.setTimeout(1_500_000);
      const people: SignedIn[] = [];
      async function account(name: string) {
        const who = await signedIn(browser, name);
        people.push(who);
        const page = await who.context.newPage();
        await page.setViewportSize({ width, height: width === 375 ? 844 : 900 });
        await page.emulateMedia({ colorScheme: width === 375 ? "dark" : "light" });
        page.setDefaultTimeout(120_000);
        return { page, webId: who.person.webId };
      }
      try {
        const { page: host } = await account("Addie");
        const form = await draft(host);
        await expect(form).toBeHidden(changed);
        await expect(host.getByRole("heading", { name: title })).toBeVisible();
        const { page: guest, webId: guestId } = await account("Cora");
        const { page: helper, webId: helperId } = await account("Bo");
        await field(host, "Guest WebID").fill(guestId);
        await button(host, "Add guest").click();
        await expect(button(host, "Publish")).toBeEnabled(changed);
        await button(host, "Publish").click();
        await confirm(host, "Publish");
        await expect(button(host, "Copy guest link")).toBeEnabled(changed);
        const guestLink = await copy(host, "Copy guest link");
        const declined = await offer(host, helper, helperId);
        await button(helper, "Decline").click();
        await expect(
          helper.getByRole("heading", { name: "Waiting for host to remove access" }),
        ).toBeVisible(changed);
        await screen(helper, "declined");
        await apply(host, await check(host), "Close invitation");
        const fresh = await offer(host, helper, helperId);
        expect(fresh).not.toEqual(declined);
        await button(helper, "Accept").focus();
        await helper.keyboard.press("Enter");
        await expect(helper.getByRole("heading", { name: "Waiting for host" })).toBeVisible(
          changed,
        );
        await expect(button(helper, "Check again")).toBeEnabled(changed);
        await expect(button(helper, "Save link again")).toHaveCount(0);
        await screen(helper, "accept-waiting");
        await apply(host, await check(host), "Confirm co-host");
        await reloadBrief(helper);
        await expect(helper.getByText("Chairs under the trees.", { exact: true })).toBeVisible();
        await screen(helper, "active");
        await answer(host, helper, guest, guestLink);
        await button(helper, "Edit details").click();
        await field(helper, "What to change").selectOption("location");
        await field(helper, "Place").fill("The little greenhouse");
        await screen(helper, "propose-edit");
        await setConnected(helper, false);
        await expect(button(helper, "Check invitation")).toBeDisabled();
        await expect(helper.getByText("Chairs under the trees.")).toHaveCount(0);
        await expect(region(helper, "Unsent writing")).toContainText("The little greenhouse");
        await screen(helper, "offline-draft");
        await setConnected(helper, true);
        await button(helper, "Check invitation").click();
        await button(helper, "Open with your account").click();
        await expect(field(helper, "Place")).toHaveValue("The little greenhouse");
        await expect(helper.getByRole("heading", { name: "Waiting for host" })).toHaveCount(0);
        await send(helper);
        await screen(helper, "edit-waiting");
        const details = region(host, "Change the event");
        await button(details, "Edit details").click();
        await field(details, "What to change").selectOption("address");
        await field(details, "Address").fill("6 Garden Lane");
        await button(details, "Apply edit").click();
        await expect(host.getByText("Details updated", { exact: true })).toBeVisible(changed);
        await reloadBrief(helper);
        const old = region(helper, "Last request");
        await expect(old).toContainText("Orchard gate");
        await expect(old).toContainText("The little greenhouse");
        await expect(helper.getByText("6 Garden Lane", { exact: true })).toBeVisible();
        await screen(helper, "stale-edit");
        await button(old, "Send again").click();
        await expect(old.getByRole("heading", { name: "Waiting for host" })).toBeVisible(changed);
        const edit = await check(host);
        await expect(edit).toContainText("Orchard gate");
        await expect(edit).toContainText("The little greenhouse");
        await apply(host, edit, "Apply edit");
        await expect(host.getByText("6 Garden Lane", { exact: true })).toBeVisible();
        await reloadBrief(helper);
        await expect(helper.getByText("Edit · Applied")).toBeVisible();
        await button(helper, "Skip a date").click();
        await field(helper, "Date to skip").selectOption(weekAfter);
        await screen(helper, "skip");
        await send(helper);
        const date = await check(host);
        await expect(date).toContainText(weekAfter);
        await screen(host, "review-skip");
        await apply(host, date, "Skip this date");
        await reloadBrief(helper);
        await button(helper, "Suggest a guest").click();
        const suggested = guestId.replace("#me", "#guest");
        await field(helper, "Suggested guest WebID").fill(suggested);
        await screen(helper, "guest");
        await send(helper);
        const suggestion = await check(host);
        const add = button(suggestion, "Add guest");
        await expect(add).toBeDisabled();
        await field(suggestion, "Confirm guest WebID").fill(guestId);
        await expect(add).toBeDisabled();
        await field(suggestion, "Confirm guest WebID").fill(suggested);
        await screen(host, "review-guest");
        await apply(host, suggestion, "Add guest", true);
        await reloadBrief(helper);
        await expect(helper.getByText("Guest suggestion · Reviewed")).toBeVisible();
        await button(helper, "Write a notice").click();
        await field(helper, "Notice for guests").fill("Enter by the side gate");
        await screen(helper, "notice");
        await send(helper);
        const notice = await check(host);
        await screen(host, "review-notice");
        await apply(host, notice, "Post notice", true);
        await readGuest(guest, guestLink);
        await expect(region(guest, "Notice from the host")).toContainText("Enter by the side gate");
        await screen(guest, "approved-notice");
        await reloadBrief(helper);
        await button(helper, "Step down").click();
        await screen(helper, "leave");
        await confirm(helper, "Step down");
        await expect(
          helper.getByRole("heading", { name: "Waiting for host to remove access" }),
        ).toBeVisible(changed);
        await apply(host, await check(host), "Remove co-host");
        await readGuest(guest, guestLink);
        await expect(region(guest, "Notice from the host")).toContainText("former co-host");
        await helper.goto(fresh);
        await button(helper, "Check invitation").click();
        await button(helper, "Open with your account").click();
        await expect(helper.getByText(/Can’t check access/)).toBeVisible(changed);
        await expect(helper.getByRole("heading", { name: title })).toHaveCount(0);
        await screen(helper, "revoked");
        const latest = await offer(host, helper, helperId);
        expect(latest).not.toEqual(fresh);
        await button(helper, "Accept").click();
        await expect(button(helper, "Check again")).toBeEnabled(changed);
        await apply(host, await check(host), "Confirm co-host");
        await reloadBrief(helper);
        await button(helper, "Ask to cancel").click();
        await screen(helper, "cancel");
        await send(helper, true);
        const cancellation = await check(host);
        await screen(host, "review-cancel");
        await apply(host, cancellation, "Cancel event", true);
        await expect(host.getByText("Cancelled · Replies closed")).toBeVisible(changed);
        await button(helper, "Check again").click();
        await expect(helper.getByText(/Can’t check access/)).toBeVisible(changed);
        await button(host, "History").click();
        const history = host.getByRole("dialog", { name: "History" });
        await expect(history).toContainText("The little greenhouse");
        await expect(history).toContainText("Orchard gate");
        await screen(host, "history");
        await host.keyboard.press("Escape");
        await button(host, "Stop sharing").click();
        await confirm(host, "Stop sharing");
        await expect(button(host, "Delete event")).toBeEnabled(changed);
        let interrupted = false;
        if (width === 375)
          await onWrite(host, ({ method, url }) => {
            if (!interrupted && method === "DELETE" && url.endsWith("/hosting/owner.ttl")) {
              interrupted = true;
              return "refuse";
            }
            return "send";
          });
        await button(host, "Delete event").click();
        await confirm(host, "Delete event");
        if (width === 375) {
          const finish = button(host, "Finish deletion");
          await expect(finish).toBeEnabled(changed);
          expect(interrupted).toBe(true);
          await screen(host, "deletion-paused");
          await host.reload();
          await expect(finish).toBeEnabled(changed);
          await finish.click();
        }
        await expect(host.getByRole("heading", { name: title })).toHaveCount(0, changed);
        await settled(host);
        await host.reload();
        await expect(button(host, "Host together").first()).toBeVisible();
        await expect(host.getByRole("article", { name: title })).toHaveCount(0);
      } finally {
        for (const who of people) await who.close();
      }
    });
  }
}
