// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { MailClient } from "../src/apps/mail/lib/client";
import {
  attachToDraft,
  MAX_DRAFT_ATTACHMENTS,
  MailError,
  type SavedDraft,
} from "../src/apps/mail/lib/model";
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
