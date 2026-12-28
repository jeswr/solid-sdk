// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { MailClient } from "../src/apps/mail/lib/client";
import {
  attachToDraft,
  discardDraft,
  documentOf,
  draftAttachmentPrefix,
  MAX_DRAFT_ATTACHMENTS,
  MailError,
  type SavedDraft,
  sameTriples,
} from "../src/apps/mail/lib/model";
import { cappedBlob, fileVersion, rememberUpload } from "../src/apps/mail/lib/model/draft-files";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://files.demo.pod/";
const account = "personal";
const input = { to: ["bob@example.org"], cc: [], subject: "Photos", text: "Attached." };
async function setup() {
  const pod = createDemoPod({ root });
  const client = new MailClient(pod.fetch, root, `${root}profile/card#me`, "demo");
  const saved = await client.saveDraft(account, input);
  return { pod, client, saved };
}
const file = (name: string, body = "hello", type = "text/plain") =>
  new File([body], name, { type });

describe("draft attachments", () => {
  it("invalidates the old version on pods that derive it from the draft contents, even for identical file details", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { client, pod, saved } = await setup();
      const sparse = await client.store.load(documentOf(saved.iri));
      sparse.mailbox.message(saved.iri).dateSent = undefined;
      await client.store.save(sparse);
      const first = await client.attachToDraft(
        { iri: saved.iri, etag: sparse.etag },
        file("plans.txt", "first"),
      );
      const before = await client.draft(first.iri);
      expect(before.updated.getTime()).toBe(Date.now());
      const snapshot = await client.store.load(documentOf(first.iri));
      const reader = new MailClient(pod.fetch, root);
      // A pod may legitimately return the previous validator for identical RDF.
      vi.spyOn(reader.store, "load").mockImplementation(async (...args) => {
        const current = await client.store.load(...args);
        if (sameTriples(current.mailbox, snapshot.mailbox)) current.etag = snapshot.etag;
        return current;
      });
      const empty = await client.detachFromDraft(first, before.attachments[0]?.url as string);
      const next = await client.attachToDraft(empty, file("plans.txt", "later"));
      expect((await reader.draft(next.iri)).attachments).toEqual(before.attachments);
      await expect(reader.draft(first.iri, first.etag)).rejects.toMatchObject({ code: "conflict" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not accept a cached version after a different tab has replaced the file", async () => {
    const { client, pod, saved } = await setup();
    const first = await client.attachToDraft(saved, file("agenda.txt"));
    const original = await client.draft(first.iri);
    const url = documentOf(first.iri);
    const previous = await pod.fetch(url);
    const reader = new MailClient(async (target, init) => {
      if (String(target) === url && init?.cache !== "no-store") return previous.clone();
      return pod.fetch(target, init);
    }, root);
    const empty = await client.detachFromDraft(first, original.attachments[0]?.url as string);
    await client.attachToDraft(empty, file("payroll.txt", "other"));
    await expect(reader.draft(first.iri, first.etag)).rejects.toMatchObject({ code: "conflict" });
  });

  it("uses the exact document version for each preview and refuses weak versions for export", async () => {
    const { client, saved } = await setup();
    const next = await client.attachToDraft(saved, file("notes.txt"));
    const url = documentOf(saved.iri);
    const load = client.store.load.bind(client.store);
    const original = await client.draft(saved.iri);
    for (const iri of [saved.iri, original.thread]) {
      const { messages } = await client.thread(iri);
      expect(messages[0]?.attachments[0]?.draft).toEqual(next);
    }
    let tag: string | null = 'W/"weak"';
    vi.spyOn(client.store, "load").mockImplementation(async (...args) => {
      const loaded = await load(...args);
      return loaded.url === url ? { ...loaded, etag: tag } : loaded;
    });
    await expect(client.draft(next.iri, tag)).rejects.toMatchObject({ code: "no-validator" });
    tag = null;
    const preview = (await client.thread(original.thread)).messages[0]?.attachments[0];
    expect(preview?.draft).toEqual({ iri: next.iri, etag: null });
    await expect(client.draft(next.iri, null)).rejects.toMatchObject({ code: "no-validator" });
  });

  it("attaches, lists, shows in the conversation, removes and discards files", async () => {
    const { client, pod, saved } = await setup();
    let next = await client.attachToDraft(saved, file("notes.txt"));
    next = await client.attachToDraft(next, file("bad/\u0001name", "x", "not a type"));
    const unnamed = await client.attachToDraft(next, file("", "y"));
    expect((await client.draft(saved.iri)).attachments[2]?.name).toBe("attachment");
    next = await client.detachFromDraft(
      unnamed,
      (await client.draft(saved.iri)).attachments[2]?.url as string,
    );
    const draft = await client.draft(saved.iri);
    expect(draft.etag).toBe(next.etag);
    expect(draft.attachments).toEqual([
      expect.objectContaining({ name: "notes.txt", contentType: "text/plain", size: 5 }),
      expect.objectContaining({ name: "bad name", contentType: "application/octet-stream" }),
    ]);
    const [first, second] = draft.attachments;
    expect(first?.url).toBe(
      `${root}mail/attachments/personal/draft-${saved.iri.split("draft-")[1]?.split(".ttl")[0]}-0`,
    );
    expect(await (await pod.fetch(first?.url as string)).text()).toBe("hello");
    const view = await client.thread(draft.thread);
    expect(view.messages[0]?.attachments.map((a) => a.name)).toEqual(["notes.txt", "bad name"]);

    next = await client.detachFromDraft(next, first?.url as string);
    expect((await client.draft(saved.iri)).attachments.map((a) => a.name)).toEqual(["bad name"]);
    expect((await pod.fetch(first?.url as string)).status).toBe(404);
    await expect(client.detachFromDraft(next, first?.url as string)).rejects.toThrow(MailError);
    // A re-attached file takes the freed name.
    next = await client.attachToDraft(next, file("again.txt"));
    expect((await client.draft(saved.iri)).attachments[1]?.url).toBe(first?.url);

    await client.discardDraft(next);
    expect((await pod.fetch(second?.url as string)).status).toBe(404);
    expect((await pod.fetch(first?.url as string)).status).toBe(404);
  });
  it("carries a message's files onto a forward draft, skipping one that can't be read", async () => {
    const { client, pod, saved } = await setup();
    let source = await client.attachToDraft(saved, file("notes.txt"));
    source = await client.attachToDraft(source, file("map.png", "png", "image/png"));
    const forward = await client.saveDraft(account, { ...input, subject: "Fwd: Photos" });
    const result = await client.carryAttachments(forward, saved.iri);
    expect(result).toMatchObject({ carried: 2, skipped: 0 });
    const copy = await client.draft(forward.iri);
    expect(copy.etag).toBe(result.draft.etag);
    expect(copy.attachments).toEqual([
      expect.objectContaining({ name: "notes.txt", contentType: "text/plain", size: 5 }),
      expect.objectContaining({ name: "map.png", contentType: "image/png", size: 3 }),
    ]);
    // The copies are the draft's own files: the original keeps its files.
    const original = await client.draft(saved.iri);
    expect(copy.attachments[0]?.url).not.toBe(original.attachments[0]?.url);
    expect(await (await pod.fetch(copy.attachments[1]?.url as string)).text()).toBe("png");
    // A file that is gone is skipped; the others still carry.
    await pod.fetch(original.attachments[0]?.url as string, { method: "DELETE" });
    const second = await client.saveDraft(account, input);
    const partial = await client.carryAttachments(second, saved.iri);
    expect(partial).toMatchObject({ carried: 1, skipped: 1 });
    expect((await client.draft(second.iri)).attachments.map((a) => a.name)).toEqual(["map.png"]);
    // A draft that changed elsewhere stops the copy; another account's message is refused.
    await expect(client.carryAttachments(second, saved.iri)).rejects.toMatchObject({
      code: "conflict",
    });
    const other = await client.saveDraft("work", input);
    await expect(client.carryAttachments(other, saved.iri)).rejects.toThrow("same account");
  });
  it("stops a carry the draft's change elsewhere interrupts, and says what was copied", async () => {
    const { client, saved } = await setup();
    let source = await client.attachToDraft(saved, file("notes.txt"));
    source = await client.attachToDraft(source, file("map.png", "png", "image/png"));
    source = await client.attachToDraft(source, file("more.txt"));
    const forward = await client.saveDraft(account, { ...input, subject: "Fwd: Photos" });
    // After the first file is copied, the draft is saved from somewhere else.
    const attach = client.attachToDraft.bind(client);
    let copied: SavedDraft | undefined;
    vi.spyOn(client, "attachToDraft").mockImplementation(async (draft, data) => {
      const next = await attach(draft, data);
      if (!copied) {
        copied = next;
        await client.saveDraft(account, { ...input, text: "Edited elsewhere" }, next);
      }
      return next;
    });
    const result = await client.carryAttachments(forward, saved.iri);
    // One file was copied and two were not; the version is the one that file was saved under.
    expect(result).toEqual({ draft: copied, carried: 1, skipped: 2, conflict: true });
    expect(result.draft.etag).not.toBe(forward.etag);
    const stored = await client.draft(forward.iri);
    expect(stored.attachments.map((a) => a.name)).toEqual(["notes.txt"]);
    expect(stored.text).toBe("Edited elsewhere");
  });
  it("copies only files in the account's attachment store, and none over the size limit", async () => {
    const pod = createDemoPod({ root });
    const store = `${root}mail/attachments/personal/`;
    const big = 26 * 1024 * 1024;
    const reads = new Map<string, { pulls: number; cancelled: boolean }>();
    const endless = (url: string, headers: Record<string, string> = {}) => {
      const state = { pulls: 0, cancelled: false };
      reads.set(url, state);
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            state.pulls++;
            controller.enqueue(new Uint8Array(1024 * 1024));
          },
          cancel() {
            state.cancelled = true;
          },
        }),
        { headers },
      );
    };
    const fetched: string[] = [];
    const client = new MailClient(
      async (target, init) => {
        const url = String(target);
        if ((init?.method ?? "GET") === "GET") fetched.push(url);
        if (url === `${store}declared-0`) return endless(url, { "content-length": String(big) });
        if (url === `${store}streamed-0`) return endless(url);
        if (url === `${store}empty-0`) return new Response(null);
        return pod.fetch(target, init);
      },
      root,
      `${root}profile/card#me`,
      "demo",
    );
    const saved = await client.saveDraft(account, input);
    const source = await client.attachToDraft(saved, file("notes.txt"));
    const secret = `${root}private/secret.txt`;
    await pod.fetch(secret, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "s",
    });
    // A message document can list any address as an attachment.
    const listed = [
      secret,
      `${store}../../private/secret.txt`,
      `${root}mail/attachments/work/other-0`,
      `${store}declared-0?download=1`,
      `${store}declared-0#part`,
      `${store}declared-0`,
      `${store}streamed-0`,
      `${store}empty-0`,
    ];
    const loaded = await client.store.load(saved.iri.replace("#it", ""));
    for (const url of listed) loaded.mailbox.message(saved.iri).attachments.add(url);
    await client.store.save(loaded);
    expect(source.etag).not.toBe(loaded.etag);
    const forward = await client.saveDraft(account, { ...input, subject: "Fwd: Photos" });
    fetched.length = 0;
    const result = await client.carryAttachments(forward, saved.iri);
    expect(result).toMatchObject({ carried: 2, skipped: 7 });
    const copy = await client.draft(forward.iri);
    expect(copy.attachments.map((a) => [a.name, a.size])).toEqual([
      ["notes.txt", 5],
      ["attachment", 0],
    ]);
    // Nothing outside the account's attachment store was even requested.
    expect(fetched.filter((url) => !url.startsWith(`${root}mail/personal/`))).toEqual([
      (await client.draft(saved.iri)).attachments[0]?.url,
      `${store}declared-0`,
      `${store}streamed-0`,
      `${store}empty-0`,
    ]);
    // A declared length over the limit is refused unread; an undeclared one stops at the limit.
    expect(reads.get(`${store}declared-0`)).toEqual({ pulls: 1, cancelled: true });
    expect(reads.get(`${store}streamed-0`)?.cancelled).toBe(true);
    expect(reads.get(`${store}streamed-0`)?.pulls).toBeLessThanOrEqual(27);
  });
  it("sweeps files left behind by a failed attach or removal when the draft is discarded", async () => {
    const { client, pod, saved } = await setup();
    const id = saved.iri.split("messages/")[1]?.replace(".ttl#it", "") as string;
    const name = (index: number) => `${root}mail/attachments/personal/${id}-${index}`;
    const put = (url: string) =>
      pod.fetch(url, { method: "PUT", headers: { "content-type": "text/plain" }, body: "old" });
    // Left by an earlier failed attach (0), the listed file (1), left by a failed removal (2, 3),
    // and one too far past the listed files to be this draft's leftover by the naming rule (4).
    await put(name(0));
    const next = await client.attachToDraft(saved, file("kept.txt"));
    expect((await client.draft(saved.iri)).attachments[0]?.url).toBe(name(1));
    for (const index of [2, 3, 4]) await put(name(index));
    const neighbour = `${root}mail/attachments/personal/${id}x-0`;
    await put(neighbour);
    // A leftover that still can't be deleted does not fail the discard.
    const fetch = pod.fetch;
    const flaky = new MailClient(
      async (input, init) =>
        init?.method === "DELETE" && String(input) === name(2)
          ? new Response(null, { status: 500 })
          : fetch(input, init),
      root,
      `${root}profile/card#me`,
      "demo",
    );
    await flaky.discardDraft(next);
    for (const index of [0, 1, 3]) expect((await pod.fetch(name(index))).status).toBe(404);
    expect((await pod.fetch(name(2))).status).toBe(200);
    expect((await pod.fetch(name(4))).status).toBe(200);
    expect((await pod.fetch(neighbour)).status).toBe(200);
    // A draft with no files still clears a leftover at the first names.
    const empty = await client.saveDraft(account, input);
    const emptyId = empty.iri.split("messages/")[1]?.replace(".ttl#it", "") as string;
    const first = `${root}mail/attachments/personal/${emptyId}-0`;
    await put(first);
    await client.discardDraft(empty);
    expect((await pod.fetch(first)).status).toBe(404);
  });
  it("refuses large files, too many files and stale versions", async () => {
    const { client, saved } = await setup();
    const big = file("big.bin");
    Object.defineProperty(big, "size", { value: 25 * 1024 * 1024 + 1 });
    await expect(client.attachToDraft(saved, big)).rejects.toThrow("25 MB");
    let next: SavedDraft = saved;
    for (let i = 0; i < MAX_DRAFT_ATTACHMENTS; i++)
      next = await client.attachToDraft(next, file(`f${i}.txt`));
    await expect(client.attachToDraft(next, file("one-more.txt"))).rejects.toThrow("at most");
    await expect(client.attachToDraft(saved, file("stale.txt"))).rejects.toMatchObject({
      code: "conflict",
    });
  });
  it("skips a leftover file and cleans up when the draft save fails", async () => {
    const { client, pod, saved } = await setup();
    const id = saved.iri.split("messages/")[1]?.replace(".ttl#it", "") as string;
    const leftover = `${root}mail/attachments/personal/${id}-0`;
    await pod.fetch(leftover, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "old",
    });
    const next = await client.attachToDraft(saved, file("new.txt"));
    expect((await client.draft(saved.iri)).attachments[0]?.url).toBe(
      `${root}mail/attachments/personal/${id}-1`,
    );

    const save = vi
      .spyOn(client.store, "save")
      .mockRejectedValueOnce(new MailError("conflict", 412));
    await expect(client.attachToDraft(next, file("lost.txt"))).rejects.toThrow(MailError);
    save.mockRestore();
    expect((await pod.fetch(`${root}mail/attachments/personal/${id}-2`)).status).toBe(404);

    const write = vi.spyOn(client.store, "write").mockRejectedValue(new MailError("http", 500));
    await expect(client.attachToDraft(next, file("down.txt"))).rejects.toThrow(MailError);
    write.mockRejectedValue(new MailError("conflict", 412));
    await expect(client.attachToDraft(next, file("full.txt"))).rejects.toThrow(MailError);
    write.mockRestore();
  });
  it("still fails the save when removing the stored file fails too", async () => {
    const { client, saved } = await setup();
    const remove = vi.fn().mockRejectedValue(new Error("offline"));
    const save = vi
      .spyOn(client.store, "save")
      .mockRejectedValueOnce(new MailError("conflict", 412));
    await expect(
      attachToDraft(
        client.store,
        client.root(account),
        root,
        account,
        saved,
        { name: "a.txt", contentType: "text/plain", data: new Blob(["a"]) },
        remove,
      ),
    ).rejects.toThrow(MailError);
    expect(remove).toHaveBeenCalledOnce();
    save.mockRestore();
  });
});

