// AUTHORED-BY Codex GPT-6.1-Sol
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("demo recovery checklist, and a saved plan that stays readable and applies no grants", async ({
  page,
}) => {
  await page.goto("/welcome?next=%2Fsettings%2Faccount");
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/settings\/account$/);
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections", exact: true })
    .filter({ visible: true })
    .getByRole("link", { name: "Recovery & legacy", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Recovery & legacy", exact: true })).toBeVisible();
  await expect(
    page.getByText("Your profile lists 2 sign-in providers.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Export your data", exact: true })).toHaveAttribute(
    "href",
    "/settings/export",
  );
  // The seeded plan stays readable, but no plan can be filled in: nothing would carry it out.
  const wishes = page.getByRole("region", { name: "Your saved wishes" });
  await expect(wishes).toContainText("Alex (fictional): Photos");
  await expect(wishes).toContainText("Nobody has been given access");
  await expect(page.getByLabel("Legacy contact WebID")).toHaveCount(0);
  await wishes.getByRole("button", { name: "Delete my legacy plan", exact: true }).click();
  await expect(wishes).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(wishes).toBeVisible();
  // Inspect the fixture's actual ACL bytes, proving the plan's people have no grant.
  const privateAcl = await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Expected the demo pod fixture");
    return (await pod.fetch("https://alice.demo.pod/settings/legacy-plan.ttl.acl")).text();
  });
  expect(privateAcl).not.toContain("alex.example");
  await page.reload();
  await expect(wishes).toContainText("Alex (fictional): Photos");
  const a11y = await new AxeBuilder({ page }).analyze();
  expect(a11y.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
