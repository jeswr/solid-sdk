// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { Buffer } from "node:buffer";
import { serialize } from "@jeswr/rdf-serialize";
import { Contact } from "@jeswr/solid-task-model/contacts";
import { expect, type Page } from "@playwright/test";
import { DataFactory, Store } from "n3";
import { accessible, contactRow, openContacts, searchContacts, test } from "./helpers";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const card = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });

async function profileOf(account: string, fill: (profile: Contact) => void) {
  const store = new Store();
  fill(new Contact(account, store, DataFactory));
  return {
    contentType: "text/turtle",
    headers: { "access-control-allow-origin": "*" },
    body: await serialize([...store]),
  };
}

test("a photo on another site waits for permission", async ({ page }) => {
  const account = "https://robin.example/card#me";
  const photo = "https://images.example/robin.png";
  const profile = await profileOf(account, (person) => {
    person.name = "Robin Vale";
    person.photo = photo;
  });
  await page.route("https://robin.example/**", (route) => route.fulfill(profile));
  const requests: string[] = [];
  await page.route("https://images.example/**", (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      contentType: "image/png",
      body: PIXEL,
    });
  });
  await page.goto("/contacts/new");
  await box(page, "Solid account").fill(account);
  await button(page, "Fill in from their profile").click();
  await expect(box(page, "Photo address")).toHaveValue(photo);
  const ask = button(page, "Get photo from images.example");
  await expect(ask).toBeVisible();
  await accessible(page);
  expect(requests).toEqual([]);
  await ask.click();
  await expect(page.locator(".con-photo img")).toHaveAttribute("src", /^blob:/);
  expect(requests).toEqual([photo]);
  await expect(box(page, "Photo address")).toHaveCount(0);
});

test("Add these keeps the preview and a cleared field across a resize", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const account = "https://robin.example/card#me";
  let reads = 0;
  await page.route("https://robin.example/**", async (route) => {
    reads++;
    await route.fulfill(
      await profileOf(account, (person) => {
        person.name = "Robin Vale";
        person.organization = reads === 1 ? "Vale Pottery" : "Unseen change";
        person.jobTitle = "Potter";
      }),
    );
  });
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Robin Vale");
  await box(page, "Solid account").fill(account);
  await button(page, "Save contact").click();
  const lookup = button(page, "Show Robin Vale's profile details");
  await lookup.press("Enter");
  const preview = card(page).getByRole("region", { name: "Public profile of Robin Vale" });
  await expect(preview).toContainText("Vale Pottery");
  await expect(preview).toBeFocused();
  await expect(
    card(page).getByRole("status").filter({ hasText: "Profile details loaded for Robin Vale." }),
  ).toHaveCount(1);
  await preview.getByRole("link", { name: "Add these to the contact" }).click();
  const company = box(page, "Organisation");
  await expect(company).toHaveValue("Vale Pottery");
  await company.clear();
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(page.getByRole("dialog", { name: "Edit contact" })).toBeVisible();
  await expect(company).toHaveValue("");
  await expect(box(page, "Job title")).toHaveValue("Potter");
  await button(page, "Save contact").click();
  await expect(card(page)).toContainText("Potter");
  await expect(card(page)).not.toContainText("Vale Pottery");
  await expect(card(page)).not.toContainText("Unseen change");
  expect(reads).toBe(1);
});