describe("draft attachment clean-up", () => {
  it.each([
    "missing",
    "offline",
    "unavailable",
  ])("does not try a DELETE when the file is %s", async (state) => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    if (state === "missing") await pod.fetch(url, { method: "DELETE" });
    const methods: string[] = [];
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url) {
        methods.push(init?.method ?? "GET");
        expect(init?.cache).toBe("no-store");
        if (state === "offline") throw new TypeError("Offline");
        if (state === "unavailable") return new Response(null, { status: 503 });
      }
      return pod.fetch(target, init);
    }, root);
    const removed = await tab.detachFromDraft(first, url);
    expect(methods).toEqual(["HEAD"]);
    expect(removed.leftover).toBe(state !== "missing");
    expect((await client.draft(first.iri)).attachments).toEqual([]);
  });

  it("stops when the first DELETE succeeded without a reply", async () => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    let deletes = 0;
    const tab = new MailClient(async (target, init) => {
      const response = await pod.fetch(target, init);
      if (String(target) === url && init?.method === "DELETE") {
        deletes++;
        throw new TypeError("Lost reply");
      }
      return response;
    }, root);
    const removed = await tab.detachFromDraft(first, url);
    expect(deletes).toBe(1);
    expect(removed.leftover).toBe(false);
    expect((await pod.fetch(url)).status).toBe(404);
  });

  it("does not retry against a replacement with the original file's version", async () => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    let deletes = 0;
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url && init?.method === "HEAD")
        return new Response(null, { headers: { etag: '"identical"' } });
      if (String(target) === url && init?.method === "DELETE") {
        deletes++;
        await pod.fetch(target, { method: "DELETE" });
        if (deletes === 1) {
          await client.attachToDraft(await client.draft(first.iri), file("new plans.txt"));
          throw new TypeError("Lost reply");
        }
        return new Response(null, { status: 204 });
      }
      return pod.fetch(target, init);
    }, root);
    await tab.detachFromDraft(first, url);
    expect(deletes).toBe(1);
    expect((await client.draft(first.iri)).attachments[0]?.name).toBe("new plans.txt");
    expect(await (await pod.fetch(url)).text()).toBe("hello");
  });

  it.each([1, 2])("keeps the draft editable if removal loses draft reply %i", async (lost) => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    let writes = 0;
    let deletes = 0;
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url && init?.method === "DELETE" && ++deletes === 1)
        throw new TypeError("Timeout");
      const response = await pod.fetch(target, init);
      if (String(target) === documentOf(first.iri) && init?.method === "PUT" && ++writes === lost)
        throw new TypeError("Lost reply");
      return response;
    }, root);
    const removed = await tab.detachFromDraft(first, url);
    expect(removed.etag).toBe((await client.draft(first.iri)).etag);
    await tab.saveDraft(account, { ...input, text: "Edit after removal" }, removed);
    expect((await client.draft(first.iri)).text).toBe("Edit after removal");
  });

  it("leaves the file alone when the removal can't be saved or checked", async () => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    let offline = false;
    const deletes: string[] = [];
    const tab = new MailClient(async (target, init) => {
      if (init?.method === "PUT") offline = true;
      if (init?.method === "DELETE") deletes.push(String(target));
      if (offline) throw new TypeError("Offline");
      return pod.fetch(target, init);
    }, root);
    await expect(tab.detachFromDraft(first, url)).rejects.toMatchObject({ code: "http" });
    expect(deletes).toEqual([]);
    expect((await client.draft(first.iri)).attachments[0]?.url).toBe(url);
    expect(await (await pod.fetch(url)).text()).toBe("hello");
  });

  it("keeps another tab's replacement when the first file was deleted but the reply was lost", async () => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt", "Original"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    const version = (await pod.fetch(url)).headers.get("etag");
    const deletes: (string | null)[] = [];
    const tab = new MailClient(async (target, init) => {
      const response = await pod.fetch(target, init);
      if (String(target) === url && init?.method === "DELETE") {
        deletes.push(new Headers(init.headers).get("if-match"));
        if (deletes.length === 1 && response.ok) {
          await client.attachToDraft(await client.draft(first.iri), file("plans.txt", "Updated"));
          throw new TypeError("Lost reply");
        }
      }
      return response;
    }, root);
    await tab.detachFromDraft(first, url);
    const current = await client.draft(first.iri);
    expect(current.attachments).toHaveLength(1);
    expect(await (await pod.fetch(current.attachments[0]?.url as string)).text()).toBe("Updated");
    expect(deletes).toEqual([version]);
  });

  it("keeps identical bytes safe from a timed-out DELETE that arrives after the retry", async () => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    const version = (await pod.fetch(url)).headers.get("etag") as string;
    let delayed: RequestInit | undefined;
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url && init?.method === "DELETE" && !delayed) {
        delayed = init;
        return new Response(null, { status: 504 });
      }
      return pod.fetch(target, init);
    }, root);
    const removed = await tab.detachFromDraft(first, url);
    expect(delayed).toBeDefined();
    expect(removed.leftover).toBe(false);
    expect((await pod.fetch(url)).status).toBe(404);
    // Reopen in a fresh tab on a pod that gives identical bytes the same validator.
    const next = new MailClient(pod.fetch, root);
    await next.attachToDraft(await next.draft(first.iri), file("plans.txt"));
    const snapshot = pod.snapshot();
    const contentBased = createDemoPod({
      root,
      snapshot: {
        ...snapshot,
        resources: snapshot.resources.map(([key, value]) => [
          key,
          key === url ? { ...value, etag: version } : value,
        ]),
      },
    });
    await contentBased.fetch(url, delayed);
    const current = await new MailClient(contentBased.fetch, root).draft(first.iri);
    expect(current.attachments).toHaveLength(1);
    expect(await (await contentBased.fetch(current.attachments[0]?.url as string)).text()).toBe(
      "hello",
    );
  });

  it("never deletes a different version of the binary, even before the first attempt", async () => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    const version = (await pod.fetch(url)).headers.get("etag");
    const deletes: (string | null)[] = [];
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url && init?.method === "DELETE") {
        deletes.push(new Headers(init.headers).get("if-match"));
        await pod.fetch(url, { method: "PUT", body: "Changed" });
      }
      return pod.fetch(target, init);
    }, root);
    const result = await tab.detachFromDraft(first, url);
    expect(result.leftover).toBe(true);
    expect(await (await pod.fetch(url)).text()).toBe("Changed");
    expect(deletes).toEqual([version]);
    expect((await client.draft(first.iri)).attachments).toEqual([]);
  });

  it.each([
    null,
    'W/"weak"',
    "*",
  ])("leaves the file alone without a strong version (%s)", async (etag) => {
    const { pod, client, saved } = await setup();
    const first = await client.attachToDraft(saved, file("plans.txt"));
    const url = (await client.draft(first.iri)).attachments[0]?.url as string;
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url && init?.method !== "DELETE")
        return new Response(null, { headers: etag ? { etag } : {} });
      return pod.fetch(target, init);
    }, root);
    const removed = await tab.detachFromDraft(first, url);
    expect(removed.leftover).toBe(true);
    expect(await (await pod.fetch(url)).text()).toBe("hello");
    expect((await client.draft(first.iri)).attachments).toEqual([]);
  });

  it("recovers the version and keeps the bytes if the pod saves the draft but the reply is lost", async () => {
    const { pod, client, saved } = await setup();
    const url = documentOf(saved.iri);
    let lost = false;
    const tab = new MailClient(async (input, init) => {
      const response = await pod.fetch(input, init);
      if (!lost && String(input) === url && init?.method === "PUT" && response.ok) {
        lost = true;
        throw new TypeError("Lost reply");
      }
      return response;
    }, root);
    const next = await tab.attachToDraft(saved, file("plans.txt", "My plans"));
    expect(lost).toBe(true);
    const stored = await client.draft(saved.iri);
    expect(stored.attachments).toHaveLength(1);
    expect(next.etag).toBe(stored.etag);
    expect(next.etag).not.toBe(saved.etag);
    expect(await (await pod.fetch(stored.attachments[0]?.url as string)).text()).toBe("My plans");
    await tab.saveDraft(account, { ...input, text: "More words" }, next);
    expect((await client.draft(saved.iri)).text).toBe("More words");
  });

  it.each([
    "unreachable",
    "edited",
    "still pending",
  ])("keeps an uncertain upload when the draft is %s", async (state) => {
    const { pod, client, saved } = await setup();
    const url = documentOf(saved.iri);
    let request: RequestInit | undefined;
    const tab = new MailClient(async (target, init) => {
      if (String(target) === url) {
        if (request && state === "unreachable") return new Response(null, { status: 503 });
        if (init?.method === "PUT") {
          request = init;
          if (state !== "still pending") await pod.fetch(target, init);
          if (state === "edited")
            await client.saveDraft(
              account,
              { ...input, text: "Later edit" },
              await client.draft(saved.iri),
            );
          throw new TypeError("Lost reply");
        }
      }
      return pod.fetch(target, init);
    }, root);
    await expect(tab.attachToDraft(saved, file("plans.txt", "Kept"))).rejects.toThrow(MailError);
    expect(request).toBeDefined();
    if (state === "still pending") expect((await pod.fetch(url, request)).ok).toBe(true);
    const stored = await client.draft(saved.iri);
    expect(stored.text).toBe(state === "edited" ? "Later edit" : input.text);
    expect(await (await pod.fetch(stored.attachments[0]?.url as string)).text()).toBe("Kept");
  });

  it("only cleans up a refused upload under its own file version", async () => {
    const { client, saved } = await setup();
    const remove = vi.fn(async () => undefined);
    vi.spyOn(client.store, "save").mockRejectedValueOnce(new MailError("conflict", 412));
    await expect(
      attachToDraft(
        client.store,
        client.root(account),
        root,
        account,
        saved,
        { name: "a.txt", contentType: "text/plain", data: file("a.txt") },
        remove,
      ),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("attachments/"),
      expect.any(String),
    );
  });

  it("does not let a refused body cancellation interrupt verification or size limits", async () => {
    const { client } = await setup();
    const cancel = vi.fn(() => Promise.reject(new Error("Already closed")));
    const response = (headers?: HeadersInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(3));
          },
          cancel,
        }),
        headers ? { headers } : {},
      );
    await expect(cappedBlob(response({ "content-length": "3" }), 2)).resolves.toBeUndefined();
    await expect(cappedBlob(response(), 2)).resolves.toBeUndefined();
    vi.spyOn(client.store, "fetch")
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response({ etag: '"v"' }));
    await expect(
      rememberUpload(client.store, `${root}a`, null, new Blob(["a"]), "text/plain"),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(fileVersion(client.store, `${root}a`)).resolves.toBe('"v"');
    expect(cancel).toHaveBeenCalledTimes(4);
  });

  it("reads back a CSS upload and uses its exact version for deletion", async () => {
    const { client, pod, saved } = await setup();
    const write = client.store.write.bind(client.store);
    vi.spyOn(client.store, "write").mockImplementationOnce(async (...args) => {
      await write(...args);
      return null;
    });
    const next = await client.attachToDraft(saved, file("attached.txt"));
    const url = (await client.draft(next.iri)).attachments[0]?.url as string;
    const original = (await pod.fetch(url)).headers.get("etag");
    const remove = vi.spyOn(client, "binaryFetch");
    await expect(client.discardDraft(next)).resolves.toBeUndefined();
    const deletion = remove.mock.calls.find(
      ([target, init]) => String(target) === url && init?.method === "DELETE",
    );
    expect(new Headers(deletion?.[1]?.headers).get("if-match")).toBe(original);
    expect((await pod.fetch(url)).status).toBe(404);
  });

  it.each([
    "redirect",
    "type",
    "refused",
    "short",
    "oversized",
    "different",
  ] as const)("refuses to attach a file after a mismatching read (%s)", async (condition) => {
    const { client } = await setup();
    const bytes = condition === "oversized" ? "longer" : condition === "short" ? "a" : "other";
    const read = new Response(bytes, {
      status: condition === "refused" ? 403 : 200,
      headers: {
        "content-type": condition === "type" ? "image/png" : "text/plain",
        etag: '"other"',
      },
    });
    if (condition === "redirect") Object.defineProperty(read, "url", { value: `${root}elsewhere` });
    vi.spyOn(client.store, "fetch").mockResolvedValueOnce(read);
    await expect(
      rememberUpload(client.store, `${root}a`, null, new Blob(["hello"]), "text/plain"),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("preserves an unversioned file and reports it when its draft is discarded", async () => {
    const { client, pod, saved } = await setup();
    const next = await client.attachToDraft(saved, file("mine.txt"));
    const url = (await client.draft(saved.iri)).attachments[0]?.url as string;
    const read = new Response("hello", {
      headers: { "content-type": "text/plain; charset=utf-8", etag: 'W/"weak"' },
    });
    vi.spyOn(client.store, "fetch").mockResolvedValueOnce(read);
    await rememberUpload(client.store, url, null, new Blob(["hello"]), "text/plain");
    await expect(client.discardDraft(next)).resolves.toBe("leftovers");
    expect(await (await pod.fetch(url)).text()).toBe("hello");
  });

  it("uses GET when HEAD cannot give a version, without retrying a refusal", async () => {
    const { client } = await setup();
    const read = vi.spyOn(client.store, "fetch");
    const version = () => fileVersion(client.store, `${root}a`);
    for (const status of [405, 501, 200]) {
      read
        .mockResolvedValueOnce(new Response(null, { status }))
        .mockResolvedValueOnce(new Response("bytes", { headers: { etag: '"v1"' } }));
      await expect(version()).resolves.toBe('"v1"');
    }
    const redirect = new Response(null, { headers: { etag: '"new"' } });
    Object.defineProperty(redirect, "url", { value: `${root}other` });
    read
      .mockResolvedValueOnce(redirect)
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockRejectedValueOnce(new Error("offline"));
    for (let i = 0; i < 3; i++) await expect(version()).resolves.toBeNull();
    read.mockResolvedValue(new Response(null, { headers: { etag: 'W/"weak"' } }));
    await expect(version()).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(11);
    expect((await cappedBlob(new Response(null), 2))?.size).toBe(0);
  });

  it("leaves the upload alone if the draft cannot be checked after an interrupted write", async () => {
    const { client, pod, saved } = await setup();
    vi.spyOn(client.store, "save").mockImplementationOnce(async () => {
      vi.spyOn(client.store, "load").mockRejectedValueOnce(new Error("Offline"));
      throw new MailError("http", 0);
    });
    await expect(client.attachToDraft(saved, file("mine.txt"))).rejects.toMatchObject({
      code: "http",
    });
    const url = `${draftAttachmentPrefix(client.root(account), saved.iri)}0`;
    expect(await (await pod.fetch(url)).text()).toBe("hello");
  });
  it.each([
    true,
    false,
  ])("keeps a replacement after a failed attach (PUT version %s)", async (tagged) => {
    const { client, pod, saved } = await setup();
    const url = `${draftAttachmentPrefix(client.root(account), saved.iri)}0`;
    if (!tagged) {
      const write = client.store.write.bind(client.store);
      vi.spyOn(client.store, "write").mockImplementationOnce(async (...args) => {
        await write(...args);
        return null;
      });
    }
    vi.spyOn(client.store, "save").mockImplementationOnce(async () => {
      await pod.fetch(url, {
        method: "PUT",
        headers: { "content-type": "text/plain" },
        body: "other",
      });
      throw new MailError("conflict", 412);
    });
    await expect(client.attachToDraft(saved, file("mine.txt"))).rejects.toMatchObject({
      code: "conflict",
    });
    expect(await (await pod.fetch(url)).text()).toBe("other");
  });

  it("never deletes the file listed on the pod after a lost message PUT answer", async () => {
    const { client, pod, saved } = await setup();
    const write = client.store.save.bind(client.store);
    vi.spyOn(client.store, "save").mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new MailError("http", 0);
    });
    const attached = await client.attachToDraft(saved, file("mine.txt"));
    const draft = await client.draft(saved.iri);
    expect(attached.etag).toBe(draft.etag);
    expect(await (await pod.fetch(draft.attachments[0]?.url as string)).text()).toBe("hello");
  });

  it.each([
    "before detach",
    "on retry",
    "discard",
  ])("removing a file keeps a replacement (%s)", async (when) => {
    const { client, pod, saved } = await setup();
    const next = await client.attachToDraft(saved, file("mine.txt"));
    const url = (await client.draft(saved.iri)).attachments[0]?.url as string;
    const replace = () =>
      pod.fetch(url, { method: "PUT", headers: { "content-type": "text/plain" }, body: "other" });
    const original = client.binaryFetch.bind(client);
    let first = true;
    if (when !== "on retry") await replace();
    vi.spyOn(client, "binaryFetch").mockImplementation(async (target, init) => {
      if (when === "on retry" && first && String(target) === url && init?.method === "DELETE") {
        first = false;
        await replace();
        throw new Error("Offline");
      }
      return original(target, init);
    });
    if (when === "discard") await client.discardDraft(next);
    else expect((await client.detachFromDraft(next, url)).leftover).toBe(true);
    expect(await (await pod.fetch(url)).text()).toBe("other");
  });

  it("bounds cleanup to actual attachment names even when a document lists a very high number", async () => {
    const { client, pod, saved } = await setup();
    const mailRoot = client.root(account);
    const prefix = draftAttachmentPrefix(mailRoot, saved.iri);
    const unrelated = ["400", "notes", "1?part=private", "1/extra", "01"].map(
      (suffix) => prefix + suffix,
    );
    const loaded = await client.store.load(saved.iri.split("#")[0] as string);
    for (const url of unrelated) loaded.mailbox.message(saved.iri).attachments.add(url);
    await client.store.save(loaded);
    const remove = vi.fn(async (_url: string) => {});
    await discardDraft(client.store, mailRoot, { iri: saved.iri, etag: loaded.etag }, remove);
    expect(remove.mock.calls.length).toBeLessThanOrEqual(4);
    for (const [url] of remove.mock.calls) expect(unrelated).not.toContain(url);
    expect((await pod.fetch(saved.iri.split("#")[0] as string)).status).toBe(200);
  });

  it("keeps the new version when deleting a removed file fails, retrying once", async () => {
    const { client, pod, saved } = await setup();
    const next = await client.attachToDraft(saved, file("a.txt"));
    const url = (await client.draft(saved.iri)).attachments[0]?.url as string;
    const original = pod.fetch;
    let failures = 2;
    const spy = vi.spyOn(client, "binaryFetch").mockImplementation((input, init) => {
      if (init?.method === "DELETE" && failures-- > 0) return Promise.reject(new Error("offline"));
      return original(input, init);
    });
    const removed = await client.detachFromDraft(next, url);
    expect(removed.leftover).toBe(true);
    expect(removed.etag).toBe((await client.draft(saved.iri)).etag);
    expect((await pod.fetch(url)).status).toBe(200);
    // The leftover name is skipped by the next attach; the version is usable.
    const again = await client.attachToDraft(removed, file("b.txt"));
    const files = (await client.draft(saved.iri)).attachments;
    expect(files.map((f) => f.url.at(-1))).toEqual(["1"]);
    failures = 1;
    const second = await client.detachFromDraft(again, files[0]?.url as string);
    expect(second.leftover).toBe(false);
    expect((await pod.fetch(files[0]?.url as string)).status).toBe(404);
    spy.mockRestore();
  });
  it("never deletes a listed URL outside the draft's own files", async () => {
    const { client, pod, saved } = await setup();
    const foreign = `${root}notes/keep.txt`;
    await pod.fetch(foreign, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "k",
    });
    const add = async (etag: string | null) => {
      const loaded = await client.store.load(saved.iri.split("#")[0] as string);
      expect(loaded.etag).toBe(etag);
      loaded.mailbox.findMessage(saved.iri)?.attachments.add(foreign);
      await client.store.save(loaded);
      return { iri: saved.iri, etag: loaded.etag };
    };
    const listed = await add(saved.etag);
    const detached = await client.detachFromDraft(listed, foreign);
    expect(detached.leftover).toBe(false);
    expect((await pod.fetch(foreign)).status).toBe(200);
    await client.discardDraft(await add(detached.etag));
    expect((await pod.fetch(foreign)).status).toBe(200);
    expect((await pod.fetch(saved.iri.split("#")[0] as string)).status).toBe(404);
  });
});
