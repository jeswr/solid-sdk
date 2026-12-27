// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// What this device keeps for another storage, and what it does while the pod gives no answer.
import type { Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { audit, capture, card, expect, folders, navigate, test } from "../fixtures/notes";
import { historySettled } from "../history";

const OTHER = "https://previous-storage.example/";
/** A note that waits on this device, as Notes keeps it while there is no connection. */
const keep = (page: Page, id: string, title: string, podRoot?: string) =>
  page.addInitScript(
    ([key, value, once]) => {
      if (sessionStorage.getItem(once)) return;
      sessionStorage.setItem(once, "1");
      localStorage.setItem(key, value);
    },
    [
      `suite.notes.capture-queue.v1\u0000${DEMO_WEBID}\u0000${id}`,
      JSON.stringify({
        version: 1,
        id,
        webId: DEMO_WEBID,
        ...(podRoot ? { podRoot } : {}),
        input: { title, body: "<p>Written offline</p>", labels: [] },
        pinned: false,
        colour: "default",
        queuedAt: "2026-12-24T10:00:00.000Z",
      }),
      `seeded-${id}`,
    ] as const,
  );

test("a note for another storage waits, and is saved here or discarded only when asked", async ({
  page,
}) => {
  await keep(page, "aaaaaaaa-1", "For my other storage", OTHER);
  await keep(page, "bbbbbbbb-2", "From an older version");
  await keep(page, "cccccccc-3", "For this storage", DEMO_ROOT);
  await page.goto("/notes");
  const waiting = page.getByRole("region", { name: "Kept for another storage", exact: true });
  await expect(waiting).toContainText("2 items are kept on this device and not saved here.");
  await expect(waiting).toContainText(OTHER);
  // The one for this storage is sent; it used to be all three.
  await expect(card(page, "For this storage")).toHaveAttribute("aria-busy", "false");
  await expect(card(page, "For my other storage")).toHaveCount(0);
  await audit(page, "waiting-elsewhere");
  await waiting.getByRole("button", { name: "Save here: From an older version" }).click();
  await expect(card(page, "From an older version")).toHaveAttribute("aria-busy", "false");
  await expect(waiting).toContainText("1 item is kept");
  await page.reload();
  await expect(card(page, "From an older version")).toContainText("Written offline");
  await expect(card(page, "For my other storage")).toHaveCount(0);
  await waiting.getByRole("button", { name: "Discard For my other storage" }).click();
  const question = page.getByRole("dialog", { name: "Discard", exact: true });
  await expect(question).toContainText("is only on this device");
  await expect(question).toContainText("This can't be undone.");
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(question).toBeHidden();
  await historySettled(page);
  await expect(waiting).toBeVisible();
  await waiting.getByRole("button", { name: "Discard For my other storage" }).click();
  await question.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(question).toBeHidden();
  await expect(waiting).toHaveCount(0);
  // The phone shell takes the closed dialog out of history asynchronously.
  await historySettled(page);
  await page.reload();
  await expect(card(page, "From an older version")).toBeVisible();
  await expect(card(page, "For my other storage")).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
});

test("text being written for another storage does not fill the box or save itself here", async ({
  page,
}) => {
  await page.addInitScript(
    ([webId, podRoot]) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem(
        "notes-capture-draft:closed",
        JSON.stringify({
          webId,
          podRoot,
          title: "Half written",
          body: "",
          labels: [],
          pinned: false,
          colour: "default",
          tabId: "closed",
        }),
      );
    },
    [DEMO_WEBID, OTHER] as const,
  );
  await page.goto("/notes");
  const waiting = page.getByRole("region", { name: "Kept for another storage", exact: true });
  await expect(waiting).toContainText("Half written");
  await expect(page.getByRole("textbox", { name: "Note title", exact: true })).toHaveCount(0);
  // Leaving Notes used to save whatever the box held.
  await page.goto("/notes/archive");
  await page.goto("/notes");
  await expect(waiting).toContainText("Half written");
  await expect(card(page, "Half written")).toHaveCount(0);
});

// Opening the box moves this tab's draft to a key of its own, which the list used to miss.
test("this tab's draft for another storage is saved here once and discarded at the first press", async ({
  page,
}) => {
  await page.goto("/notes/archive");
  const waiting = page.getByRole("region", { name: "Kept for another storage", exact: true });
  /** The page closed while this very tab was writing for the storage it had open then. */
  const wasWriting = async (title: string) => {
    // Notes gives the tab its id once the app itself has started.
    await page.waitForFunction(() => sessionStorage.getItem("suite.notes.tab-id"));
    await page.evaluate(
      ([webId, podRoot, title]) => {
        const tabId = sessionStorage.getItem("suite.notes.tab-id");
        if (!tabId) throw new Error("This tab has no id yet");
        const draft = { webId, podRoot, title, body: "", labels: [], pinned: false, tabId };
        localStorage.setItem(
          `notes-capture-draft:${tabId}`,
          JSON.stringify({ ...draft, colour: "default" }),
        );
      },
      [DEMO_WEBID, OTHER, title] as const,
    );
    await page.reload();
    await expect(waiting).toContainText(title);
    await navigate(page, "Notes");
    await expect(page.getByRole("textbox", { name: "Take a note", exact: true })).toBeVisible();
  };
  await wasWriting("Written elsewhere");
  await waiting.getByRole("button", { name: "Save here: Written elsewhere" }).click();
  await expect(card(page, "Written elsewhere")).toHaveAttribute("aria-busy", "false");
  await expect(waiting).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Written elsewhere")).toHaveCount(1);
  await expect(waiting).toHaveCount(0);

  await navigate(page, "Archive");
  await wasWriting("Not wanted");
  await waiting.getByRole("button", { name: "Discard Not wanted" }).click();
  const question = page.getByRole("dialog", { name: "Discard", exact: true });
  await expect(question).toContainText("This can't be undone.");
  await question.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(question).toBeHidden();
  await expect(waiting).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  await expect(card(page, "Written elsewhere")).toHaveCount(1);
  await expect(card(page, "Not wanted")).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
});

