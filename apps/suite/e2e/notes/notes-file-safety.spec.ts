// AUTHORED-BY GPT-6.3 Astra
import { fileURLToPath } from "node:url";
import { serializeTurtle } from "@jeswr/solid-docs";
import { buildNote } from "../../src/apps/notes/lib/model/note";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import {
  audit,
  capture,
  card,
  expect,
  folders,
  openNote,
  searchBox,
  test,
} from "../fixtures/notes";
import { historySettled } from "../history";

const notes = `${DEMO_ROOT}notes/`;
const savedNote = async (name: string, title: string, body: string) => {
  const url = `${notes}${name}.ttl`;
  return {
    url,
    text: await serializeTurtle(buildNote(url, { title, body, creator: DEMO_WEBID })),
  };
};

test("a paste in the closed box keeps instructions between the lists", async ({ page }) => {
  await page.goto("/notes");
  const box = page.getByRole("textbox", { name: "Take a note", exact: true });
  await box.focus();
  const text = "Errands\n[ ] Bread\nBefore the school run\n[ ] Uniform\nAfter lunch";
  await box.evaluate((input, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
  const field = page.getByRole("textbox", { name: "Note text", exact: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(text);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Errands")).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  const dialog = await openNote(page, "Errands");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await expect(body.getByRole("checkbox")).toHaveCount(2);
  await expect(body).toHaveText(
    /Bread[\s\S]*Before the school run[\s\S]*Uniform[\s\S]*After lunch/,
  );
});

test("a full device and a refused save leave the latest words in the box", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Note text", exact: true });
  await field.fill("Travelling");
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some(
          (key) =>
            key.startsWith("notes-capture-draft:") &&
            localStorage.getItem(key)?.includes("Travelling"),
        ),
      ),
    )
    .toBe(true);
  await page.evaluate((folder) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod unavailable");
    const send = pod.fetch;
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("notes-capture-draft:"))
        throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
    const refuseOnce: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(`${folder}travelling-`) && init?.method === "PUT") {
        Object.assign(pod, { fetch: send });
        return Promise.resolve(new Response(null, { status: 403 }));
      }
      return send(input, init);
    };
    Object.assign(pod, { fetch: refuseOnce });
  }, notes);
  await field.fill("Travelling\nPlatform seven");
  await expect(page.getByText(/Keep this tab open/).first()).toBeVisible();
  const close = page.getByRole("button", { name: "Close", exact: true });
  await close.click();
  await expect(page.locator(".notes-capture")).toContainText("You don't have access");
  await expect(field).toHaveValue("Travelling\nPlatform seven");
  await close.click();
  await expect(card(page, "Travelling")).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  await expect(card(page, "Travelling")).toContainText("Platform seven");
  await expect(field).toHaveCount(0);
});

test("a long title can be kept in full above the original note", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Flowers", "Water every evening");
  const dialog = await openNote(page, "Flowers");
  const title = `${"🌷".repeat(100)} <red and white>`;
  const input = dialog.getByRole("textbox", { name: "Note title", exact: true });
  await input.fill(title);
  const keep = dialog.getByRole("button", { name: "Keep full title in note" });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(input).toHaveValue(`${"🌷".repeat(99)}…`);
  await expect(dialog.getByRole("status").first()).toHaveText("Saved");
  await historySettled(page);
  await page.reload();
  await expect(
    dialog.getByRole("textbox", { name: "Note body", exact: true }).locator("p"),
  ).toHaveText([title, "Water every evening"]);
});

test("Retry finishes restoring the reminder after Undo", async ({ page }) => {
  const title = "Water the plants";
  await page.goto("/notes");
  await capture(page, title, "Check the pots");
  const plants = card(page, title);
  const dialog = await openNote(page, title);
  await dialog.getByRole("button", { name: "Remind me", exact: true }).click();
  await page.getByRole("button", { name: /^Tomorrow morning/ }).click();
  await expect(dialog.locator("time")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(plants).toHaveCount(0);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await page.evaluate((notes) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod unavailable");
    const send = pod.fetch;
    const once: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (
        url.startsWith(`${notes}water-the-plants-`) &&
        init?.method === "PUT" &&
        new Headers(init.headers).has("if-match")
      ) {
        Object.assign(pod, { fetch: send });
        return Promise.resolve(new Response(null, { status: 403 }));
      }
      return send(input, init);
    };
    Object.assign(pod, { fetch: once });
  }, notes);
  await undo.click();
  await expect(page.getByText("You don't have access.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(plants.locator("time")).toBeVisible();
  await expect(plants).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  await expect(plants.locator("time")).toBeVisible();
});

test("a new capture goes straight to a create-only write", async ({ page }) => {
  await page.goto("/notes");
  // Let the one-time creation of the folders and its change notifications finish first.
  await capture(page, "Travel", "Thursday");
  await historySettled(page);
  await page.reload();
  await expect(card(page, "Travel")).toBeVisible();
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Ferry ticket");
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Sail at five");
  await page.evaluate((notes) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod unavailable");
    const send = pod.fetch;
    const folders = [notes, `${notes}archive/`, `${notes}.trash/`];
    let reads = 0;
    const intercept: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && folders.includes(url)) reads++;
      if (method === "PUT" && url.startsWith(`${notes}ferry-ticket-`)) {
        sessionStorage.setItem("capture-reads", String(reads));
        sessionStorage.setItem(
          "capture-condition",
          new Headers(init?.headers).get("if-none-match") ?? "",
        );
        Object.assign(pod, { fetch: send });
      }
      return send(input, init);
    };
    Object.assign(pod, { fetch: intercept });
  }, notes);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Ferry ticket")).toHaveAttribute("aria-busy", "false");
  expect(await page.evaluate(() => sessionStorage.getItem("capture-reads"))).toBe("0");
  expect(await page.evaluate(() => sessionStorage.getItem("capture-condition"))).toBe("*");
  await historySettled(page);
  await page.reload();
  await expect(card(page, "Ferry ticket")).toContainText("Sail at five");
});

