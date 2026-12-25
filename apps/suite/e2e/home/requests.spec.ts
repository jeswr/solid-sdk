// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// 03-home-permissions §9 scenarios 9 and 10. The build and this runner share SUITE_TEST_CAPS
// (with SUITE_E2E=1, without which it is ignored). The pages are statically exportable for the
// native build, so the capabilities are read when the suite is built, not per request:
//   SUITE_TEST_CAPS='{"accessRequests":true,"grantExpiry":true}'  scenario 9 (expiring access)
//   SUITE_TEST_CAPS unset                                         scenario 9 (WAC: no expiry)
//   SUITE_TEST_CAPS='{"accessRequests":false}'                    scenario 10

import AxeBuilder from "@axe-core/playwright";
import { request, requestTurtle } from "@jeswr/pod-access/requests-solid";
import { serialize } from "@jeswr/rdf-serialize";
import { buildDocument } from "@jeswr/solid-docs/document";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { Parser } from "n3";
import { seedDemoSession } from "../demo-session";
import { editSavedPod, savedPod, savedSnapshot } from "../demo-storage";

test.beforeEach(({ page }) => seedDemoSession(page));

const ROOT = "https://alice.demo.pod/";
const REQUEST = `${ROOT}inbox/maracoach-activity.ttl`;
const REQUESTER = "https://maracoach.example/profile/card#me";
const BOB = "https://bob.demo.pod/profile/card#me";
const ACCM = "https://jeswr.org/ns/accm#";
const DPV = "https://w3id.org/dpv#";
const ACL = "http://www.w3.org/ns/auth/acl#";
const caps = JSON.parse(process.env.SUITE_TEST_CAPS || "{}") as {
  accessRequests?: boolean;
  grantExpiry?: boolean;
};

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await page.route("**/__requests-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset</title>" }),
  );
  await page.goto("/__requests-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo storage still open"));
    });
  });
  await page.unroute("**/__requests-reset");
  // The requester is never contacted from the browser demo; no foreign network is needed.
  await page.route("https://maracoach.example/**", (route) => route.abort());
  await page.route("https://bob.demo.pod/**", (route) => route.abort());
});

