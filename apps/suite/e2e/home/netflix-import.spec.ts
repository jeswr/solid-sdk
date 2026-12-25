// AUTHORED-BY Codex GPT-6.1-Sol

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { editSavedPod } from "../demo-storage";
import { historySettled } from "../history";

test.beforeEach(({ page }) => seedDemoSession(page));

test("Netflix imports both CSV rows into Home Media without duplicates after re-import", async ({
  page,
}) => {
  // Under the name Netflix gives it. Under any other name a title and a date are only a guess.
  const fixture = {
    name: "NetflixViewingHistory.csv",
    mimeType: "text/csv",
    buffer: await readFile(
      fileURLToPath(new URL("./fixtures/netflix-viewing-history.csv", import.meta.url)),
    ),
  };
  const titles = ["The Garden", "A Quiet Weekend"];
  const hrefs: string[] = [];
  for (let run = 0; run < 2; run++) {
    await page.goto("/connect/netflix");
    await page.getByLabel(/Drop your Netflix file here/).setInputFiles(fixture);
    await expect(
      page.getByRole("heading", {
        name: run ? "You already have all of this" : "Added 2 items to Media",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Open Media", exact: true }).click();
    await expect(page).toHaveURL("/media");
    await page.goto("/home/media");
    for (const [index, title] of titles.entries()) {
      const card = page.getByRole("listitem", { name: title, exact: true });
      await expect(card).toHaveCount(1);
      await expect(card).toBeVisible();
      const link = card.getByRole("link", { name: title, exact: true });
      const href = await link.getAttribute("href");
      expect(href).toBeTruthy();
      if (run === 0) hrefs.push(href as string);
      else expect(href).toBe(hrefs[index]);
      await card.getByRole("button", { name: `More actions for ${title}`, exact: true }).click();
      // These cards share a document: deleting either card must never delete the sibling.
      await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await historySettled(page);
    }
    expect(new Set(hrefs).size).toBe(2);
  }
  // The subject-specific links open the corresponding records from the shared document.
  for (const title of titles) {
    await page.getByRole("link", { name: title, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "More item actions", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await historySettled(page);
    await page.goto("/home/media");
  }
  // A full navigation creates a fresh session: wait for its cache before going offline.
  for (const title of titles)
    await expect(page.getByRole("listitem", { name: title, exact: true })).toBeVisible();
  // Keep the app assets available while signalling that the pod is offline.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    window.dispatchEvent(new Event("offline"));
  });
  for (const title of titles) {
    await page.getByRole("link", { name: title, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: /^Showing saved copies as of/ }),
    ).toBeVisible();
    await page.locator(".hm-item-back").click();
    for (const sibling of titles)
      await expect(page.getByRole("listitem", { name: sibling, exact: true })).toBeVisible();
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });
  await page.reload();
  for (const title of titles)
    await expect(page.getByRole("listitem", { name: title, exact: true })).toBeVisible();

  // A foreign writer can use equivalent host/port spellings for the record IRIs.
  // Arrange that stored RDF, then reopen the real demo pod and check both card menus.
  await editSavedPod(page, (snapshot) => {
    let aliased = false;
    const resources = snapshot.resources.map(([url, resource]) => {
      if (!url.endsWith("/viewing-history.ttl")) return [url, resource] as const;
      const body = new TextDecoder().decode(resource.body);
      const next = body.replaceAll("https://alice.demo.pod/", "https://ALICE.demo.pod:443/");
      aliased = body !== next;
      return [url, { ...resource, body: new TextEncoder().encode(next) }] as const;
    });
    if (!aliased) throw new Error("No record IRIs were aliased");
    return { ...snapshot, resources };
  });
  await page.reload();
  for (const title of titles) {
    const card = page.getByRole("listitem", { name: title, exact: true });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: `More actions for ${title}`, exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
});