test("a replay keeps the edited note moved during its write", async ({ page }) => {
  const id = "3f2a9c1e-7b4d-4e2a-9f00-1234567890ab";
  const active = `${notes}crossing-3f2a9c1e7b4d.ttl`;
  const archived = `${notes}archive/crossing-3f2a9c1e7b4d-2.ttl`;
  await page.goto("/notes");
  await expect(page.getByRole("textbox", { name: "Take a note", exact: true })).toBeVisible();
  await page.evaluate(
    ({ id, webId, podRoot }) => {
      localStorage.setItem(
        "notes-capture-draft:closed",
        JSON.stringify({
          webId,
          podRoot,
          tabId: "closed",
          updatedAt: Date.now() - 60_000,
          title: "Crossing",
          body: "At eleven",
          labels: [],
          pinned: false,
          colour: "default",
          noteId: id,
          maybeSaved: true,
        }),
      );
    },
    { id, webId: DEMO_WEBID, podRoot: DEMO_ROOT },
  );
  await page.reload();
  const retry = page.getByRole("button", { name: "Save anyway", exact: true });
  await expect(retry).toBeEnabled();
  const moved = await serializeTurtle(
    buildNote(archived, {
      title: "New crossing",
      body: "<p>At midday</p>",
      instanceId: id,
      creator: DEMO_WEBID,
      now: new Date(Date.now() - 60_000),
    }),
  );
  await page.evaluate(
    ({ active, destination, moved }) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Demo pod unavailable");
      const send = pod.fetch;
      let version: string | null = null;
      const intercept: typeof fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === active && init?.method === "PUT") {
          const stored = await send(destination, {
            method: "PUT",
            headers: { "content-type": "text/turtle", "if-none-match": "*" },
            body: moved,
          });
          if (!stored.ok) throw new Error("Could not move note");
          const result = await send(input, init);
          version = result.headers.get("etag");
          return result;
        }
        if (url === active && init?.method === "DELETE") {
          if (!version || version !== new Headers(init.headers).get("if-match"))
            throw new Error("Missing the exact version of the replay");
          const result = await send(input, init);
          if (result.ok) sessionStorage.setItem("replay-retracted", "yes");
          return result;
        }
        return send(input, init);
      };
      Object.assign(pod, { fetch: intercept });
    },
    { active, destination: archived, moved },
  );
  await retry.click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("replay-retracted")))
    .toBe("yes");
  await expect(retry).toHaveCount(0);
  await expect(card(page, "Crossing")).toHaveCount(0);
  await page.goto("/notes/archive");
  await expect(card(page, "New crossing")).toContainText("At midday");
  expect(await page.evaluate((url) => window.__suiteDemoPod?.has(url), active)).toBe(false);
});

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

test("search shows and opens the picture described in the note", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Seaside");
  await page
    .getByRole("textbox", { name: "Note text", exact: true })
    .fill("A long walk\n".repeat(65));
  const chooser = page.getByLabel("Choose images", { exact: true });
  const file = fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url));
  await chooser.setInputFiles(file);
  await page.getByRole("textbox", { name: "Description of image 1" }).fill("Puffins");
  await chooser.setInputFiles(file);
  await page.getByRole("textbox", { name: "Description of image 2" }).fill("The lighthouse");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const walk = card(page, "Seaside");
  await expect(walk).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  await expect(walk.getByRole("img", { name: "Puffins" })).toBeVisible();
  const search = await searchBox(page);
  await search.fill("lighthouse");
  await search.press("Enter");
  await expect(walk.locator("mark")).toHaveText("lighthouse");
  await expect(walk.getByRole("img", { name: "The lighthouse" })).toBeVisible();
  const dialog = await openNote(page, "Seaside");
  await expect(dialog.getByRole("img", { name: "The lighthouse" })).toBeInViewport();
});

test("a discarded upload expires after 30 days and the saved picture stays", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Kent garden");
  const images = () =>
    page.evaluate(
      () =>
        window.__suiteDemoPod
          ?.snapshot()
          .resources.map(([url]) => url)
          .filter((url) => url.includes("/notes/media/")) ?? [],
    );
  const before = await images();
  const chooser = page.getByLabel("Choose images", { exact: true });
  const file = fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url));
  await chooser.setInputFiles(file);
  await page.getByRole("button", { name: "Remove image 1", exact: true }).click();
  const removed = (await images()).filter((url) => !before.includes(url));
  expect(removed).toHaveLength(1);
  await chooser.setInputFiles(file);
  await page.getByRole("textbox", { name: "Description of image 1" }).fill("Fruit trees");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Kent garden")).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  await expect(card(page, "Kent garden").getByRole("img", { name: "Fruit trees" })).toBeVisible();
  const all = await images();
  expect(all).toHaveLength(before.length + 2);
  expect(all).toContain(removed[0]);
  await page.clock.setFixedTime(new Date(Date.now() + 31 * 86_400_000));
  await page.reload();
  await expect(card(page, "Kent garden").getByRole("img", { name: "Fruit trees" })).toBeVisible();
  await expect.poll(images).toEqual(all.filter((url) => !removed.includes(url)));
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