async function accessible(page: Page) {
  const report = await new AxeBuilder({ page }).analyze();
  expect(
    report.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
}

/** Every stored document under `prefix` in the durable demo pod the page uses. */
async function podDocuments(page: Page, prefix: string): Promise<[string, string][]> {
  const { resources } = await savedSnapshot(page);
  return resources
    .filter(([id]) => id.startsWith(prefix))
    .map(([id, resource]) => [id, new TextDecoder().decode(resource.body)]);
}
function objects(turtle: string, baseIRI: string, predicate: string): string[] {
  return new Parser({ baseIRI })
    .parse(turtle)
    .filter((q) => q.predicate.value === predicate)
    .map((q) => q.object.value);
}

test.describe("scenario 9: requests (accessRequests)", () => {
  test.skip(caps.accessRequests === false, "Requests are switched off");

  test("review from the badge, approve with the requested duration, see it in Decided", async ({
    page,
  }) => {
    await page.goto("/permissions");
    const link = page.locator(`a.hm-permission-requests[href="/permissions/requests"]`);
    await expect(link).toHaveAccessibleName(/^Requests\s*1 pending$/);
    await expect(link.locator(".hm-permission-count")).toHaveText("1 pending");
    await link.click();
    await expect(page).toHaveURL("/permissions/requests");
    await expect(page.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
    const row = page.getByRole("listitem", { name: "Request from MaraCoach" });
    await expect(row).toContainText("Activity");
    await expect(row).toContainText("Build your training plan");
    await expect(row).toContainText("For 1 month");
    await accessible(page);

    await row.getByRole("button", { name: "Review" }).focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", {
      name: "To build your training plan, MaraCoach requests access to:",
    });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("checkbox", { name: "Activity" })).toBeChecked();
    const [cancel, share] = [
      sheet.getByRole("button", { name: "Cancel", exact: true }),
      sheet.getByRole("button", { name: "Share", exact: true }),
    ];
    // Equal weight: same size and the same visual treatment.
    const style = (button: typeof share) =>
      button.evaluate((element) => {
        const css = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        return [
          css.backgroundColor,
          css.color,
          css.fontWeight,
          css.borderTopWidth,
          box.width,
          box.height,
        ];
      });
    expect(await style(cancel)).toEqual(await style(share));
    if (caps.grantExpiry) {
      await expect(sheet.getByRole("radio", { name: "1 month" })).toBeChecked();
    } else {
      await expect(sheet.getByRole("radio", { name: "Until revoked" })).toBeChecked();
      await expect(sheet.getByRole("radio", { name: "1 month" })).toBeDisabled();
      await expect(sheet).toContainText("Expiring access isn't available on this storage");
    }
    await accessible(page);
    const approvedAt = Date.now();
    await share.click();
    await expect(sheet).toBeHidden();
    await expect(
      page
        .locator("[data-sonner-toast]")
        .filter({ hasText: "MaraCoach can now see your Activity." }),
    ).toBeVisible();
    await expect(page.getByText("No requests waiting", { exact: false })).toBeVisible();
    await page.getByRole("tab", { name: "Decided" }).click();
    await expect(page.getByRole("listitem", { name: "Request from MaraCoach" })).toContainText(
      "Approved",
    );

    const [request] = await podDocuments(page, REQUEST);
    expect(objects(request?.[1] ?? "", REQUEST, `${ACCM}status`)).toEqual([`${ACCM}Approved`]);
    const receipts = (await podDocuments(page, `${ROOT}settings/access-records/receipt-`)).filter(
      ([url, body]) => objects(body, url, `${ACCM}requestRef`).includes(REQUEST),
    );
    expect(receipts).toHaveLength(1);
    const [receiptUrl, receipt] = receipts[0] as [string, string];
    const expiry = objects(receipt, receiptUrl, `${DPV}hasExpiryTime`);
    if (caps.grantExpiry) {
      const expected = new Date(approvedAt);
      expected.setMonth(expected.getMonth() + 1);
      expect(expiry).toHaveLength(1);
      expect(Math.abs(Date.parse(expiry[0] as string) - expected.getTime())).toBeLessThan(120_000);
    } else expect(expiry).toEqual([]);
    // The grant lands on the registered Activity document alone, never on the health/ folder.
    const [acl] = await podDocuments(page, `${ROOT}health/activity.ttl.acl`);
    expect(objects(acl?.[1] ?? "", `${ROOT}health/activity.ttl.acl`, `${ACL}agent`)).toContain(
      REQUESTER,
    );
    const [folderAcl] = await podDocuments(page, `${ROOT}health/.acl`);
    expect(folderAcl).toBeDefined();
    expect(objects(folderAcl?.[1] ?? "", `${ROOT}health/.acl`, `${ACL}agent`)).not.toContain(
      REQUESTER,
    );
    const granted = (await podDocuments(page, ROOT)).filter(
      ([url, body]) =>
        url.endsWith(".acl") && objects(body, url, `${ACL}agent`).includes(REQUESTER),
    );
    expect(granted.map(([url]) => url)).toEqual([`${ROOT}health/activity.ttl.acl`]);
  });

  test("Cancel asks before denying; Keep reviewing keeps the sheet", async ({ page }) => {
    await page.goto("/permissions/requests");
    await page
      .getByRole("listitem", { name: "Request from MaraCoach" })
      .getByRole("button", { name: "Review" })
      .click();
    const before = await podDocuments(page, `${ROOT}health/activity.ttl.acl`);
    const sheet = page.getByRole("dialog", { name: /MaraCoach requests access to:$/ });
    await sheet.getByRole("checkbox", { name: "Select all" }).click();
    await expect(sheet.getByRole("button", { name: "Share", exact: true })).toBeDisabled();
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    const confirm = page.getByRole("alertdialog", { name: "Deny this request?" });
    await expect(confirm).toBeVisible();
    await accessible(page);
    await confirm.getByRole("button", { name: "Keep reviewing" }).click();
    await expect(confirm).toBeHidden();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    await confirm.getByRole("button", { name: "Deny", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "You denied MaraCoach's request." }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Decided" }).click();
    await expect(page.getByRole("listitem", { name: "Request from MaraCoach" })).toContainText(
      "Denied",
    );
    expect(await podDocuments(page, `${ROOT}health/activity.ttl.acl`)).toEqual(before);
  });
});