for (const width of [390, 1280]) {
  test(`a new contact is filled in from their public profile at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const asked: string[] = [];
    await page.route("https://robin.example/**", (route) => {
      const url = route.request().url();
      asked.push(url);
      const headers = { "access-control-allow-origin": "*" };
      return url.endsWith(".png")
        ? route.fulfill({ contentType: "image/png", headers, body: PIXEL })
        : route.fulfill({
            contentType: "text/turtle",
            headers,
            body: `@prefix v: <http://www.w3.org/2006/vcard/ns#>.
              <https://robin.example/card#me> <http://xmlns.com/foaf/0.1/name> "Robin Vale";
                v:organization-name "Vale Pottery"; v:hasEmail <mailto:robin@vale.example>;
                v:url <https://vale.example/>; v:hasPhoto <https://robin.example/robin.png>.`,
          });
    });
    await page.goto("/contacts/new");
    await box(page, "Organisation").fill("My own words");
    await box(page, "Solid account").fill("https://robin.example/card#me");
    await expect(button(page, "Fill in from their profile")).toBeVisible();
    expect(asked).toEqual([]);
    await button(page, "Fill in from their profile").click();
    await expect(
      page.getByText(
        "Filled in name, email, website and photo from robin.example. Check it, then save.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(button(page, "Fill in from their profile")).toBeFocused();
    await expect(box(page, "Full name")).toHaveValue("Robin Vale");
    await expect(box(page, "Organisation")).toHaveValue("My own words");
    await expect(box(page, "Email 1")).toHaveValue("robin@vale.example");
    await expect(box(page, "Website 1")).toHaveValue("https://vale.example/");
    await expect(page.locator(".con-photo img")).toHaveAttribute("src", /^blob:/);
    await accessible(page);
    await button(page, "Save contact").click();
    await expect(
      card(page).getByRole("heading", { name: "Robin Vale", exact: true }),
    ).toBeVisible();
    await expect(card(page).getByRole("link", { name: /robin@vale\.example/ })).toBeVisible();
    await button(page, "Show Robin Vale's profile details").click();
    const profile = card(page).getByRole("region", { name: "Public profile of Robin Vale" });
    await expect(profile.getByText("Website", { exact: true })).toBeVisible();
    await expect(profile.getByText("vale.example/", { exact: true })).toBeVisible();
    await expect(profile).toContainText("Vale Pottery");
    await expect(profile).toContainText("Photo");
    await expect(profile.locator("img")).toHaveCount(0);
    expect(asked.filter((url) => url.endsWith(".png"))).toHaveLength(1);
    await accessible(page);
  });

  test(`a contact's card adds what their profile says at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openContacts(page);
    await searchContacts(page, "Bob Meadow");
    await contactRow(page, "Bob Meadow").click();
    await expect(page.getByRole("link", { name: "Add these to the contact" })).toBeHidden();
    await button(page, "Show Bob Meadow's profile details").click();
    await page.getByRole("link", { name: "Add these to the contact", exact: true }).click();
    await expect(
      page.getByText(/^Filled in .+ from bob\.demo\.pod\. Check it, then save\.$/),
    ).toBeVisible();
    await expect(box(page, "Email 2")).toHaveValue("bob@meadow.example");
    // What the contact had stays.
    await expect(box(page, "Full name")).toHaveValue("Bob Meadow");
    await expect(box(page, "Email 1")).toHaveValue("bob.meadow@example.org");
    await accessible(page);
    await button(page, "Save contact").click();
    await expect(card(page).getByRole("link", { name: /bob@meadow\.example/ })).toBeVisible();
    await button(page, "Show Bob Meadow's profile details").click();
    await expect(
      card(page).getByRole("region", { name: "Public profile of Bob Meadow", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Add these to the contact" })).toBeHidden();
  });
}

test("a profile that can't be read says so, and nothing changes", async ({ page }) => {
  await page.route("https://robin.example/**", (route) =>
    route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } }),
  );
  await page.goto("/contacts/new?name=Robin&webid=https%3A%2F%2Frobin.example%2Fcard%23me");
  await button(page, "Fill in from their profile").click();
  await expect(
    page.getByText("No public profile could be read at robin.example.", { exact: true }),
  ).toBeVisible();
  await expect(box(page, "Full name")).toHaveValue("Robin");
});

test("a refused profile keeps the details already typed", async ({ page }) => {
  await page.route("https://private.example/**", (route) =>
    route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" } }),
  );
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Robin");
  await box(page, "Organisation").fill("My own words");
  await box(page, "Solid account").fill("https://private.example/profile#me");
  await button(page, "Fill in from their profile").click();
  await expect(
    page.getByText("You don't have access to this profile.", { exact: true }),
  ).toBeVisible();
  await expect(box(page, "Full name")).toHaveValue("Robin");
  await expect(box(page, "Organisation")).toHaveValue("My own words");
  await accessible(page);
});

test("choose which of two contacts with the same name and account gets the profile details", async ({
  page,
}) => {
  await openContacts(page);
  await contactRow(page, "Bob Meadow").click();
  await expect(card(page).getByRole("heading", { name: "Bob Meadow", exact: true })).toBeVisible();
  const original = page.url();
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Bob Meadow");
  await box(page, "Solid account").fill("https://bob.demo.pod/profile/card#me");
  await box(page, "Email 1").fill("bob.work@example.org");
  await button(page, "Save contact").click();
  await expect(card(page).getByRole("link", { name: /bob\.work@example\.org/ })).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  const work = new URL(page.url()).pathname;
  expect(work).not.toBe(new URL(original).pathname);

  await page.goto(original);
  await button(page, "Show Bob Meadow's profile details").click();
  const add = button(page, "Add these to the contact");
  await expect(add).toHaveAttribute("aria-expanded", "false");
  await add.press("Enter");
  await expect(add).toHaveAttribute("aria-expanded", "true");
  const choices = card(page).locator(".con-profile-choices");
  await expect(choices.getByRole("link")).toHaveCount(2);
  await expect(choices.getByRole("link", { name: /this contact/ })).toContainText(
    "bob.meadow@example.org",
  );
  const other = choices.getByRole("link", { name: /bob\.work@example\.org/ });
  const href = new URL((await other.getAttribute("href")) as string, page.url());
  expect(href.pathname).toBe(`${work}/edit`);
  expect(href.search).toMatch(
    /^\?fill=profile&preview=[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/,
  );
  await accessible(page);
  await other.click();
  await expect(box(page, "Email 1")).toHaveValue("bob.work@example.org");
  await expect(box(page, "Email 2")).toHaveValue("bob@meadow.example");
  await button(page, "Save contact").click();
  await expect(card(page).getByRole("link", { name: /bob@meadow\.example/ })).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.reload();
  await expect(card(page).getByRole("link", { name: /bob@meadow\.example/ })).toBeVisible();
  await page.goto(original);
  await expect(card(page).getByRole("link", { name: /bob\.meadow@example\.org/ })).toBeVisible();
  await expect(card(page).getByRole("link", { name: /bob@meadow\.example/ })).toHaveCount(0);
  await button(page, "Show Bob Meadow's profile details").click();
  await add.click();
  await expect(choices.getByText("Already up to date")).toBeVisible();
  await expect(choices.getByRole("link")).toHaveCount(1);
});
