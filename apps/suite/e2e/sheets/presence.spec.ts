// AUTHORED-BY Claude Opus 5.6
// Who else has a spreadsheet open. Two windows of one browser meet without a server's help, which
// is what a demo pod has; the same component meets other devices through a server's relay.
import { expect, type Page } from "@playwright/test";
import { accessible, chooseFrom, test, waitForEngine } from "./fixtures";

const select = async (page: Page, range: string) => {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill(range);
  await name.press("Enter");
};
const marks = (page: Page) => page.locator("[data-person]");

test("shows who else has the spreadsheet open and the cells they are on", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await expect(page).toHaveURL(/workbook=|\/sheets\/(?!new)/);
  const people = page.getByRole("list", { name: /1 person|1 collaborator/i });
  await expect(marks(page)).toHaveCount(0);
  await expect(people).toHaveCount(0);

  const grid = page.getByRole("region", { name: "Spreadsheet grid" });
  const before = await grid.boundingBox();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await waitForEngine(other);
  await expect(marks(page)).toHaveAttribute("data-cells", "A1");
  // Somebody arriving moves nothing: on a phone the header once grew a line for them.
  expect(await grid.boundingBox()).toEqual(before);
  if (info.project.name.startsWith("375")) {
    // Phones have no name box: the avatar and the first cell are enough to see that it works.
    await accessible(page, info, "presence");
    return;
  }
  await select(other, "B4:C5");
  await expect(marks(page)).toHaveAttribute("data-cells", "B4:C5");
  await expect(marks(page)).toBeVisible();
  // A row above their cells moves them along, on this screen, at once.
  await select(page, "A1");
  await chooseFrom(page, "Insert", "Row above");
  await expect(marks(page)).toHaveAttribute("data-cells", "B5:C6");
  await accessible(page, info, "presence");
  // On another sheet they are still here, but not on these cells.
  await other.getByRole("button", { name: "Add sheet", exact: true }).click();
  await expect(marks(page)).toHaveCount(0);
  await expect(page.locator(".suite-presence")).toBeVisible();
  await other.close();
  await expect(page.locator(".suite-presence")).toHaveCount(0);
});