/** The demo pod once it is saved, which answering its own request does, for others to arrive in. */
async function answered(page: Page) {
  await page.goto(`/permissions/requests?request=${encodeURIComponent(REQUEST)}`);
  const first = page.getByRole("dialog", { name: /MaraCoach requests access to:$/ });
  await first.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deny", exact: true }).click();
  await expect(first).toBeHidden();
  return savedPod(page);
}
type Pod = Awaited<ReturnType<typeof answered>>;
const put = async (pod: Pod, path: string, body: BodyInit, type = "text/turtle") => {
  const headers = { "content-type": type };
  expect((await pod.fetch(ROOT + path, { method: "PUT", headers, body })).ok).toBe(true);
};
const asks = (pod: Pod, targets: string[], modes: ("read" | "write")[] = ["read"]) =>
  request(
    { requester: BOB, requesterName: "Bob Rowe", targets, modes },
    { fetch: pod.fetch, inbox: `${ROOT}inbox/` },
  );
/** Opens the review of Bob's request, once it is in the saved pod. */
async function reviewed(page: Page, pod: Pod) {
  await editSavedPod(page, () => pod.snapshot());
  await page.goto("/permissions/requests");
  const row = page.getByRole("listitem", { name: "Request from Bob Rowe" });
  await row.getByRole("button", { name: "Review" }).click();
  return { sheet: page.getByRole("dialog", { name: /^Bob Rowe/ }) };
}
async function fits(sheet: Locator) {
  await expect
    .poll(() => sheet.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(0);
}
async function denies(page: Page, sheet: Locator) {
  await sheet.getByRole("button", { name: "Deny", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deny", exact: true }).click();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "You denied Bob Rowe's request." }),
  ).toBeVisible();
}

test.describe("requests that ask for more than they seem to", () => {
  test.skip(caps.accessRequests === false, "Requests are switched off");

  // It was shown as a request for the one file, and approving shared the other data as well.
  test("a file and a kind of data at once: everything is listed, and it can only be denied", async ({
    page,
  }, info) => {
    const pod = await answered(page);
    // The suite's own sender makes no such request, so it is put in the inbox as another one would.
    const body = requestTurtle(
      {
        requester: BOB,
        requesterName: "Bob Rowe",
        targets: [`${ROOT}docs/launch.ttl`, "https://schema.org/Event"],
        modes: ["read", "write"],
      },
      new Date(),
    );
    await put(pod, "inbox/mixed.ttl", await body);
    const { sheet } = await reviewed(page, pod);
    await expect(sheet).toHaveAccessibleName("Bob Rowe requests access to:");
    const cards = sheet.getByRole("list", { name: "Data requested" }).getByRole("listitem");
    await expect(cards).toHaveCount(2);
    await expect(sheet).toContainText("it can't be approved. You can only deny it.");
    for (const name of ["Approve", "Share", "Try again"])
      await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
    await accessible(page);
    await fits(sheet);
    await page.screenshot({ path: info.outputPath("mixed.png") });
    await denies(page, sheet);
    expect(await podDocuments(page, `${ROOT}docs/launch.ttl.acl`)).toEqual([]);
  });

  // Editing a group is a way into everything the group can open.
  test("editing a group: refused with the reason, only viewing is offered, and denied", async ({
    page,
  }, info) => {
    const pod = await answered(page);
    await put(pod, "people/team.ttl", "<#it> a <http://www.w3.org/2006/vcard/ns#Group> .");
    await asks(pod, [`${ROOT}people/team.ttl`], ["read", "write"]);
    const { sheet } = await reviewed(page, pod);
    await expect(sheet).toContainText("This would let them change who can open your things");
    await expect(sheet).toContainText("you can choose Viewer.");
    const approve = sheet.getByRole("button", { name: "Approve", exact: true });
    await expect(approve).toBeDisabled();
    await sheet.getByRole("radio", { name: "Viewer", exact: true }).check();
    await expect(approve).toBeEnabled();
    await expect(sheet).not.toContainText("This would let them change");
    await sheet.getByRole("radio", { name: "Editor", exact: true }).check();
    await expect(approve).toBeDisabled();
    await accessible(page);
    await fits(sheet);
    await page.screenshot({ path: info.outputPath("group.png") });
    await denies(page, sheet);
  });

  // A note's editor could point it at any picture; it was shared behind a fold.
  test("a note with pictures: the owner sees each one before sharing it", async ({
    page,
  }, info) => {
    const pod = await answered(page);
    const pictures = await page.evaluate(() =>
      ["orangered", "royalblue"].map((colour) => {
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [320, 200];
        const paint = canvas.getContext("2d") as CanvasRenderingContext2D;
        paint.fillStyle = colour;
        paint.fillRect(0, 0, 320, 200);
        return canvas.toDataURL("image/png").split(",")[1] as string;
      }),
    );
    const names = ["shed.png", "passport.png"];
    for (const [index, name] of names.entries())
      await put(
        pod,
        `notes/media/${name}`,
        new Uint8Array(Buffer.from(pictures[index] as string, "base64")),
        "image/png",
      );
    const note = `${ROOT}notes/shed.ttl`;
    await put(
      pod,
      "notes/shed.ttl",
      await serialize([
        ...buildDocument(note, {
          title: "Shed plans",
          body: names.map((name) => `<img src="${ROOT}notes/media/${name}" alt="">`).join(""),
          format: "text/html",
          creator: `${ROOT}profile/card#me`,
        }),
      ]),
    );
    await asks(pod, [note]);
    const { sheet } = await reviewed(page, pod);
    await expect(sheet).toContainText("Also shares these 2 pictures.");
    for (const name of names) {
      const picture = sheet.getByRole("img", { name: `notes/media/${name}` });
      await expect(picture).toBeVisible();
      await expect
        .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBe(320);
    }
    await accessible(page);
    await fits(sheet);
    await page.screenshot({ path: info.outputPath("pictures.png") });
    await sheet.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "Bob Rowe can now view Shed plans." }),
    ).toBeVisible();
  });

  test("a crowded inbox: the newest requests are shown, and the page says some are not", async ({
    page,
  }, info) => {
    const pod = await answered(page);
    for (let i = 0; i < 110; i++) await put(pod, `inbox/hello-${i}.ttl`, "<> a <#Hello> .");
    await asks(pod, [`${ROOT}docs/launch.ttl`]);
    await editSavedPod(page, () => pod.snapshot());
    await page.goto("/permissions/requests");
    await expect(page.getByRole("listitem", { name: "Request from Bob Rowe" })).toBeVisible();
    await expect(page.getByText(/Your inbox holds \d+ items\. Only the newest 100/)).toBeVisible();
    await accessible(page);
    await page.screenshot({ path: info.outputPath("crowded.png") });
  });
});