test("a full Takeout gives its Keep notes without the photos beside them", async ({ page }) => {
  await page.goto("/notes");
  await (await folders(page)).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import from Keep", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Google Keep", exact: true });
  const blank = new Uint8Array(30 * 1024 * 1024);
  // 600 MB once unpacked, which the import used to hold all at once.
  const photos = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [`Takeout/Google Photos/${index}.jpg`, blank]),
  );
  const note = { textContent: "From Keep", title: "Kept", isTrashed: false, isArchived: false };
  await dialog.getByLabel("Takeout ZIP or note files").setInputFiles({
    name: "takeout.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipSync({ ...photos, "Takeout/Keep/Kept.json": strToU8(JSON.stringify(note)) }),
    ),
  });
  await expect(dialog).toContainText("1 note ready to import.");
  await expect(dialog).not.toContainText("will be ignored");
  // The same pictures in the Keep folder are more than the page can hold, and it says so.
  await dialog.getByRole("button", { name: "Choose other files", exact: true }).click();
  await dialog.getByLabel("Takeout ZIP or note files").setInputFiles({
    name: "takeout.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipSync(
        Object.fromEntries(
          Object.entries(photos).map(([path, bytes]) => [
            path.replace("Google Photos", "Keep"),
            bytes,
          ]),
        ),
      ),
    ),
  });
  // Half a gigabyte is unpacked before the limit is met, with "Reading your notes…" shown.
  await expect(page.getByText("There is too much in that ZIP to read at once.")).toBeVisible({
    timeout: 30_000,
  });
});

test("the lists are read again until they answer, long after the connection came back", async ({
  page,
}) => {
  // A pod that gives no answer although the browser is online.
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set: (value: NonNullable<typeof pod>) => {
        const answer = value.fetch;
        const fetch: typeof answer = async (input, init) => {
          if (sessionStorage.getItem("pod-is-down")) throw new TypeError("Failed to fetch");
          return answer(input, init);
        };
        pod = Object.assign(value, { fetch });
      },
    });
  });
  await page.goto("/notes");
  await capture(page, "Packing list", "Socks");
  await page.evaluate(() => sessionStorage.setItem("pod-is-down", "1"));
  await page.reload();
  const copy = page.getByText("Showing the copy saved on this device");
  await expect(copy).toBeVisible();
  // Past the two attempts Notes used to make. The copy stays on the screen between attempts.
  for (let second = 0; second < 5; second++) {
    await page.waitForTimeout(1000);
    await expect(copy).toBeVisible({ timeout: 1 });
    await expect(card(page, "Packing list")).toBeVisible({ timeout: 1 });
  }
  await page.evaluate(() => sessionStorage.removeItem("pod-is-down"));
  await expect(copy).toHaveCount(0, { timeout: 15_000 });
  await expect(card(page, "Packing list")).toBeVisible();
});

test("words that someone else's note refused are not lost once its editor is closed", async ({
  page,
}) => {
  // They stayed on this device, and nothing in Notes said so or let anyone at them.
  const url = "https://bea.example/notes/shop.ttl";
  await page.addInitScript(
    ([webId, note]) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem(
        `suite.notes.opened.v1:${webId}`,
        JSON.stringify([{ url: note, title: "Shop", opened: 1 }]),
      );
      localStorage.setItem(
        `suite.notes.pending-drafts.${webId}:${note}:closed-tab`,
        JSON.stringify({
          version: 3,
          webId,
          tabId: "closed-tab",
          updatedAt: 1,
          revision: "one",
          snapshot: {
            note: {
              url: note,
              title: "Shop",
              body: "<p>Milk</p>",
              labels: [],
              format: "text/html",
              location: "active",
              revisions: [],
              etag: '"1"',
              readOnly: true,
            },
            draft: { title: "Shop", body: "<p>Milk and honey</p>", labels: [] },
            status: "read-only",
          },
        }),
      );
    },
    [DEMO_WEBID, url] as const,
  );
  await page.goto("/notes");
  const waiting = page.getByRole("region", { name: "Kept for another storage", exact: true });
  await expect(waiting).toContainText("can't be saved in someone else's note any more");
  await expect(waiting).toContainText("Shop");
  await page.screenshot({ path: test.info().outputPath("refused.png") });
  await audit(page, "refused-words");
  await waiting.getByRole("button", { name: "Save here: Shop", exact: true }).click();
  await expect(card(page, "Shop")).toContainText("Milk and honey");
  await expect(waiting).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Shop")).toContainText("Milk and honey");
  await expect(waiting).toHaveCount(0);
});
