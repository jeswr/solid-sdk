// AUTHORED-BY GPT-6.3 Astra
import { serializeTurtle } from "@jeswr/solid-docs";
import { buildNote } from "../../src/apps/notes/lib/model/note";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { audit, capture, card, expect, folders, openNote, test } from "../fixtures/notes";
import { historySettled } from "../history";

const notes = `${DEMO_ROOT}notes/`;
const savedNote = async (name: string, title: string, body: string) => {
  const url = `${notes}${name}.ttl`;
  return {
    url,
    text: await serializeTurtle(buildNote(url, { title, body, creator: DEMO_WEBID })),
  };
};

test("a late delete after a failed archive cannot erase the note", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Itinerary", "Train at ten");
  await historySettled(page);
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod unavailable");
    const send = pod.fetch;
    let delayed: (() => Promise<Response>) | undefined;
    const intercept: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (init?.method === "DELETE" && /\/notes\/itinerary-[^/]+\.ttl$/.test(url)) {
        delayed = () => send(input, init);
        return new Response(null, { status: 504 });
      }
      const response = await send(input, init);
      if (delayed && init?.method === "DELETE" && url.includes("/notes/archive/")) {
        const late = await delayed();
        sessionStorage.setItem("delayed-delete-status", String(late.status));
      }
      return response;
    };
    Object.assign(pod, { fetch: intercept });
  });
  await card(page, "Itinerary").hover();
  await card(page, "Itinerary").getByRole("button", { name: "Archive note", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("delayed-delete-status")))
    .toBe("412");
  await page.reload();
  await expect(card(page, "Itinerary")).toHaveCount(1);
  const dialog = await openNote(page, "Itinerary");
  await expect(dialog.getByRole("textbox", { name: "Note body", exact: true })).toContainText(
    "Train at ten",
  );
});

test("clean-up keeps a recording linked while an image is being deleted", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Packing", "Waterproofs");
  const picture = `${notes}media/a.png`;
  const voice = `${notes}media/b.webm`;
  const linked = await savedNote("listen", "Listen", `<p><a href="${voice}">The forecast</a></p>`);
  await page.evaluate(
    async ({ picture, voice, linked }) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Demo pod unavailable");
      const send = pod.fetch;
      for (const [url, type, body] of [
        [picture, "image/png", "picture"],
        [voice, "audio/webm", "recording"],
      ] as const) {
        const saved = await send(url, {
          method: "PUT",
          headers: { "content-type": type, "if-none-match": "*" },
          body,
        });
        if (!saved.ok) throw new Error("Media fixture failed");
      }
      const intercept: typeof fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === picture && init?.method === "DELETE") {
          const saved = await send(linked.url, {
            method: "PUT",
            headers: { "content-type": "text/turtle", "if-none-match": "*" },
            body: linked.text,
          });
          if (!saved.ok) throw new Error("Could not save link");
        }
        const response = await send(input, init);
        if ((url === picture || url === voice) && init?.method === "HEAD")
          response.headers.set("last-modified", new Date(Date.now() - 31 * 86400000).toUTCString());
        return response;
      };
      Object.assign(pod, { fetch: intercept });
    },
    { picture, voice, linked },
  );
  await (await folders(page)).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Clean up unused images", exact: true }).click();
  const cleanup = page.getByRole("dialog", { name: "Clean up unused images", exact: true });
  await expect(cleanup.getByRole("status")).toContainText("2 unused files");
  await cleanup.getByRole("button", { name: "Delete unused files" }).click();
  await expect(cleanup.getByRole("status")).toContainText(
    "Deleted 1 file. Kept 1 file. Failed 0 files.",
  );
  expect(
    await page.evaluate(async (url) => (await window.__suiteDemoPod?.fetch(url))?.text(), voice),
  ).toBe("recording");
});

test("an old link with two possible notes lets the owner choose", async ({ page }) => {
  await page.goto("/notes");
  await page.waitForFunction(() => !!window.__suiteDemoPod);
  const files = await Promise.all([
    savedNote("archive/travel", "Last summer", "<p>Ferry</p>"),
    savedNote("archive/travel-2", "Travel", "<p>Train at ten</p>"),
    savedNote(
      "plans",
      "Plans",
      `<p>See <a data-chip="" data-chip-kind="note" data-chip-label="Travel" href="${notes}travel.ttl#it">Travel</a></p>`,
    ),
  ]);
  await page.evaluate(async (files) => {
    for (const { url, text } of files) {
      const saved = await window.__suiteDemoPod?.fetch(url, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-none-match": "*" },
        body: text,
      });
      if (!saved?.ok) throw new Error("Could not save note");
    }
  }, files);
  await page.reload();
  const dialog = await openNote(page, "Plans");
  await dialog.locator('a[data-chip-kind="note"]').click();
  await page.getByRole("link", { name: "Open Travel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Which note did you mean?" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Last summer/ })).toBeVisible();
  await audit(page, "choose-linked-note");
  await page.getByRole("link", { name: /^Travel · Archive/ }).click();
  await expect(dialog.getByRole("textbox", { name: "Note title", exact: true })).toHaveValue(
    "Travel",
  );
  await expect(dialog.getByRole("textbox", { name: "Note body", exact: true })).toContainText(
    "Train at ten",
  );
});
