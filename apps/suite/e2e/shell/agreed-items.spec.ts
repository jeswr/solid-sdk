// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The demo's account can't be asked, so its list is written here as a press would write it
// (src/lib/other-pods/agreements.ts). e2e/live/trips-sharing.spec.ts goes through a real press.
const account = ["https://alice.demo.pod/profile/card#me", "https://alice.demo.pod/"];
const key = `suite.agreed-addresses.v1:${JSON.stringify(account)}`;
const item = (name: string, kind: string) => {
  const url = `https://pod.example/${kind}s/${encodeURIComponent(name)}.ttl`;
  return { url, kind, name, addresses: [url], agreed: Date.UTC(2026, 11, 24, 12) };
};

test("an item that opens with the account is listed in Settings, and can be taken back", async ({
  page,
  context,
}) => {
  await page.addInitScript(
    ({ key, list, webId, storageUrl }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      const demo = { id: "demo", kind: "demo", name: "Alice Wilder", webId, storageUrl };
      localStorage.setItem(
        "suite.accounts.v1",
        JSON.stringify({ activeId: demo.id, accounts: [demo] }),
      );
      localStorage.setItem(key, list);
    },
    {
      key,
      list: JSON.stringify([item("Island walk", "trip"), item("Leek soup", "recipe")]),
      webId: account[0] as string,
      storageUrl: account[1] as string,
    },
  );
  await page.goto("/settings/account");
  const section = page.getByRole("region", { name: "Items you open with your account" });
  await expect(section.getByRole("listitem")).toHaveCount(2);
  await expect(section.getByRole("listitem").first()).toContainText(
    "Island walk · trip at pod.example",
  );
  const other = await context.newPage();
  await other.goto("/settings/account");
  const there = other.getByRole("region", { name: "Items you open with your account" });
  await expect(there.getByRole("listitem")).toHaveCount(2);

  const again = section.getByRole("button", {
    name: "Ask again before opening Island walk at pod.example",
  });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("listitem")).toHaveCount(1);
  await expect(section.getByRole("status")).toHaveText(
    "You'll be asked before Island walk opens with your account.",
  );
  await expect(section.getByRole("heading")).toBeFocused();
  await expect(there.getByRole("listitem")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page })
    .include('section[aria-labelledby="settings-agreed"]')
    .analyze();
  expect(violations).toEqual([]);

  await page.reload();
  await expect(section.getByRole("listitem")).toHaveCount(1);
  await section.getByRole("button", { name: /^Ask again before opening Leek soup/ }).click();
  await expect(there).toHaveCount(0);
});
