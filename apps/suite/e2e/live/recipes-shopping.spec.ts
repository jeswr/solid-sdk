// AUTHORED-BY Claude Opus 5.6
// One person's shopping list on two devices, on the live server.

import { type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import {
  createPerson,
  expect,
  newContext,
  type Person,
  pageErrors,
  podTrouble,
  settled,
  signIn,
} from "./people";

/** No page in a journey may throw. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const item = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true });
async function openList(page: Page) {
  await page.goto("/recipes?view=shopping");
  await expect(page.getByRole("heading", { level: 1, name: "Shopping list" })).toBeVisible();
}
async function add(page: Page, text: string) {
  const field = page.getByRole("textbox", { name: "Add an item" });
  await field.fill(text);
  await field.press("Enter");
  await expect(item(page, text)).toBeVisible();
}

/** Do something, and wait until the pod has taken it: quick changes to the list go together. */
const saved = (page: Page, work: () => Promise<unknown>) =>
  Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().endsWith("/shopping/list.ttl") &&
        // 201 is the empty file that comes before a first list.
        response.ok() &&
        response.status() !== 201,
      { timeout: 45_000 },
    ),
    work(),
  ]);

test("two devices of one person fill and tick one new list, and both see everything", async ({
  browser,
}) => {
  // Two sign-ins and several reloads.
  test.setTimeout(240_000);
  const person: Person = await createPerson(browser, "Sam");
  const laptop = await newContext(browser);
  const phone = await newContext(browser, { width: 375 });
  try {
    const [one, two] = [await laptop.newPage(), await phone.newPage()];
    await signIn(one, person);
    await signIn(two, person);
    await openList(one);
    await openList(two);
    // Neither has a list yet: both make it at the same moment.
    await Promise.all([saved(one, () => add(one, "Milk")), saved(two, () => add(two, "Bread"))]);
    await saved(one, () => add(one, "Tea"));
    await settled(one);
    await settled(two);
    await openList(one);
    await openList(two);
    for (const page of [one, two])
      for (const text of ["Milk", "Bread", "Tea"]) await expect(item(page, text)).toBeVisible();
    await Promise.all([
      saved(one, () => item(one, "Bread").click()),
      saved(two, () => item(two, "Milk").click()),
    ]);
    await settled(one);
    await settled(two);
    await openList(one);
    await openList(two);
    for (const page of [one, two]) {
      await expect(item(page, "Bread")).toBeChecked();
      await expect(item(page, "Milk")).toBeChecked();
      await expect(item(page, "Tea")).not.toBeChecked();
    }
    // Without a connection the list still works, and catches up by itself.
    await phone.setOffline(true);
    await item(two, "Tea").click();
    await expect(item(two, "Tea")).toBeChecked();
    await saved(one, () => add(one, "Jam"));
    await saved(two, () => phone.setOffline(false));
    await expect(item(two, "Jam")).toBeVisible({ timeout: 30_000 });
    await settled(two);
    await openList(one);
    await expect(item(one, "Tea")).toBeChecked();
    await expect(item(one, "Jam")).not.toBeChecked();
    // The phone closed the page in a shop where its pod can't be reached.
    await settled(two);
    const pod = new URL(person.storage).origin;
    await podTrouble(two, ({ url }) => (url.startsWith(`${pod}/`) ? 0 : undefined));
    await openList(two);
    await expect(two.getByText(/You can go on ticking and adding things/)).toBeVisible({
      timeout: 60_000,
    });
    await expect(item(two, "Tea")).toBeChecked();
    await item(two, "Jam").click();
    await podTrouble(two);
    const notice = two.getByRole("status").filter({ hasText: "You can go on ticking" });
    await saved(two, () => notice.getByRole("button", { name: "Try again" }).click());
    await expect(two.getByText(/You can go on ticking and adding things/)).toHaveCount(0, {
      timeout: 60_000,
    });
    await settled(two);
    await openList(one);
    await expect(item(one, "Jam")).toBeChecked();
  } finally {
    await laptop.close();
    await phone.close();
  }
});
