// AUTHORED-BY Claude Opus 5.6
// Two real accounts on the live server, and what one of them does to share something with the other.
import { type Locator, type Page, test } from "@playwright/test";
import { describePage, expect, pageErrors, type SignedIn, signedIn } from "./people";

export interface TwoPeople {
  alice: SignedIn;
  bob: SignedIn;
  /** Give Bob a role in an open share dialog, where he then appears by name. */
  shareWithBob(page: Page, dialog: Locator, role: "Viewer" | "Editor"): Promise<void>;
  /** Bob in the list of people, not the toast that names him. */
  bobIn(dialog: Locator): Locator;
  /** Bob opens a link; his account goes to another person's pod only once he agrees. */
  openAsBob(link: string, agree?: string): Promise<Page>;
}

/** Alice and Bob, signed in before the first test of a file and closed after its last. */
export function twoPeople(): TwoPeople {
  const people = {} as TwoPeople;
  test.beforeAll(async ({ browser }) => {
    // Each is kept as soon as it is there, so that one failing still closes the other.
    const arrived = await Promise.allSettled([
      signedIn(browser, "Alice").then((person) => {
        people.alice = person;
      }),
      signedIn(browser, "Bob").then((person) => {
        people.bob = person;
      }),
    ]);
    for (const result of arrived) if (result.status === "rejected") throw result.reason;
  });
  test.afterAll(async () => {
    const closed = await Promise.allSettled([people.alice?.close(), people.bob?.close()]);
    for (const result of closed) if (result.status === "rejected") throw result.reason;
  });
  // No page in a journey may throw. Refusals are not failures here: a shared link starts with one.
  // biome-ignore lint/correctness/noEmptyPattern: Playwright takes only this way to ask for the info.
  test.afterEach(async ({}, info) => {
    if (info.status !== info.expectedStatus)
      for (const person of [people.alice, people.bob])
        for (const page of person?.context.pages() ?? []) await describePage(page);
    await Promise.all(
      [people.alice, people.bob].flatMap((person) =>
        (person?.context.pages() ?? []).map((page) => page.close()),
      ),
    );
    expect(pageErrors.splice(0)).toEqual([]);
  });
  people.bobIn = (dialog) =>
    dialog
      .getByRole("region", { name: "People with access", exact: true })
      .getByRole("listitem")
      .filter({ hasText: people.bob.person.name });
  people.shareWithBob = async (page, dialog, role) => {
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(people.bob.person.webId);
    await picker.press("Enter");
    const roles = dialog.getByRole("combobox", { name: "New person's role", exact: true });
    // A dialog with one role to give has nothing to choose.
    if (!(await roles.textContent())?.includes(role)) {
      await roles.click();
      await page.getByRole("option", { name: role, exact: true }).click();
    }
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(people.bobIn(dialog).getByRole("combobox")).toContainText(role);
  };
  people.openAsBob = async (link, agree = "Open with your account") => {
    const page = await people.bob.context.newPage();
    await page.goto(link);
    await page.getByRole("button", { name: agree, exact: true }).click();
    return page;
  };
  return people;
}

/** The link a person would paste into a message, once sharing has finished saving. */
export async function copiedLink(page: Page, dialog: Locator): Promise<string> {
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  return link;
}
