// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { parseRecipients } from "../src/apps/mail/components/compose";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import {
  createDraft,
  discardDraft,
  draftAttachmentPrefix,
  draftFields,
  isAppDraft,
  MailboxDataset,
  readDraft,
  updateDraft,
} from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://alice.demo.pod/";
const me = `${root}profile/card#me`;
const account = "personal";
function setup(wrap?: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch) {
  const pod = createDemoPod({ root });
  const client = new MailClient(wrap ? wrap(pod.fetch) : pod.fetch, root, me);
  const mailRoot = client.root(account);
  return { pod, client, mailRoot, drafts: folderIriFromKey(mailRoot, "drafts") };
}
const ID = "0b5c6c4e-1d2f-4a3b-8c9d-0e1f2a3b4c5d";
const input = { to: ["bob@example.org"], cc: [], subject: "Plans", text: "See you Saturday." };

/** Two names a previous failed attachment left behind, with known versions. */
async function leftovers(client: MailClient, iri: string) {
  const prefix = draftAttachmentPrefix(client.root(account), iri);
  return Promise.all(
    [0, 1].map((index) =>
      client.store.write(`${prefix}${index}`, "file", "text/plain", null, false),
    ),
  );
}

describe("mail drafts", () => {
  it("parses comma, semicolon and newline separated recipients, keeping bracketed addresses", () => {
    expect(
      parseRecipients(" Bob <bob@example.org>, carol@example.net;\n\n dan@example.com "),
    ).toEqual(["bob@example.org", "carol@example.net", "dan@example.com"]);
    expect(parseRecipients("")).toEqual([]);
  });
  it("validates and normalises fields without accepting malformed addresses", () => {
    expect(
      draftFields({
        to: [" bob@example.org ", "bob@example.org", ""],
        cc: ["carol@example.net"],
        subject: "Line\r\nbreak",
        text: "Body",
      }),
    ).toEqual({
      to: ["bob@example.org"],
      cc: ["carol@example.net"],
      bcc: [],
      subject: "Line break",
      text: "Body",
    });
    expect(() => draftFields({ ...input, to: ["not an address"] })).toThrow(/Not an email/);
    expect(() => draftFields({ ...input, to: [`${"a".repeat(250)}@example.org`] })).toThrow(
      /Not an email/,
    );
    expect(() => draftFields({ ...input, cc: "x" as never })).toThrow(/Too many/);
    expect(() =>
      draftFields({ ...input, to: Array.from({ length: 101 }, (_, i) => `p${i}@example.org`) }),
    ).toThrow(/Too many/);
    expect(() => draftFields({ ...input, subject: "s".repeat(999) })).toThrow(/Subject/);
    expect(() => draftFields({ ...input, text: "t".repeat(1024 * 1024 + 1) })).toThrow(/Message/);
  });

  it("saves, lists, reads, edits and discards a draft through the client", async () => {
    const { client, pod, drafts } = setup();
    const first = await client.saveDraft(account, input);
    const iri = first.iri;
    expect(iri).toMatch(/\/mail\/personal\/messages\/draft-[\da-f-]{36}\.ttl#it$/);
    expect(first.etag).toEqual(expect.any(String));
    const folders = await client.folders(account);
    expect(folders.find((folder) => folder.key === "drafts")).toMatchObject({
      title: "Drafts",
      total: 1,
      unread: 0,
    });
    const page = await client.threads(account, drafts);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ subject: "Plans", unread: false });
    const view = await client.thread(page.items[0]?.iri as string);
    expect(view.messages[0]).toMatchObject({
      draft: true,
      subject: "Plans",
      to: ["bob@example.org"],
    });
    const read = await client.draft(iri);
    expect(read).toMatchObject({ ...input, iri, thread: page.items[0]?.iri, etag: first.etag });
    const second = await client.saveDraft(
      account,
      { ...input, subject: "", cc: ["carol@example.net"] },
      read,
    );
    expect(second.etag).not.toBe(first.etag);
    const edited = await client.draft(iri);
    expect(edited).toMatchObject({ subject: "", cc: ["carol@example.net"] });
    expect((await client.thread(edited.thread)).subject).toBe("(No subject)");
    // A save or discard from a stale tab never overwrites the newer version.
    await expect(client.saveDraft(account, input, first)).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(client.discardDraft(first)).rejects.toMatchObject({ code: "conflict" });
    // A second draft gets its own documents.
    const other = await client.saveDraft(account, { ...input, subject: "Second" });
    expect((await client.threads(account, drafts)).total).toBe(2);
    await client.discardDraft(second);
    expect((await client.threads(account, drafts)).items.map((row) => row.subject)).toEqual([
      "Second",
    ]);
    expect(pod.snapshot().resources.some(([url]) => url === iri.split("#")[0])).toBe(false);
    await expect(client.draft(iri)).rejects.toMatchObject({ code: "not-found" });
    await expect(client.saveDraft("work", input, other)).rejects.toThrow(/same account/);
    // A link to something that is not mail fails as a rejected promise, not a throw.
    await expect(client.draft("https://elsewhere.example/x.ttl#it")).rejects.toThrow();
  });

  it("only treats this app's own drafts under Drafts as editable", async () => {
    const { client, mailRoot } = setup();
    const saved = await client.saveDraft(account, input);
    // Moving the message out of Drafts (as sending would) makes it read-only here.
    await client.label(saved.iri, folderIriFromKey(mailRoot, "drafts"), false);
    await expect(client.draft(saved.iri)).rejects.toMatchObject({ code: "not-found" });
    await expect(client.saveDraft(account, input, saved)).rejects.toMatchObject({
      code: "not-found",
    });
    await expect(client.discardDraft(saved)).rejects.toMatchObject({ code: "not-found" });
    for (const bad of [
      `${mailRoot}messages/imported.ttl#it`,
      `${mailRoot}messages/draft-x.ttl#it`,
      `${mailRoot}messages/draft-${ID}.ttl`,
    ])
      await expect(client.draft(bad)).rejects.toMatchObject({ code: "not-found" });
    expect(isAppDraft(mailRoot, `${mailRoot}threads/draft-${ID}.ttl#it`, "threads")).toBe(true);
    expect(isAppDraft(mailRoot, `${mailRoot}threads/draft-${ID}.ttl#it`)).toBe(false);
    await expect(
      createDraft(client.store, mailRoot, me, input, { id: "../x" }, new Date()),
    ).rejects.toThrow(/Invalid draft/);
  });

  it("finishes one draft when a failed first save is repeated, whatever failed", async () => {
    let fail: (url: string, method: string) => boolean = () => false;
    let lost = false;
    const { client, mailRoot, drafts } = setup((fetch) => async (url, init) => {
      const method = init?.method ?? "GET";
      if (!fail(String(url), method)) return fetch(url, init);
      if (lost) await fetch(url, init);
      throw new TypeError("Failed to fetch");
    });
    const documents = async (kind: string) =>
      (await client.store.list(`${mailRoot}${kind}/`)).length;
    const creation = { id: ID };
    const save = (subject: string) =>
      client.saveDraft(account, { ...input, subject }, undefined, creation);
    // The answer to the message's own write is lost, then its thread fails, then the folder.
    lost = true;
    fail = (url, method) => method === "PUT" && url.includes("/messages/");
    await expect(save("One")).rejects.toMatchObject({ code: "http" });
    lost = false;
    fail = (url, method) => method === "PUT" && url.includes("/threads/");
    await expect(save("Two")).rejects.toMatchObject({ code: "http" });
    fail = (url, method) => method === "PUT" && url.includes("/folders/");
    await expect(save("Three")).rejects.toMatchObject({ code: "http" });
    fail = () => false;
    const saved = await save("Four");
    expect(await documents("messages")).toBe(1);
    expect(await documents("threads")).toBe(1);
    expect(await client.draft(saved.iri)).toMatchObject({ subject: "Four", etag: saved.etag });
    expect((await client.threads(account, drafts)).total).toBe(1);
    // A change from elsewhere is still never overwritten.
    const other = await client.saveDraft(account, input, saved);
    await expect(save("Five")).rejects.toMatchObject({ code: "conflict" });
    await expect(save("Six")).rejects.toMatchObject({ code: "conflict" });
    expect((await client.draft(saved.iri)).etag).toBe(other.etag);
  });

  it("returns the new version when only refiling or retitling fails, and repairs both next time", async () => {
    let failing = "";
    const { client, drafts } = setup(
      (fetch) => async (url, init) =>
        failing && String(url).includes(failing)
          ? new Response(null, { status: 500 })
          : fetch(url, init),
    );
    let saved = await client.saveDraft(account, input);
    const thread = (await client.draft(saved.iri)).thread;
    await client.store.mutate(drafts.split("#")[0] as string, (box) => {
      box.folder(drafts).removeMessage(saved.iri);
    });
    for (failing of ["system%3Adrafts", "/threads/"]) {
      saved = await client.saveDraft(account, { ...input, subject: failing }, saved);
      expect((await client.draft(saved.iri)).etag).toBe(saved.etag);
    }
    failing = "";
    saved = await client.saveDraft(account, { ...input, subject: "Last" }, saved);
    expect((await client.threads(account, drafts)).total).toBe(1);
    const stored = await client.store.load(thread.split("#")[0] as string);
    expect(stored.mailbox.thread(thread).title).toBe("Last");
  });

  it("keeps saving a draft where the server answers a write without its version", async () => {
    // Community Solid Server does: every save after the first said the mail changed elsewhere.
    let between: (() => Promise<unknown>) | undefined;
    const { client, pod } = setup((fetch) => async (url, init) => {
      const written = init?.method === "PUT" && String(url).includes("/messages/");
      const response = await fetch(url, init);
      if (!written) return response;
      await between?.();
      return new Response(null, { status: response.status });
    });
    let saved = await client.saveDraft(account, input);
    saved = await client.saveDraft(account, { ...input, subject: "Second" }, saved);
    const file = new File(["map"], "map.txt", { type: "text/plain" });
    saved = await client.attachToDraft(saved, file);
    saved = await client.saveDraft(account, { ...input, subject: "Third" }, saved);
    const { subject, attachments } = await client.draft(saved.iri);
    expect([subject, attachments.length]).toEqual(["Third", 1]);
    // Someone else's version, written before this one is looked up, is never taken for ours.
    const url = saved.iri.split("#")[0] as string;
    between = async () => {
      between = undefined;
      const body = (await (await pod.fetch(url)).text()).replace("Fourth", "Theirs");
      await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    };
    saved = await client.saveDraft(account, { ...input, subject: "Fourth" }, saved);
    await expect(client.saveDraft(account, input, saved)).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await client.draft(saved.iri)).subject).toBe("Theirs");
  });

  it.each([
    "weak PUT",
    "weak first GET",
    "untagged first GET",
  ])("continues a draft after a %s, using a matching strong read", async (condition) => {
    let written = false;
    const { client, pod } = setup((fetch) => async (url, init) => {
      const response = await fetch(url, init);
      if (!String(url).includes("/messages/")) return response;
      if (init?.method === "PUT") {
        written = true;
        response.headers.delete("etag");
        if (condition === "weak PUT") response.headers.set("etag", 'W/"written"');
      } else if (written && condition !== "weak PUT") {
        written = false;
        response.headers.delete("etag");
        if (condition === "weak first GET") response.headers.set("etag", 'W/"read"');
      }
      return response;
    });
    const saved = await client.saveDraft(account, input);
    const stored = await pod.fetch(saved.iri.split("#")[0] as string);
    expect(saved.etag).toBe(stored.headers.get("etag"));
    const changed = await client.saveDraft(account, { ...input, text: "Next edit" }, saved);
    expect((await client.draft(changed.iri)).text).toBe("Next edit");
  });

  it.each([
    "save",
    "discard",
  ])("a lost first PUT cannot authorize %s of someone else's edit", async (action) => {
    let lose = true;
    const { client, pod, mailRoot } = setup((fetch) => async (url, init) => {
      const response = await fetch(url, init);
      if (lose && init?.method === "PUT" && String(url).includes("/messages/")) {
        lose = false;
        throw new TypeError("Lost reply");
      }
      return response;
    });
    const creation = { id: ID };
    const save = () => client.saveDraft(account, input, undefined, creation);
    await expect(save()).rejects.toThrow();
    const iri = `${mailRoot}messages/draft-${ID}.ttl#it`;
    const other = new MailClient(pod.fetch, root, me);
    const edited = await other.saveDraft(
      account,
      { ...input, text: "Other edit" },
      await other.draft(iri),
    );
    const result = action === "save" ? save() : client.discardCreation(account, creation);
    await expect(result).rejects.toMatchObject({ code: "conflict" });
    expect(await client.draft(iri)).toMatchObject({ text: "Other edit", etag: edited.etag });
  });

  it.each([
    null,
    'W/"weak"',
  ])("leaves Drafts untouched if its message has no reliable version (%s)", async (etag) => {
    let strip = false;
    const writes: string[] = [];
    const { client } = setup((fetch) => async (url, init) => {
      if (strip && init?.method && !["GET", "HEAD"].includes(init.method)) writes.push(init.method);
      const response = await fetch(url, init);
      if (strip && String(url).includes("/messages/")) {
        if (etag) response.headers.set("etag", etag);
        else response.headers.delete("etag");
      }
      return response;
    });
    const saved = await client.saveDraft(account, input);
    strip = true;
    const draft = await client.draft(saved.iri);
    await expect(client.discardDraft(draft)).rejects.toMatchObject({ code: "no-validator" });
    expect(writes).toEqual([]);
  });

  it.each([
    403, 412, 500,
  ])("keeps a draft in its folder after the message DELETE fails (%s)", async (status) => {
    let refuse = true;
    const { client, drafts } = setup(
      (fetch) => async (url, init) =>
        refuse && String(url).includes("/messages/") && init?.method === "DELETE"
          ? new Response(null, { status })
          : fetch(url, init),
    );
    const saved = await client.saveDraft(account, input);
    await expect(client.discardDraft(saved)).rejects.toMatchObject({ status });
    expect((await client.threads(account, drafts)).total).toBe(1);
    expect(await client.draft(saved.iri)).toMatchObject({ text: input.text });
    refuse = false;
    await client.discardDraft(saved);
    expect((await client.threads(account, drafts)).total).toBe(0);
  });

  it("discarding the first draft in a thread keeps later replies in that conversation", async () => {
    const { client } = setup();
    const saved = await client.saveDraft(account, input);
    const reply = await client.saveDraft(account, {
      ...input,
      text: "Another reply",
      inReplyTo: saved.iri,
    });
    const conversation = (await client.draft(reply.iri)).thread;
    await client.discardDraft(saved);
    expect((await client.thread(conversation)).messages.map((message) => message.iri)).toEqual([
      reply.iri,
    ]);
  });

  it.each([
    "thread read",
    "folder write",
    "lost folder answer",
    "message delete",
    "lost delete answer",
    "thread delete",
  ] as const)("a discard handles a failed %s without hiding a draft or offering an impossible retry", async (step) => {
    let active = false;
    const { client, drafts } = setup((fetch) => async (url, init) => {
      const method = init?.method ?? "GET";
      const path = String(url);
      const fail =
        step === "thread read"
          ? method === "GET" && path.includes("/threads/")
          : step.includes("folder")
            ? method === "PUT" && path.includes("/folders/")
            : method === "DELETE" &&
              path.includes(step === "thread delete" ? "/threads/" : "/messages/");
      if (!active || !fail) return fetch(url, init);
      active = false;
      if (step.startsWith("lost")) await fetch(url, init);
      throw new TypeError("Offline");
    });
    const saved = await client.saveDraft(account, input);
    active = true;
    const discarding = client.discardDraft(saved);
    if (step === "thread delete" || step === "lost delete answer") {
      expect(await discarding).toBe(step === "thread delete" ? "leftovers" : undefined);
      await expect(client.draft(saved.iri)).rejects.toMatchObject({ code: "not-found" });
    } else {
      await expect(discarding).rejects.toThrow();
      expect((await client.threads(account, drafts)).total).toBe(1);
      await client.discardDraft(saved);
    }
    expect((await client.threads(account, drafts)).total).toBe(0);
  });

  it("reports an unremoved reference after the pod refuses to update a shared thread", async () => {
    let active = false;
    const { client } = setup(
      (fetch) => (url, init) =>
        active && init?.method === "PUT" && String(url).includes("/threads/")
          ? Promise.resolve(new Response(null, { status: 403 }))
          : fetch(url, init),
    );
    const first = await client.saveDraft(account, input);
    const reply = await client.saveDraft(account, { ...input, inReplyTo: first.iri });
    active = true;
    await expect(client.discardDraft(reply)).resolves.toBe("leftovers");
    expect((await client.draft(first.iri)).text).toBe(input.text);
  });

  it.each([
    1, 2,
  ])("keeps the files when DELETE and %i verification reads fail", async (failures) => {
    const { client, pod, mailRoot, drafts } = setup();
    const first = await client.saveDraft(account, input);
    const saved = await client.attachToDraft(first, new File(["words"], "words.txt"));
    const draft = await client.draft(saved.iri);
    const remove = vi.fn(async () => {
      const check = vi.spyOn(client.store, "load");
      for (let i = 0; i < failures; i++) check.mockRejectedValueOnce(new Error("Can't check"));
      throw new Error("Can't delete");
    });
    await expect(discardDraft(client.store, mailRoot, saved, remove)).rejects.toThrow(
      "Can't delete",
    );
    expect(remove).toHaveBeenCalledExactlyOnceWith(saved.iri.split("#")[0], saved.etag);
    expect((await client.draft(saved.iri)).text).toBe(input.text);
    expect(await (await pod.fetch(draft.attachments[0]?.url as string)).text()).toBe("words");
    if (failures === 1) expect((await client.threads(account, drafts)).total).toBe(1);
    await client.discardDraft(saved);
    expect((await client.threads(account, drafts)).total).toBe(0);
  });

  it("never takes the version of a different message when confirming a weak PUT", async () => {
    let other = false;
    const { client } = setup((fetch) => async (url, init) => {
      const response = await fetch(url, init);
      if (init?.method === "PUT" && String(url).includes("/messages/")) {
        other = true;
        response.headers.set("etag", 'W/"weak"');
      }
      return response;
    });
    const read = client.store.load.bind(client.store);
    const save = client.store.save.bind(client.store);
    vi.spyOn(client.store, "save").mockImplementationOnce(async (doc) => {
      await save(doc);
      const newer = await read(doc.url);
      newer.mailbox.message(`${doc.url}#it`).body = "Different";
      await save(newer);
    });
    const saved = await client.saveDraft(account, input);
    expect(other).toBe(true);
    expect(saved.etag).toBeNull();
    await expect(client.saveDraft(account, input, saved)).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await client.draft(saved.iri)).text).toBe("Different");
  });
  it("looks up a draft's version again after one failed look", async () => {
    let failures = 0;
    const { client } = setup((fetch) => async (url, init) => {
      const message = String(url).includes("/messages/");
      if (message && init?.method !== "PUT" && failures > 0) {
        failures--;
        return new Response(null, { status: 503 });
      }
      const response = await fetch(url, init);
      if (!message || init?.method !== "PUT") return response;
      failures = 1;
      return new Response(null, { status: response.status });
    });
    const saved = await client.saveDraft(account, input);
    failures = 0;
    expect(saved.etag).toBe((await client.draft(saved.iri)).etag);
  });
  it("leaves the conversation alone when a reply to one's own sent mail is saved or discarded", async () => {
    // Any conversation begun as a draft was taken for the reply's own: renamed, then deleted.
    const { pod, mailRoot } = setup();
    const client = new MailClient(pod.fetch, root, me, "demo");
    const sent = await client.saveDraft(account, input);
    const { thread } = await client.sendDemo(sent.iri, sent.etag);
    const answer = { ...input, subject: "Re: Plans", inReplyTo: sent.iri };
    let reply = await client.saveDraft(account, answer);
    expect((await client.draft(reply.iri)).thread).toBe(thread);
    reply = await client.saveDraft(account, { ...answer, subject: "Another subject" }, reply);
    const conversation = async () => {
      const { mailbox } = await client.store.load(thread.split("#")[0] as string);
      const found = mailbox.thread(thread);
      return [found.title, [...found.messageIris]];
    };
    expect(await conversation()).toEqual(["Plans", [sent.iri, reply.iri]]);
    await client.discardDraft(reply);
    expect(await conversation()).toEqual(["Plans", [sent.iri]]);
    expect(thread.startsWith(`${mailRoot}threads/draft-`)).toBe(true);
    // Sending one keeps the conversation's own title too.
    const second = await client.saveDraft(account, { ...answer, subject: "Third subject" });
    await client.sendDemo(second.iri, second.etag);
    expect(await conversation()).toEqual(["Plans", [sent.iri, second.iri]]);
  });
  it("keeps saving when a draft's new version can't be learnt, unless someone else changed it", async () => {
    let down = false;
    const { client, pod } = setup((fetch) => async (url, init) => {
      if (!String(url).includes("/messages/")) return fetch(url, init);
      if (init?.method !== "PUT")
        return down ? new Response(null, { status: 503 }) : fetch(url, init);
      const response = await fetch(url, init);
      down = true;
      return new Response(null, { status: response.status });
    });
    const creation = { id: ID };
    let saved = await client.saveDraft(account, input, undefined, creation);
    expect([saved.etag, creation]).toEqual([null, { id: ID, etag: null, unsure: false }]);
    down = false;
    saved = await client.saveDraft(account, { ...input, subject: "Second" }, saved);
    down = false;
    const url = saved.iri.split("#")[0] as string;
    const body = (await (await pod.fetch(url)).text()).replace("Second", "Theirs");
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    await expect(client.saveDraft(account, input, saved)).rejects.toMatchObject({
      code: "conflict",
    });
  });
  /** A server that never says a write's version, and can't be read just after one. */
  function forgetful() {
    const state = { down: false, folderFails: false };
    const made = setup((fetch) => async (url, init) => {
      if (init?.method === "PUT" && state.folderFails && String(url).includes("system%3Adrafts"))
        return new Response(null, { status: 503 });
      if (!String(url).includes("/messages/")) return fetch(url, init);
      if (init?.method !== "PUT")
        return state.down ? new Response(null, { status: 503 }) : fetch(url, init);
      const response = await fetch(url, init);
      state.down = true;
      return new Response(null, { status: response.status });
    });
    return { ...made, state };
  }
  it("moves a draft to Sent though its last version couldn't be learnt", async () => {
    const { client, state } = forgetful();
    const saved = await client.saveDraft(account, input);
    expect(saved.etag).toBeNull();
    state.down = false;
    await client.fileInSent(saved.iri, saved.etag);
    state.down = false;
    const folders = await client.folders(account);
    const total = (key: string) => folders.find((folder) => folder.key === key)?.total;
    expect([total("sent"), total("drafts")]).toEqual([1, 0]);
  });
  it("neither rewrites nor discards an unfinished draft edited elsewhere when its version is unknown", async () => {
    const { client, state, pod, mailRoot } = forgetful();
    state.folderFails = true;
    const creation = { id: ID };
    await expect(client.saveDraft(account, input, undefined, creation)).rejects.toThrow();
    Object.assign(state, { down: false, folderFails: false });
    const url = `${mailRoot}messages/draft-${ID}.ttl`;
    const body = (await (await pod.fetch(url)).text()).replace("Plans", "Theirs");
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    const conflict = { code: "conflict" };
    await expect(client.saveDraft(account, input, undefined, creation)).rejects.toMatchObject(
      conflict,
    );
    await expect(client.discardCreation(account, creation)).rejects.toMatchObject(conflict);
    expect(await (await pod.fetch(url)).text()).toContain("Theirs");
  });
  it("doesn't discard an unfinished draft that was changed elsewhere", async () => {
    const { client, mailRoot, pod } = setup(
      (fetch) => async (url, init) =>
        init?.method === "PUT" && String(url).includes("/threads/")
          ? new Response(null, { status: 500 })
          : fetch(url, init),
    );
    const creation = { id: ID };
    await expect(client.saveDraft(account, input, undefined, creation)).rejects.toThrow();
    const url = `${mailRoot}messages/draft-${ID}.ttl`;
    const body = (await (await pod.fetch(url)).text()).replace("Plans", "Theirs");
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    await expect(client.discardCreation(account, creation)).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await pod.fetch(url)).status).toBe(200);
  });
  it("finishes a first save whose lost request arrives after the retry has looked", async () => {
    // Forgetting that the first answer was lost made every later save report a conflict.
    let late: (() => Promise<unknown>) | undefined;
    let step = 0;
    const { client } = setup((fetch) => async (url, init) => {
      if (init?.method !== "PUT" || !String(url).includes("/messages/")) return fetch(url, init);
      step++;
      if (step === 1) {
        late = () => fetch(url, init);
        throw new TypeError("Failed to fetch");
      }
      if (step === 2) await late?.();
      return fetch(url, init);
    });
    const creation = { id: ID };
    const save = () => client.saveDraft(account, input, undefined, creation);
    await expect(save()).rejects.toThrow();
    await expect(save()).rejects.toMatchObject({ code: "conflict" });
    expect((await client.draft((await save()).iri)).subject).toBe("Plans");
  });
  it("discards what an unfinished first save left, and nothing when none was tried", async () => {
    let failing = true;
    const { client, mailRoot, pod } = setup(
      (fetch) => async (url, init) =>
        failing && init?.method === "PUT" && String(url).includes("/threads/")
          ? new Response(null, { status: 500 })
          : fetch(url, init),
    );
    const creation = { id: ID };
    await client.discardCreation(account, creation);
    await expect(client.saveDraft(account, input, undefined, creation)).rejects.toThrow();
    const url = `${mailRoot}messages/draft-${ID}.ttl`;
    expect((await pod.fetch(url)).status).toBe(200);
    failing = false;
    await client.discardCreation(account, creation);
    expect((await pod.fetch(url)).status).toBe(404);
    await client.discardCreation(account, creation);
  });

  it("refuses to overwrite existing documents, retries the shared folder and surfaces delete failures", async () => {
    const { client, mailRoot, pod } = setup();
    const at = new Date("2026-11-02T10:00:00Z");
    await createDraft(client.store, mailRoot, me, input, { id: ID }, at);
    await expect(
      createDraft(client.store, mailRoot, me, input, { id: ID }, at),
    ).rejects.toMatchObject({
      code: "conflict",
    });
    // Thread document already present (an interrupted earlier attempt).
    await pod.fetch(`${mailRoot}messages/draft-${ID}.ttl`, { method: "DELETE" });
    await expect(
      createDraft(client.store, mailRoot, me, input, { id: ID }, at),
    ).rejects.toMatchObject({
      code: "conflict",
    });
    // Another tab changing the Drafts folder between our read and write is retried.
    let conflicts = 1;
    const racing = setup(
      (fetch) => async (url, init) =>
        init?.method === "PUT" && String(url).includes("system%3Adrafts") && conflicts-- > 0
          ? new Response(null, { status: 412 })
          : fetch(url, init),
    );
    const raced = await racing.client.saveDraft(account, input);
    expect((await racing.client.draft(raced.iri)).subject).toBe("Plans");
    expect((await racing.client.threads(account, racing.drafts)).total).toBe(1);
    // A folder that keeps changing eventually fails visibly; a later save refiles the draft.
    conflicts = 3;
    await expect(
      racing.client.saveDraft(account, { ...input, subject: "Lost" }),
    ).rejects.toMatchObject({ code: "conflict" });
    for (const status of [403, 412, 500]) {
      const failing = setup(
        (fetch) => async (url, init) =>
          init?.method === "DELETE" ? new Response(null, { status }) : fetch(url, init),
      );
      const saved = await failing.client.saveDraft(account, input);
      await expect(failing.client.discardDraft(saved)).rejects.toMatchObject({
        code: status === 403 ? "forbidden" : status === 412 ? "conflict" : "http",
        status,
      });
    }
    const deletes: (string | null)[] = [];
    const gone = setup((fetch) => async (url, init) => {
      if (init?.method !== "DELETE") return fetch(url, init);
      deletes.push(new Headers(init.headers).get("if-match"));
      return new Response(null, { status: 404 });
    });
    const doomed = await gone.client.saveDraft(account, input);
    const versions = await leftovers(gone.client, doomed.iri);
    const thread = (await gone.client.draft(doomed.iri)).thread;
    const conversation = await gone.client.store.load(thread.split("#")[0] as string);
    await gone.client.discardDraft(doomed);
    // All four deletions must be conditional, including the two leftovers and thread.
    expect(deletes).toEqual([doomed.etag, ...versions, conversation.etag]);
    expect(deletes).toHaveLength(4);
    for (const tag of deletes) expect(tag).toMatch(/^"demo-/);
  });

  it("reads sparse drafts, repairs a lost Drafts entry and never retitles foreign threads", async () => {
    const { client, mailRoot, drafts } = setup();
    const url = `${mailRoot}messages/draft-${ID}.ttl`;
    const mailbox = new MailboxDataset(new Store(), DataFactory);
    const message = mailbox.createMessage(`${url}#it`);
    message.folderIris.add(drafts);
    await client.store.save({ mailbox, url, etag: null, exists: false });
    const sparse = await readDraft(client.store, mailRoot, `${url}#it`);
    expect(sparse).toMatchObject({
      iri: `${url}#it`,
      thread: `${url}#it`,
      to: [],
      cc: [],
      subject: "",
      text: "",
      updated: new Date(0),
    });
    // No thread to retitle; the missing Drafts entry is created by the save.
    const updated = await updateDraft(client.store, mailRoot, sparse, input, new Date());
    expect(await client.threads(account, drafts)).toMatchObject({
      total: 1,
      items: [{ iri: `${url}#it`, count: 1 }],
    });
    expect(
      (await client.store.load(drafts.split("#")[0] as string)).mailbox
        .folder(drafts)
        .messageIris.has(`${url}#it`),
    ).toBe(true);
    const remove = vi.fn(async () => undefined);
    await leftovers(client, updated.iri);
    await discardDraft(client.store, mailRoot, updated, remove);
    // The document and the two leftover-file names; no thread of its own to delete.
    expect(remove.mock.calls.map(([url]: unknown[]) => url)).toEqual([
      url,
      ...[0, 1].map((index) => `${draftAttachmentPrefix(mailRoot, `${url}#it`)}${index}`),
    ]);
    // A draft pointing at a shared thread neither retitles nor deletes that thread.
    const saved = await client.saveDraft(account, input);
    const thread = (await client.draft(saved.iri)).thread;
    await client.store.mutate(thread.split("#")[0] as string, (box) => {
      for (const quad of [...box]) box.delete(quad);
    });
    const retitled = await updateDraft(
      client.store,
      mailRoot,
      saved,
      { ...input, subject: "Again" },
      new Date(),
    );
    const shared = `${mailRoot}threads/shared.ttl`;
    await client.store.save({
      mailbox: Object.assign(new MailboxDataset(new Store(), DataFactory)),
      url: shared,
      etag: null,
      exists: false,
    });
    const linked = await client.store.load(saved.iri.split("#")[0] as string);
    linked.mailbox.message(saved.iri).partOfThread = `${shared}#it`;
    await client.store.save(linked);
    const latest = await updateDraft(
      client.store,
      mailRoot,
      { iri: saved.iri, etag: linked.etag },
      { ...input, subject: "Third" },
      new Date(),
    );
    expect(retitled.etag).not.toBe(latest.etag);
    const removed: string[] = [];
    await leftovers(client, latest.iri);
    await discardDraft(client.store, mailRoot, latest, async (target) => {
      removed.push(target);
    });
    // Its document and leftover-file names go; the shared thread document does not.
    expect(removed).toEqual([
      saved.iri.split("#")[0],
      ...[0, 1].map((index) => `${draftAttachmentPrefix(mailRoot, saved.iri)}${index}`),
    ]);
    const untitled = await client.saveDraft(account, { ...input, subject: "" });
    expect((await client.thread((await client.draft(untitled.iri)).thread)).subject).toBe(
      "(No subject)",
    );
  });
});