test.describe("a request for one file", () => {
  test.skip(caps.accessRequests === false, "Requests are switched off");

  test("the owner sees who wants which file, gives less than was asked for, and it is recorded", async ({
    page,
  }, info) => {
    const pod = await answered(page);
    const file = `${ROOT}docs/launch.ttl`;
    await request(
      {
        requester: BOB,
        requesterName: "Bob Rowe",
        targets: [file],
        modes: ["read", "write"],
        message: "Can I add the venue?",
      },
      { fetch: pod.fetch, inbox: `${ROOT}inbox/` },
    );
    await editSavedPod(page, () => pod.snapshot());
    await page.goto("/permissions/requests");
    const row = page.getByRole("listitem", { name: "Request from Bob Rowe" });
    await expect(row).toContainText("Bob Rowe would like to edit Launch plan");
    await row.getByRole("button", { name: "Review" }).click();
    const sheet = page.getByRole("dialog", { name: "Bob Rowe would like to edit Launch plan" });
    await expect(sheet).toContainText("Document at docs/launch.ttl");
    await expect(sheet).toContainText("Can I add the venue?");
    await expect(sheet.getByRole("radio", { name: "Editor", exact: true })).toBeChecked();
    await expect(sheet.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
    await accessible(page);
    await expect
      .poll(() => sheet.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath("review.png") });
    await sheet.getByRole("radio", { name: "Viewer", exact: true }).check();
    await sheet.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "Bob Rowe can now view Launch plan." }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Decided" }).click();
    await expect(row).toContainText("Approved");
    const [acl] = await podDocuments(page, `${file}.acl`);
    expect(objects(acl?.[1] ?? "", `${file}.acl`, `${ACL}agent`)).toContain(BOB);
    await page.goto("/permissions/history");
    await expect(page.getByRole("main")).toContainText("Launch plan · Can see");
  });
});

test.describe("scenario 10: requests hidden (accessRequests off)", () => {
  test.skip(caps.accessRequests !== false, "Runs with accessRequests off");

  test("no Requests tab, and the route says why there is nothing to show", async ({ page }) => {
    await page.goto("/permissions");
    await expect(page.getByRole("heading", { level: 1, name: "Permissions" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Permissions" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Requests/ })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /^Requests/ })).toHaveCount(0);
    await page.goto("/permissions/requests");
    await expect(page.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
    await expect(page.getByText("This storage can't receive access requests")).toBeVisible();
    await accessible(page);
  });
});
