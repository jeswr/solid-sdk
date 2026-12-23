// AUTHORED-BY Claude Fable 5.2
import { expect, type Page } from "@playwright/test";
import { contactRow, navigateContacts, openContacts, test } from "./helpers";

// Frequently contacted and the public profile lookup (sst-dt8l).
const BOB_PROFILE = "https://bob.example/profile/card";
const detail = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });
const frequent = (page: Page) =>
  page.getByRole("region", { name: "Frequently contacted", exact: true });

/** Opens a contact and follows its email link; the mail client itself is not opened. */
async function email(page: Page, name: string) {
  await contactRow(page, name).press("Enter");
  const link = detail(page).getByRole("link", { name: new RegExp(`^Email ${name}: `) });
  // Cancel only the browser's mailto: hand-off; the app's own click handler still runs.
  await link.evaluate((anchor) =>
    anchor.addEventListener("click", (event) => event.preventDefault(), { once: true }),
  );
  await link.click();
  await detail(page).getByRole("button", { name: "Back to contacts", exact: true }).click();
  await expect(detail(page)).toBeHidden();
}
/** Serves Bob's public profile document to the page, recording each request for it. */
async function serveBobProfile(page: Page, body: string | null) {
  const requests: {
    method: string;
    cookie: string | undefined;
    authorization: string | undefined;
  }[] = [];
  await page.route("https://bob.example/**", (route) => {
    const headers = route.request().headers();
    requests.push({
      method: route.request().method(),
      cookie: headers.cookie,
      authorization: headers.authorization,
    });
    return body === null
      ? route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } })
      : route.fulfill({
          contentType: "text/turtle",
          headers: { "access-control-allow-origin": "*" },
          body,
        });
  });
  return requests;
}

/**
 * Opens Contacts with Bob's profile on another site. The demo answers for its own people itself,
 * so the seeded address would never reach the web.
 */
async function openContactsWithBobElsewhere(page: Page) {
  await openContacts(page);
  await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod fixture is unavailable");
    for (const [url, { body, contentType }] of pod.snapshot().resources) {
      const text = new TextDecoder().decode(body);
      if (!url.includes("/contacts/") || !text.includes("bob.demo.pod")) continue;
      const saved = await pod.fetch(url, {
        method: "PUT",
        headers: { "content-type": contentType },
        body: text.replaceAll("bob.demo.pod", "bob.example"),
      });
      if (!saved.ok) throw new Error(`Couldn't move Bob's profile in ${url}`);
    }
  });
  await openContacts(page);
}

test("Frequently contacted is empty until someone has been contacted", async ({ page }) => {
  await openContacts(page);
  await navigateContacts(page, /^Frequently contacted/);
  await expect(page).toHaveURL(/\/contacts\/frequent$/);
  await expect(
    page.getByRole("heading", { name: "No frequent contacts yet", exact: true }),
  ).toBeVisible();
});

test("emailing contacts lists them under Frequently contacted, most contacted first", async ({
  page,
}) => {
  await openContacts(page);
  // Cleo twice, then Amir: the count puts Cleo first where the latest contact would put Amir.
  await email(page, "Cleo Moss");
  await email(page, "Cleo Moss");
  await email(page, "Amir Vale");
  await navigateContacts(page, /^Frequently contacted/);
  await expect(frequent(page).locator("[data-collection-item]")).toHaveText([
    /Cleo Moss/,
    /Amir Vale/,
  ]);
  await page.reload();
  await expect(frequent(page).locator("[data-collection-item]")).toHaveText([
    /Cleo Moss/,
    /Amir Vale/,
  ]);
});

test("a profile on another site is not read until Look up public profile is pressed", async ({
  page,
}) => {
  const requests = await serveBobProfile(page, null);
  await openContactsWithBobElsewhere(page);
  await contactRow(page, "Bob Meadow").press("Enter");
  await expect(
    detail(page).getByRole("link", { name: "Open Solid profile", exact: true }),
  ).toHaveAttribute("href", `${BOB_PROFILE}#me`);
  await expect(detail(page).getByRole("status").filter({ hasText: "This reads" })).toHaveText(
    "This reads the profile from bob.example.",
  );
  expect(requests).toEqual([]);
});

test("Look up public profile shows what the profile states, read without credentials", async ({
  page,
}) => {
  const requests = await serveBobProfile(
    page,
    `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
<${BOB_PROFILE}#me> a foaf:Person;
  foaf:name "Bob Meadow-Hart";
  vcard:organization-name "Fictional Lighthouse Trust";
  vcard:role "Keeper".
`,
  );
  await openContactsWithBobElsewhere(page);
  await contactRow(page, "Bob Meadow").press("Enter");
  await detail(page)
    .getByRole("button", { name: "Look up Bob Meadow's public profile", exact: true })
    .click();
  const card = detail(page).getByRole("region", {
    name: "Public profile of Bob Meadow",
    exact: true,
  });
  await expect(card).toContainText("Bob Meadow-Hart");
  await expect(card).toContainText("Fictional Lighthouse Trust");
  await expect(card).toContainText("Keeper");
  await expect(
    detail(page).getByRole("button", { name: "Look up Bob Meadow's public profile", exact: true }),
  ).toHaveCount(0);
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests)
    expect(request).toEqual({ method: "GET", cookie: undefined, authorization: undefined });
});

test("a lookup that finds nothing says so and can be tried again", async ({ page }) => {
  await serveBobProfile(page, null);
  await openContactsWithBobElsewhere(page);
  await contactRow(page, "Bob Meadow").press("Enter");
  const lookUp = detail(page).getByRole("button", {
    name: "Look up Bob Meadow's public profile",
    exact: true,
  });
  await lookUp.click();
  await expect(
    detail(page).getByRole("status").filter({ hasText: "No public details" }),
  ).toHaveText("No public details found at bob.example.");
  await expect(lookUp).toBeEnabled();
});
