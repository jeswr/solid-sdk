// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { expect, type Page } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { editSavedPod, savedText } from "../demo-storage";
import {
  accessible,
  cardAction,
  contactCount,
  expectNoSearch,
  navigateContacts as navigation,
  openSidebar,
  contactRow as row,
  searchContacts as search,
  test,
} from "./helpers";

const rows = (page: Page) => page.locator("[data-collection-item]");
async function open(page: Page, fixture = "") {
  await page.goto(`/contacts${fixture ? `?seed=${fixture}` : ""}`);
  await expect(page.getByRole("heading", { name: "All contacts", exact: true })).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading contacts" })).toBeHidden();
}
// Arrange interrupted setup in the durable demo pod, then reload through the real discovery path.
async function removePrivateIndex(page: Page) {
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: snapshot.resources.filter(
      ([url]) => !url.endsWith("/settings/privateTypeIndex.ttl"),
    ),
  }));
  await page.reload();
}

test("200 contacts are virtualised, scroll to the last contact, and open/close by keyboard", async ({
  page,
}) => {
  await open(page, "contacts-200");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("200 contacts");
  expect(await rows(page).count()).toBeLessThan(200);
  const viewport = page.locator(".suite-table-viewport");
  await viewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(row(page, "Zora Example 160")).toBeVisible();
  await viewport.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(row(page, "Ada Fern")).toBeVisible();
  await page.locator("#main-content").focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    if (await row(page, "Ada Fern").evaluate((element) => element === document.activeElement))
      break;
  }
  await expect(row(page, "Ada Fern")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "Amir Vale")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Amir Vale", exact: true })).toBeVisible();
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/contacts(?:\?|$)/);
  await expect(row(page, "Amir Vale")).toBeFocused();
  await accessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("labels filter the current list and search highlights matching text", async ({ page }) => {
  await open(page);
  await navigation(page, /^Family/);
  await expect(page.getByRole("heading", { name: "Family", exact: true })).toBeVisible();
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("14 contacts");
  await search(page, "Mira");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText(
    "1 contact matching “Mira”",
  );
  await expect(row(page, "Mira Quill").locator("mark").first()).toHaveText("Mira");
  await row(page, "Mira Quill").press("Enter");
  await expect(page.getByRole("heading", { name: "Mira Quill", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Family", exact: true })).toBeVisible();
  await search(page, "doesnotexist987");
  await expect(page.getByRole("heading", { name: "No matches", exact: true })).toBeVisible();
  await accessible(page);
});

// Searching used to ask the server for the page again. Inside a label that started Contacts afresh:
// the list was replaced by "Loading contacts" and every contact was read again.
test("searching inside a label doesn't load the address book again", async ({ page }) => {
  await open(page);
  await navigation(page, /^Family/);
  await expect(contactCount(page)).toHaveText("14 contacts");
  const label = new URL(page.url()).pathname;
  await page.evaluate(() => {
    const seen = window as unknown as { loadedAgain: boolean };
    seen.loadedAgain = false;
    new MutationObserver(() => {
      if (document.querySelector('[aria-label="Loading contacts"]')) seen.loadedAgain = true;
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === label && url.searchParams.has("q")) asked.push(url.search);
  });
  const matches = (query: string, count: number) =>
    expect(contactCount(page)).toHaveText(
      `${count} contact${count === 1 ? "" : "s"} matching “${query}”`,
    );
  await search(page, "ada");
  await matches("ada", 1);
  await search(page, "no-such-contact-987");
  await matches("no-such-contact-987", 0);
  // Each search is a step to go back to.
  await page.goBack();
  await matches("ada", 1);
  await page.goBack();
  await expect(contactCount(page)).toHaveText("14 contacts");
  // Pausing before Enter keeps that step too: the address used to follow the pause in its place, and
  // Back then left the label.
  const box = page.getByRole("combobox", { name: "Search Contacts", exact: true });
  if (await box.isVisible()) {
    for (const [text, count] of [
      ["ad", 2],
      ["ada", 1],
    ] as const) {
      await box.fill(text);
      await expect(page).toHaveURL((url) => url.searchParams.get("q") === text);
      await matches(text, count);
    }
    await box.press("Enter");
    await page.goBack();
    await expect(contactCount(page)).toHaveText("14 contacts");
    // Also when the box was typed in and cleared on another list before.
    await navigation(page, /^All contacts/);
    await box.fill("ada");
    await expect(page).toHaveURL(/[?]q=ada$/);
    await box.fill("");
    await expect(page).not.toHaveURL(/[?]q=/);
    await navigation(page, /^Family/);
    await expect(contactCount(page)).toHaveText("14 contacts");
    await box.fill("ada");
    await expect(page).toHaveURL(/[?]q=ada$/);
    await page.goBack();
    await expect(contactCount(page)).toHaveText("14 contacts");
  }
  // Without Enter the address follows by itself. Phones search from a sheet, only with Enter.
  if (await box.isVisible()) {
    await box.fill("ada");
    await expect(page).toHaveURL(/[?]q=ada$/);
    await matches("ada", 1);
  }
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
  expect(
    await page.evaluate(() => (window as unknown as { loadedAgain: boolean }).loadedAgain),
  ).toBe(false);
});

test("an unknown label shows a not-found state with a link back to All contacts", async ({
  page,
}) => {
  await open(page);
  await page.goto("/contacts/label/unknown");
  await expect(page.getByRole("heading", { name: "Label not found", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No matches", exact: true })).toBeHidden();
  await accessible(page);
  await page.locator(".con-list").getByRole("link", { name: "All contacts", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All contacts", exact: true })).toBeVisible();
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("40 contacts");
});

test("Escape closes the label menu first, then the card, and returns to the row", async ({
  page,
}) => {
  await open(page);
  await row(page, "Amir Vale").press("Enter");
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  // By class: an open menu hides the card, and so its button, from assistive technology.
  const labels = page.locator(".con-label-add");
  await expect(labels).toHaveAccessibleName("Add a label to Amir Vale");
  await labels.press("Enter");
  await expect(labels).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("menuitemcheckbox", { name: "Family", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(labels).toHaveAttribute("aria-expanded", "false");
  await expect(detail).toBeVisible();
  await expect(labels).toBeFocused();
  await labels.press("Escape");
  await expect(detail).toBeHidden();
  await expect(row(page, "Amir Vale")).toBeFocused();
});

test("rows use plain names, formatted phones, and unclipped stars with one mobile letter", async ({
  page,
}) => {
  await open(page);
  const amir = row(page, "Amir Vale");
  await expect(amir.locator(".con-name")).toHaveJSProperty("tagName", "SPAN");
  await expect(amir.locator(".con-name")).toHaveCSS("font-weight", "500");
  if ((page.viewportSize()?.width ?? 1280) === 375) {
    await expect(page.locator(".con-sticky-letter")).toHaveText("A");
    await expect(row(page, "Ada Fern").locator(".con-section-letter")).toBeHidden();
    for (const name of ["Ada Fern", "Amir Vale"]) {
      const contact = row(page, name);
      const star = contact.getByRole("button", { name: `Star ${name}`, exact: true });
      await expect(star).toBeInViewport({ ratio: 1 });
      const [starBox, rowBox] = await Promise.all([star.boundingBox(), contact.boundingBox()]);
      if (!starBox || !rowBox) throw new Error("Missing contact row or star");
      expect(starBox.x + starBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
    }
    expect(
      await page
        .locator(".suite-table-viewport")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
  }
  await amir.locator(".con-name").click();
  await expect(page.getByRole("heading", { name: "Amir Vale", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Call Amir Vale: \+1 202 555 0101/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to contacts", exact: true }).click();
  await expect(amir).toBeFocused();
  // On a phone the number is on the card. Widen the list to check the column too.
  const phone = page.getByRole("columnheader", { name: "Phone", exact: true });
  if ((await page.locator(".suite-table-viewport").evaluate((el) => el.clientWidth)) < 660) {
    await expect(phone).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 844 });
  }
  await expect(phone).toBeVisible();
  await expect(amir.locator("td").nth(3)).toHaveText("+1 202 555 0101");
});

test("the work column fits beside labels and the star stays in the row at every width", async ({
  page,
}) => {
  await open(page);
  const ada = row(page, "Ada Fern");
  const work = ada.locator(".con-work");
  const star = ada.getByRole("button", { name: "Star Ada Fern", exact: true });
  const viewport = page.locator(".suite-table-viewport");
  const grid = page.getByRole("grid", { name: "Contacts", exact: true });
  const columns = async (width: number, selecting = false) => {
    // The sidebar and table can finish resizing on different frames.
    await expect(async () => {
      const room = await viewport.evaluate((el) => el.clientWidth);
      const count =
        width < 640 ? (selecting ? 3 : 2) : room < 570 ? 3 : room < 660 ? 5 : room < 810 ? 6 : 7;
      expect(await grid.getAttribute("aria-colcount")).toBe(String(count));
      expect(await ada.locator("td").count()).toBe(count);
      expect(await ada.locator("td:visible").count()).toBe(count);
    }).toPass({ timeout: 10_000 });
  };
  for (const width of [320, 375, 639, 640, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(ada).toBeVisible();
    await columns(width);
    if (width === 375) {
      const tick = ada.getByRole("checkbox", { name: "Select Ada Fern" });
      await expect(tick).toHaveCount(0);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await columns(width, true);
      await expect(tick).toBeVisible();
      await tick.check();
      await page.getByRole("button", { name: "Clear selection", exact: true }).click();
      await columns(width);
      await expect(tick).toHaveCount(0);
    }
    await expect(star).toBeInViewport({ ratio: 1 });
    await expect.poll(() => viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    // The star must never end up in a second grid row, even when labels are hidden.
    const distance = await ada.evaluate((tr) => {
      const centre = (el: Element) => {
        const rect = el.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return Math.abs(centre(tr) - centre(tr.querySelector(".con-star") as Element));
    });
    expect(distance, `star at ${width}px`).toBeLessThan(2);
    if (width < 640) await expect(ada.locator(".con-chips")).toBeHidden();
    if (width <= 768) await expect(work).toBeHidden();
  }
  await expect(work).toBeVisible();
  await expect(work).toHaveText("Astronomer, Fictional Observatory");
  await expect(ada.locator(".con-chips")).toBeVisible();
  await expect(ada.locator(".con-chips")).toContainText("Family");
  const heading = page.getByRole("columnheader", { name: "Job title and organisation" });
  await expect(heading).toBeVisible();
  await expect(heading.locator(".suite-sort")).toBeVisible();
  await expect(heading.locator(".suite-sort")).toHaveText("Job title and organisation");
  await ada.press("Enter");
  await expect(page.getByRole("region", { name: "Contact details" })).toBeVisible();
  await expect(work).toBeHidden();
  await expect(star).toBeInViewport({ ratio: 1 });
  await expect.poll(() => viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test("the sidebar New contact is the filled main action in both themes", async ({ page }) => {
  await open(page);
  const sidebar = await openSidebar(page);
  const create = sidebar.getByRole("link", { name: "New contact", exact: true });
  await expect(create).toBeVisible();
  await expect(create).toHaveAttribute("data-variant", "default");
  // Axe checks text contrast while the responsive navigation surface is actually visible.
  await accessible(page);
  await create.click();
  await expect(page.getByRole("textbox", { name: "Full name", exact: true })).toBeVisible();
});

test("starring persists across navigation and reload for this WebID", async ({ page }) => {
  await open(page);
  await row(page, "Ada Fern").getByRole("button", { name: "Star Ada Fern", exact: true }).click();
  await navigation(page, /^Starred/);
  await expect(row(page, "Ada Fern")).toBeVisible();
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("1 contact");
  await page.reload();
  await expect(
    row(page, "Ada Fern").getByRole("button", { name: "Star Ada Fern", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await row(page, "Ada Fern").getByRole("button", { name: "Star Ada Fern", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No starred contacts yet", exact: true }),
  ).toBeVisible();
  await accessible(page);
});

test("delete then Undo restores a contact and its label memberships", async ({ page }) => {
  await open(page);
  await row(page, "Ada Fern").press("Enter");
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  await expect(detail.getByRole("heading", { name: "Ada Fern" })).toBeVisible();
  await expect(detail.getByRole("link", { name: "Email Ada Fern", exact: true })).toHaveAttribute(
    "href",
    "/mail/compose?to=ada.fern%40example.org",
  );
  await cardAction(page, "Delete");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("39 contacts");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row(page, "Ada Fern")).toBeVisible();
  await row(page, "Ada Fern").press("Enter");
  await expect(
    detail.getByRole("button", { name: "Remove label Family", exact: true }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Back to contacts", exact: true }).click();
  await navigation(page, /^Family/);
  await expect(row(page, "Ada Fern")).toBeVisible();
});

test("PM contacts move into the address book and the dismissible banner disappears", async ({
  page,
}) => {
  await open(page);
  const banner = page.getByRole("region", { name: "Contacts saved by another app", exact: true });
  await expect(banner).toContainText("Another app saved 2 contacts outside your address book");
  await banner.getByRole("button", { name: "Dismiss this message", exact: true }).click();
  await expect(banner).toBeHidden();
  await expect(contactCount(page)).toHaveText("40 contacts");
  await page.reload();
  await expect(banner).toContainText("Another app saved 2 contacts outside your address book");
  await banner.getByRole("button", { name: "Move them here", exact: true }).click();
  await expect(banner).toBeHidden({ timeout: 30000 });
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("42 contacts");
  await search(page, "Pax Orchard");
  await expect(row(page, "Pax Orchard")).toBeVisible();
  await page.reload();
  await expect(banner).toBeHidden();
});

// This used to show "Finish setup so other apps can find it" with a "Retry registration" button.
test("an address book that other apps can't find is listed for them without a word", async ({
  page,
}) => {
  await open(page);
  await removePrivateIndex(page);
  await expect(row(page, "Ada Fern")).toBeVisible();
  await expect
    .poll(() => savedText(page, `${DEMO_ROOT}settings/privateTypeIndex.ttl`))
    .toContain("contacts/book.ttl");
  await expect(page.getByText(/Finish setup|registration/i)).toHaveCount(0);
  await page.reload();
  await expect(row(page, "Ada Fern")).toBeVisible();
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("40 contacts");
});

test("a public profile stays a link and label edits persist", async ({ page }) => {
  await open(page);
  const external: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("bob.demo.pod")) external.push(request.url());
  });
  await row(page, "Bob Meadow").press("Enter");
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  await expect(
    detail.getByRole("link", { name: /^Open Bob Meadow's public profile/ }),
  ).toHaveAttribute("href", "https://bob.demo.pod/profile/card#me");
  expect(external).toEqual([]);
  await detail.getByRole("button", { name: "Add a label to Bob Meadow", exact: true }).click();
  // The menu stays open for further labels.
  await page.getByRole("menuitemcheckbox", { name: "Work", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(
    detail.getByRole("button", { name: "Remove label Work", exact: true }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Remove label Family", exact: true }).click();
  await expect(
    detail.getByRole("button", { name: "Remove label Family", exact: true }),
  ).toBeHidden();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.reload();
  await expect(
    detail.getByRole("button", { name: "Remove label Work", exact: true }),
  ).toBeVisible();
  await detail.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Full name", exact: true })).toBeVisible();
});

// Next 16.2 seeded a reloaded static page's plain-path router cache entry with the queried URL,
// so a later link to /contacts came back filtered. Next 16.4 keys that entry by the real search.
test("All contacts clears a reloaded search after visiting duplicates", async ({ page }) => {
  const count = page.locator(".con-list-heading").getByRole("status");
  await open(page);
  await search(page, "Ada Fern");
  await expect(count).toHaveText("1 contact matching “Ada Fern”");
  await page.reload();
  await expect(count).toHaveText("1 contact matching “Ada Fern”");
  await navigation(page, /^Merge duplicates/);
  await expect(page.getByRole("heading", { name: "Merge duplicates", exact: true })).toBeVisible();
  await navigation(page, /^All contacts/);
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(count).toHaveText("40 contacts");
  await expectNoSearch(page);
});

test("stars are kept in the address book, not only on this device", async ({ page }) => {
  await open(page);
  await row(page, "Ada Fern").getByRole("button", { name: "Star Ada Fern", exact: true }).click();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("solid-suite:contacts:starred:")) localStorage.removeItem(key);
  });
  await page.goto("/contacts/starred");
  await expect(row(page, "Ada Fern")).toBeVisible();
  // Starred has its own view, so it isn't listed among the labels too.
  await expect(page.getByRole("button", { name: "Manage Starred", exact: true })).toHaveCount(0);
});
