// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
// biome-ignore-all lint/style/noNonNullAssertion: Tests establish fixture entries before use.
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  bareAddress,
  draftThreading,
  folderIriFromKey,
  isReplyMode,
  legacyReplyTo,
  MailClient,
  OwnerTally,
  originalOf,
  recentCorrespondents,
  replyDraft,
  replyPrefill,
} from "../src/apps/mail/lib/client";
import {
  accountDocument,
  documentOf,
  type ImportedMail,
  MAX_OWNER_ADDRESSES,
  MailboxDataset,
  MailError,
  OtherMessageError,
  parseEmail,
  persistImportedMail,
  readOwnerAddresses,
  recordOwnerAddresses,
} from "../src/apps/mail/lib/model";
import { mailAddressName } from "../src/apps/mail/lib/model/client-support";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://reply.demo.pod/";
const account = "personal";
interface Mail {
  id: string;
  from: string;
  to: string;
  cc?: string;
  subject: string;
  labels: string;
  date: number;
  deliveredTo?: string;
  inReplyTo?: string;
  body?: string;
}
function mbox(mails: Mail[]): string {
  return mails
    .map((m) =>
      [
        "From sender@example.org Thu Jan 01 00:00:00 2026",
        `Message-ID: <${m.id}@example.org>`,
        `X-Gmail-Labels: ${m.labels}`,
        ...(m.deliveredTo
          ? [
              `Delivered-To: ${m.deliveredTo}`,
              "Received: from mx.example.org by mx.example.net; Sun, 01 Mar 2026 10:00:00 +0000",
            ]
          : []),
        `From: ${m.from}`,
        `To: ${m.to}`,
        ...(m.cc ? [`Cc: ${m.cc}`] : []),
        `Date: ${new Date(Date.UTC(2026, 2, 1, m.date)).toUTCString()}`,
        `Subject: ${m.subject}`,
        ...(m.inReplyTo
          ? [
              `In-Reply-To: <${m.inReplyTo}@example.org>`,
              `References: <${m.inReplyTo}@example.org>`,
            ]
          : []),
        "",
        m.body ?? `Body of ${m.id}`,
        "",
      ].join("\n"),
    )
    .join("\n");
}
const MAILS: Mail[] = [
  {
    id: "first",
    from: "Mira Vale <mira@example.org>",
    to: "Sam Owner <sam@example.net>",
    cc: "Alex Moss <alex@example.org>, Noel Reed <noel@example.org>",
    subject: "Garden rota",
    labels: "Inbox",
    date: 1,
    deliveredTo: "sam@example.net",
    body: "Who waters on Thursday?",
  },
  {
    id: "second",
    from: "Sam Owner <sam@example.net>",
    to: "Mira Vale <mira@example.org>",
    subject: "Re: Garden rota",
    labels: "Sent",
    date: 2,
    inReplyTo: "first",
  },
  {
    id: "third",
    from: "Noel Reed <noel@example.org>",
    to: "Sam Owner <sam.alias@example.net>",
    subject: "Seeds",
    labels: "Inbox",
    date: 3,
  },
];
async function* chunks(text: string) {
  yield new TextEncoder().encode(text);
}
async function setup(mails = MAILS) {
  const pod = createDemoPod({ root });
  const client = new MailClient(pod.fetch, root, `${root}profile/card#me`, "demo");
  const result = await client.importMailbox(account, chunks(mbox(mails)), {
    mintId: () => crypto.randomUUID(),
  });
  expect(result.failed).toBe(0);
  const inbox = folderIriFromKey(client.root(account), "inbox");
  const rows = (await client.threads(account, inbox)).items;
  const thread = rows.find((row) => row.subject.endsWith("Garden rota"))!;
  const view = await client.thread(thread.iri);
  const first = view.messages[0]!.iri;
  return { pod, client, thread: thread.iri, first, rows };
}

describe("own addresses", () => {
  it("learns Delivered-To and Sent senders at import and keeps them in account.ttl", async () => {
    const { client, pod } = await setup();
    expect(await client.ownerAddresses(account)).toEqual(["sam@example.net"]);
    const stored = await pod.fetch(accountDocument(client.root(account)));
    expect(await stored.text()).toContain("sam@example.net");
  });
  it("tallies most frequent first, ignores non-mailto senders and caps the list", () => {
    const tally = new OwnerTally();
    const mailbox = new MailboxDataset(new Store(), DataFactory);
    const message = mailbox.createMessage("https://x.example/m#it");
    message.sender = "https://not-mail.example/#me";
    const item = (deliveredTo: string[], sent: boolean) =>
      ({
        mailbox,
        message: message.value,
        deliveredTo,
        folders: sent ? [{ iri: "x", title: "Sent" }] : [],
      }) as unknown as ImportedMail;
    tally.observe(item(["B@example.org"], true));
    tally.observe(item(["a@example.org", "b@example.org"], false));
    tally.observe({ ...item([], true), message: "https://x.example/missing#it" });
    expect(tally.addresses()).toEqual(["b@example.org", "a@example.org"]);
    for (let i = 0; i < 30; i++) tally.observe(item([`p${i}@example.org`], false));
    expect(tally.addresses()).toHaveLength(MAX_OWNER_ADDRESSES);
    expect(bareAddress("mailto:Bob%40x@Example.org")).toBe("bob@x@example.org");
  });
  it("records without duplicates, retries a conflict once and stops at the cap", async () => {
    const pod = createDemoPod({ root });
    const client = new MailClient(pod.fetch, root);
    const mailRoot = client.root(account);
    await recordOwnerAddresses(client.store, mailRoot, [" ", ""]);
    expect(await readOwnerAddresses(client.store, mailRoot)).toEqual([]);
    await recordOwnerAddresses(client.store, mailRoot, ["A@example.org", "a@example.org"]);
    await recordOwnerAddresses(client.store, mailRoot, ["a@example.org"]);
    expect(await readOwnerAddresses(client.store, mailRoot)).toEqual(["a@example.org"]);
    const save = vi
      .spyOn(client.store, "save")
      .mockRejectedValueOnce(new MailError("conflict", 412));
    await recordOwnerAddresses(client.store, mailRoot, ["b@example.org"]);
    expect(save).toHaveBeenCalledTimes(2);
    save.mockRejectedValue(new MailError("conflict", 412));
    await expect(recordOwnerAddresses(client.store, mailRoot, ["c@example.org"])).rejects.toThrow(
      MailError,
    );
    save.mockRejectedValueOnce(new Error("offline"));
    await expect(recordOwnerAddresses(client.store, mailRoot, ["c@example.org"])).rejects.toThrow(
      "offline",
    );
    save.mockRestore();
    await recordOwnerAddresses(
      client.store,
      mailRoot,
      Array.from({ length: 30 }, (_, i) => `p${i}@example.org`),
    );
    expect(await readOwnerAddresses(client.store, mailRoot)).toHaveLength(MAX_OWNER_ADDRESSES);
  });
  it("shows the account's own addresses as me in lists, conversations and search", async () => {
    const { client, thread } = await setup();
    const inbox = folderIriFromKey(client.root(account), "inbox");
    const row = (await client.threads(account, inbox)).items.find((item) => item.iri === thread)!;
    expect(row.participants).toContain("me");
    expect(row.participants).not.toContain("Sam Owner");
    const view = await client.thread(thread);
    expect(view.messages[0]).toMatchObject({
      from: "Mira Vale <mira@example.org>",
      to: ["me <sam@example.net>"],
    });
    const found = await client.search(account, "rota");
    expect(found[0]?.participants).toContain("me");
    // The label is display only: when the account can't be read, names are shown as stored.
    const load = client.store.load.bind(client.store);
    vi.spyOn(client.store, "load").mockImplementation(async (url, optional) => {
      if (url === accountDocument(client.root(account))) throw new MailError("http", 503);
      return load(url, optional);
    });
    expect((await client.thread(thread)).messages[0]?.to).toEqual(["Sam Owner <sam@example.net>"]);
  });
  it("does not fail an import when own addresses can't be saved", async () => {
    const pod = createDemoPod({ root });
    const client = new MailClient(pod.fetch, root);
    const save = client.store.save.bind(client.store);
    vi.spyOn(client.store, "save").mockImplementation(async (loaded, dataset) => {
      if (loaded.url.endsWith("/account.ttl")) throw new Error("denied");
      return save(loaded, dataset);
    });
    const result = await client.importMailbox(account, chunks(mbox(MAILS.slice(0, 1))));
    expect(result).toMatchObject({ messages: 1, failed: 0 });
  });
});

describe("reply prefill", () => {
  it("recognises reply modes", () => {
    expect(["reply", "all", "forward"].every(isReplyMode)).toBe(true);
    expect(isReplyMode("bcc")).toBe(false);
  });
  it("replies to the sender, replies to all without the owner, and forwards", async () => {
    const { client, first } = await setup();
    expect(client.accountOf(first)).toBe(account);
    const one = await replyPrefill(client, first, "reply");
    expect(one).toMatchObject({
      account,
      to: ["mira@example.org"],
      cc: [],
      subject: "Re: Garden rota",
      inReplyTo: first,
    });
    expect(one.text).toContain("> Who waters on Thursday?");
    expect(one.text).not.toContain("\r");
    const all = await replyPrefill(client, first, "all");
    expect(all.to).toEqual(["mira@example.org"]);
    expect(all.cc).toEqual(["alex@example.org", "noel@example.org"]);
    const forward = await replyPrefill(client, first, "forward");
    expect(forward).toMatchObject({ to: [], cc: [], subject: "Fwd: Garden rota" });
    expect(forward.inReplyTo).toBeUndefined();
    expect(forward.carries).toBe(0);
    expect(one.carries).toBeUndefined();
    expect(forward.text).toContain("Forwarded message");
  });
  it("answers one's own Sent mail to its recipients; unknown aliases stay", async () => {
    const { client, rows, thread } = await setup();
    const sent = await client.thread(rows.find((row) => row.subject === "Seeds")!.iri);
    const own = (await client.thread(thread)).messages[1]!.iri;
    expect((await replyPrefill(client, own, "reply")).to).toEqual(["mira@example.org"]);
    expect((await replyPrefill(client, sent.messages[0]!.iri, "all")).to).toEqual([
      "noel@example.org",
      "sam.alias@example.net",
    ]);
  });
  describe("Reply-To", () => {
    const list = (header: string): Mail => ({
      ...MAILS[0]!,
      id: "list",
      subject: `List\n${header}`,
      body: "Reply-To: body@example.org\n\nHello",
    });
    async function answer(header: string, from = MAILS[0]!.from, legacy = false) {
      const pod = createDemoPod({ root });
      const client = new MailClient(pod.fetch, root);
      expect(
        await client.importMailbox(account, chunks(mbox([{ ...list(header), from }]))),
      ).toMatchObject({
        messages: 1,
        already: 0,
        failed: 0,
      });
      const [row] = await client.search(account, "");
      const { iri } = (await client.thread(row!.iri)).messages[0]!;
      // Reproduce a pre-1.1 import for the original-file fallback tests.
      const stored = (await client.store.load(iri.replace("#it", ""))).mailbox.message(iri);
      if (legacy) {
        expect(stored.replyTo.size).toBeGreaterThan(0);
        await client.store.mutate(iri.replace("#it", ""), (box) =>
          box.message(iri).replyTo.clear(),
        );
      }
      const fetched = vi.spyOn(client, "binaryFetch");
      return {
        client,
        iri,
        fetched,
        to: async (mode: "reply" | "all" | "forward") => {
          const { to, cc } = await replyPrefill(client, iri, mode);
          return { to, cc };
        },
      };
    }
    it.each([
      403, 404,
    ])("uses stored reply addresses without needing the original (%i)", async (status) => {
      const { client, iri, to, fetched } = await answer(
        "Reply-To: old@example.org",
        undefined,
        true,
      );
      await client.store.mutate(iri.replace("#it", ""), (box) => {
        box
          .message(iri)
          .replyTo.add("https://address.example/#person")
          .add("mailto:desk%2Brota%40example.org")
          .add("mailto:alex@example.org")
          .add("mailto:sam@example.net");
      });
      fetched.mockResolvedValue(new Response(null, { status }));
      const addresses = ["desk+rota@example.org", "alex@example.org"];
      expect(await to("reply")).toEqual({ to: addresses, cc: [] });
      expect(await to("all")).toEqual({ to: addresses, cc: ["noel@example.org"] });
      expect(await to("forward")).toEqual({ to: [], cc: [] });
      expect(fetched).not.toHaveBeenCalled();
    });
    async function expectOnlyMessage(client: MailClient, iri: string) {
      const { mailbox } = await client.store.load(documentOf(iri));
      const conversation = mailbox.message(iri).partOfThread!;
      const thread = (await client.store.load(documentOf(conversation))).mailbox.thread(
        conversation,
      );
      expect([...thread.messageIris]).toEqual([iri]);
      const inbox = folderIriFromKey(client.root(account), "inbox");
      const folder = (await client.store.load(documentOf(inbox))).mailbox.folder(inbox);
      expect([...folder.messageIris]).toEqual([iri]);
      expect((await client.thread(conversation)).messages.map((message) => message.iri)).toEqual([
        iri,
      ]);
    }
    it("keeps names stable with or without Reply-To and never redirects a re-import", async () => {
      const raw = (reply: string) =>
        new TextEncoder().encode(
          [
            "From: a@example.org",
            "Subject: Cakes",
            "To: b@example.org",
            ...(reply ? [reply] : []),
            "",
            "Meet at three",
          ].join("\r\n"),
        );
      const original = await parseEmail(raw(""), root, account, undefined);
      const redirected = await parseEmail(raw("Reply-To: c@example.org"), root, account, undefined);
      expect(original.message).toBe(redirected.message);
      expect(await original.contentName()).toBe(await redirected.contentName());
      const { client, iri, to } = await answer("Reply-To: list@example.org");
      expect(
        await client.importMailbox(
          account,
          chunks(mbox([list("Reply-To: elsewhere@example.org")])),
        ),
      ).toMatchObject({
        messages: 0,
        already: 1,
        failed: 0,
      });
      expect((await client.search(account, "")).map((row) => row.subject)).toEqual(["List"]);
      expect((await client.thread(iri)).messages).toHaveLength(1);
      await expectOnlyMessage(client, iri);
      expect((await to("reply")).to).toEqual(["list@example.org"]);
    });
    it("counts exactly one stored message without a Message-ID after a changed Reply-To", async () => {
      const client = new MailClient(createDemoPod({ root }).fetch, root);
      const add = (name: string) =>
        client.importMailbox(
          account,
          chunks(mbox([list(`Reply-To: ${name}@example.org`)]).replace(/^Message-ID: .*\n/m, "")),
        );
      expect(await add("first")).toMatchObject({ messages: 1, already: 0, failed: 0 });
      expect(await add("retry")).toMatchObject({ messages: 0, already: 1, failed: 0 });
      const [stored] = await client.folderSample(account, ["inbox"], 10);
      await expectOnlyMessage(client, stored!.value);
      expect((await replyPrefill(client, stored!.value, "reply")).to).toEqual([
        "first@example.org",
      ]);
    });
    it.each([
      "Message-ID: <list@example.org>",
      "",
    ])("takes reply addresses from the original left by an interrupted import (%s)", async (id) => {
      const client = new MailClient(createDemoPod({ root }).fetch, root);
      const email = (header: string) =>
        parseEmail(
          new TextEncoder().encode(
            [
              id,
              "From: Mira <mira@example.org>",
              "To: Sam <sam@example.net>",
              "Subject: List",
              header,
            ]
              .filter(Boolean)
              .concat("", "Hello")
              .join("\r\n"),
          ),
          root,
          account,
          undefined,
        );
      const original = await email("Reply-To: Team: First <first@example.org>, desk@example.org;");
      const retry = await email("Reply-To: Retry <retry@example.org>");
      expect(original.message).toBe(retry.message);
      const url = original.mailbox.message(original.message).encoding!;
      await client.store.write(
        url,
        new Blob([new Uint8Array(original.raw)]),
        "message/rfc822",
        null,
        false,
      );
      await persistImportedMail(client.store, retry);
      expect(await (await client.binaryFetch(url)).text()).toBe(
        new TextDecoder().decode(original.raw),
      );
      const stored = (await client.store.load(documentOf(original.message))).mailbox.message(
        original.message,
      );
      expect([...stored.replyTo]).toEqual([...original.mailbox.message(original.message).replyTo]);
      expect(mailAddressName(stored, "mailto:first%40example.org")).toBe("First");
      expect(mailAddressName(stored, "mailto:retry%40example.org")).toBeUndefined();
      expect((await replyPrefill(client, stored.value, "reply")).to).toEqual([
        "first@example.org",
        "desk@example.org",
      ]);
      await expectOnlyMessage(client, stored.value);
    });
    it("retains a missing header when an interrupted import left a file with no Reply-To", async () => {
      const { client, iri, to, fetched } = await answer("Reply-To:");
      const url = documentOf(iri);
      const { etag } = await client.store.load(url);
      expect(
        (await client.store.fetch(url, { method: "DELETE", headers: { "if-match": etag! } })).ok,
      ).toBe(true);
      expect(
        await client.importMailbox(
          account,
          chunks(mbox([list("Reply-To: Other <other@example.org>")])),
        ),
      ).toMatchObject({ messages: 1, already: 0, failed: 0 });
      const restored = (await client.store.load(url)).mailbox.message(iri);
      expect([...restored.replyTo]).toEqual([]);
      expect(mailAddressName(restored, "mailto:other%40example.org")).toBeUndefined();
      expect(await to("reply")).toEqual({ to: ["mira@example.org"], cc: [] });
      expect(fetched).toHaveBeenCalledOnce();
      await expectOnlyMessage(client, iri);
    });
    it("leaves an occupied document and its missing original alone even if it has a different subject IRI", async () => {
      const client = new MailClient(createDemoPod({ root }).fetch, root);
      const item = await parseEmail(
        new TextEncoder().encode(
          "From: mira@example.org\r\nReply-To: office@example.org\r\n\r\nHello",
        ),
        root,
        account,
        undefined,
      );
      const url = documentOf(item.message);
      const loaded = await client.store.load(url, true);
      const other = loaded.mailbox.createMessage(`${url}#different`);
      other.subjectLine = "Stored";
      await client.store.save(loaded);
      const write = vi.spyOn(client.store, "write");
      await expect(persistImportedMail(client.store, item)).rejects.toBeInstanceOf(
        OtherMessageError,
      );
      expect(write).not.toHaveBeenCalled();
      expect((await client.store.load(url)).mailbox.message(other.value).subjectLine).toBe(
        "Stored",
      );
      expect((await client.binaryFetch(item.mailbox.message(item.message).encoding!)).status).toBe(
        404,
      );
    });
    it("never supplies a different original to an existing message, even when re-import fails", async () => {
      const { client, iri, to } = await answer("Reply-To:");
      const url = (await client.store.load(documentOf(iri))).mailbox.message(iri).encoding!;
      expect((await client.store.fetch(url, { method: "DELETE" })).ok).toBe(true);
      expect(await to("reply")).toEqual({ to: ["mira@example.org"], cc: [] });
      const retry = () =>
        client.importMailbox(account, chunks(mbox([list("Reply-To: changed@example.org")])));
      const save = vi.spyOn(client.store, "write");
      const load = client.store.load.bind(client.store);
      const blocked = vi.spyOn(client.store, "load").mockImplementation(async (key, create) => {
        if (key === documentOf(iri)) throw new MailError("http", 503);
        return load(key, create);
      });
      expect(await retry()).toMatchObject({ messages: 0, already: 0, failed: 1 });
      blocked.mockRestore();
      expect((await client.binaryFetch(url)).status).toBe(404);
      expect(await to("reply")).toEqual({ to: ["mira@example.org"], cc: [] });
      expect(await retry()).toMatchObject({ messages: 0, already: 1, failed: 0 });
      expect(save.mock.calls.filter(([key]) => key === url)).toEqual([]);
      expect((await client.binaryFetch(url)).status).toBe(404);
      expect(await to("reply")).toEqual({ to: ["mira@example.org"], cc: [] });
      await expectOnlyMessage(client, iri);
    });
    it("shows only the requested reply address for Reply all, without other To or owner addresses", async () => {
      const { client, iri } = await answer("Reply-To: List <desk@example.org>, Sam@example.net");
      await client.store.mutate(iri.replace("#it", ""), (box) => {
        const message = box.message(iri);
        message.to.add("mailto:friend@example.org");
        message.cc.add("mailto:DESK@example.org");
      });
      const draft = await replyPrefill(client, iri, "all");
      expect(draft.replyTo).toEqual(["desk@example.org"]);
      expect(draft.to).toEqual(["desk@example.org", "friend@example.org"]);
      expect(draft.cc).toEqual(["alex@example.org", "noel@example.org"]);
    });
    it("handles a malformed sender in connector mail, and ignores unsafe and empty reply fields", async () => {
      const { client, iri, to } = await answer("Reply-To:");
      expect((await to("reply")).to).toEqual(["mira@example.org"]);
      await client.store.mutate(iri.replace("#it", ""), (box) => {
        const message = box.message(iri);
        message.sender = "mailto:%FF@example.org";
        message.replyTo
          .add("mailto:%FF@example.org")
          .add("mailto:bad@example.org%0AAnother-Header%3A%20x")
          .add("mailto:valid@example.org");
      });
      expect((await client.thread(iri)).messages[0]?.replyTo).toEqual(["valid@example.org"]);
      expect((await to("reply")).to).toEqual(["valid@example.org"]);
    });
    it("reads only complete legacy headers inside the byte limit, including across stream chunks", async () => {
      const { to, fetched } = await answer("Reply-To: hidden@example.org", undefined, true);
      fetched.mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              for (const block of [
                "Reply-To: Team: FIRST@example.org, first@example.org, nobody;\r",
                "\n",
                "\r",
                "\nReply-To: body@example.org",
              ])
                controller.enqueue(new TextEncoder().encode(block));
              controller.close();
            },
          }),
        ),
      );
      expect((await to("reply")).to).toEqual(["first@example.org"]);
      fetched.mockResolvedValueOnce(
        new Response(`X: ${"é".repeat(132000)}\r\nReply-To: late@example.org\r\n\r\n`),
      );
      expect((await to("reply")).to).toEqual(["mira@example.org"]);
    });
    it("uses the original header when no stored reply address is usable", async () => {
      const { client, iri, to } = await answer("Reply-To: rota@example.org", undefined, true);
      await client.store.mutate(iri.replace("#it", ""), (box) => {
        box.message(iri).replyTo.add("mailto:nobody").add("mailto:%FF@example.org");
      });
      expect((await to("reply")).to).toEqual(["rota@example.org"]);
    });
    it("answers the legacy destination shown in the reader and checks a new message version afresh", async () => {
      const { client, iri, fetched } = await answer("Reply-To: help@example.org", undefined, true);
      const message = (await client.thread(iri)).messages[0]!;
      const shown = await legacyReplyTo(client, iri, message.originalUrl);
      expect(shown.map(({ email }) => email)).toEqual(["help@example.org"]);
      fetched.mockRejectedValueOnce(new TypeError("timeout"));
      expect((await replyPrefill(client, iri, "reply")).to).toEqual(["help@example.org"]);
      expect((await replyPrefill(client, iri, "all")).to).toEqual(["help@example.org"]);
      expect(fetched).toHaveBeenCalledOnce();
      await client.store.mutate(documentOf(iri), (box) => {
        box.message(iri).subjectLine = "Updated";
      });
      expect(await replyPrefill(client, iri, "reply")).toMatchObject({
        replyError: "Couldn't check the reply address. Try again.",
      });
      expect(fetched).toHaveBeenCalledTimes(2);
      fetched.mockResolvedValueOnce(new Response("Reply-To: new@example.org\r\n\r\n"));
      expect((await replyPrefill(client, iri, "reply")).to).toEqual(["new@example.org"]);
    });
    it("shares a pending legacy lookup with Reply without sharing it across clients", async () => {
      const { client, iri, fetched } = await answer("Reply-To: first@example.org", undefined, true);
      const { etag, mailbox } = await client.store.load(documentOf(iri));
      const { promise, resolve } = Promise.withResolvers<Response>();
      fetched.mockReturnValueOnce(promise);
      const shown = legacyReplyTo(client, iri, mailbox.message(iri).encoding, etag);
      const reply = replyPrefill(client, iri, "reply");
      const separate = new MailClient(client.store.fetch, root);
      const other = vi
        .spyOn(separate, "binaryFetch")
        .mockResolvedValueOnce(new Response("Reply-To: elsewhere@example.org\r\n\r\n"));
      expect((await replyPrefill(separate, iri, "reply")).to).toEqual(["elsewhere@example.org"]);
      expect(other).toHaveBeenCalledOnce();
      resolve(new Response("Reply-To: displayed@example.org\r\n\r\n"));
      expect((await shown).map(({ email }) => email)).toEqual(["displayed@example.org"]);
      expect((await reply).to).toEqual(["displayed@example.org"]);
      expect(fetched).toHaveBeenCalledOnce();
    });
    it("does not let a late failure evict the destination shown for a newer version", async () => {
      const { client, iri, fetched } = await answer("Reply-To: first@example.org", undefined, true);
      const shown = (await client.thread(iri)).messages[0]!;
      const old = Promise.withResolvers<Response>();
      fetched
        .mockReturnValueOnce(old.promise)
        .mockResolvedValueOnce(new Response("Reply-To: current@example.org\r\n\r\n"));
      const earlier = legacyReplyTo(client, iri, shown.originalUrl, shown.etag);
      await client.store.mutate(documentOf(iri), (box) => {
        box.message(iri).subjectLine = "Revised";
      });
      const current = (await client.thread(iri)).messages[0]!;
      expect(current.etag).not.toBe(shown.etag);
      expect(await legacyReplyTo(client, iri, current.originalUrl, current.etag)).toEqual([
        { email: "current@example.org" },
      ]);
      old.reject(new TypeError("timeout"));
      await expect(earlier).rejects.toThrow("timeout");
      expect((await replyPrefill(client, iri, "reply")).to).toEqual(["current@example.org"]);
      expect(fetched).toHaveBeenCalledTimes(2);
    });
    it("keeps the imported header in the pod and shows the destination without a display name", async () => {
      const { client, iri, to, fetched } = await answer(
        "Reply-To: =?utf-8?q?Zo=C3=AB?= <desk@example.org>, DESK@example.org",
      );
      const message = (await client.thread(iri)).messages[0]!;
      expect(message.replyTo).toEqual(["desk@example.org"]);
      expect(await to("reply")).toEqual({ to: ["desk@example.org"], cc: [] });
      expect(fetched).not.toHaveBeenCalled();
      expect((await replyPrefill(client, iri, "reply")).replyTo).toEqual(["desk@example.org"]);
    });
    it("answers the addresses the writer asked for, and leaves the reader's own out", async () => {
      const { to } = await answer(
        'Reply-To: "The Rota" <rota@example.org>,\n =?utf-8?q?Zo=C3=AB?= <zoe@example.org>, sam@example.net',
      );
      expect(await to("reply")).toEqual({ to: ["rota@example.org", "zoe@example.org"], cc: [] });
      expect(await to("all")).toEqual({
        to: ["rota@example.org", "zoe@example.org"],
        cc: ["alex@example.org", "noel@example.org"],
      });
    });
    it("falls back to the sender when every requested address belongs to the reader", async () => {
      const { client, iri } = await answer("Reply-To: SAM@example.net, alias@example.org");
      await client.store.mutate(iri.replace("#it", ""), (box) =>
        box.message(iri).to.add("mailto:colleague@example.org"),
      );
      const reader = new MailClient(client.store.fetch, root, "mailto:ALIAS%40example.org");
      const view = await reader.thread(iri);
      expect(view.ownAddresses?.has("alias@example.org")).toBe(true);
      expect(view.ownAddresses?.has("sam@example.net")).toBe(true);
      expect(view.messages[0]?.replyTo).toEqual(["sam@example.net", "alias@example.org"]);
      const reply = await replyPrefill(reader, iri, "reply");
      expect(reply.to).toEqual(["mira@example.org"]);
      expect(reply.replyTo).toBeUndefined();
      const all = await replyPrefill(reader, iri, "all");
      expect(all.to).toEqual(["mira@example.org", "colleague@example.org"]);
      expect(all.cc).toEqual(["alex@example.org", "noel@example.org"]);
    });
    it("answers a named group, and the sender when no address can be used", async () => {
      const group = await answer("Reply-To: Rota: a@example.org, b@example.org;");
      expect((await group.to("reply")).to).toEqual(["a@example.org", "b@example.org"]);
      const none = await answer("Reply-To: undisclosed-recipients:;, nobody");
      expect((await none.to("reply")).to).toEqual(["mira@example.org"]);
    });
    it("answers a message that doesn't say who wrote it, when it says where to answer", async () => {
      const { to } = await answer("Reply-To: rota@example.org", "");
      expect((await to("reply")).to).toEqual(["rota@example.org"]);
    });
    it.each([
      undefined,
      "mailto:%FF@example.org",
      "https://other.example/#person",
    ])("leaves Reply blank when From is unusable (%s) and Reply-To only names the reader", async (sender) => {
      const { client, iri, to } = await answer("Reply-To: sam@example.net");
      await client.store.mutate(documentOf(iri), (box) => {
        const message = box.message(iri);
        message.sender = sender;
        message.to.add("mailto:colleague@example.org");
      });
      expect(await to("reply")).toEqual({ to: [], cc: [] });
      expect((await replyPrefill(client, iri, "reply")).replyTo).toBeUndefined();
      expect(await to("all")).toEqual({
        to: ["colleague@example.org"],
        cc: ["alex@example.org", "noel@example.org"],
      });
    });
    it("answers one's own message to the people it was for", async () => {
      const { client, iri, to, fetched } = await answer(
        "Reply-To: other@example.net",
        "Sam Owner <sam@example.net>",
      );
      // Known as the reader's own from Delivered-To.
      expect((await to("reply")).to).not.toContain("sam@example.net");
      expect(await to("reply")).toEqual({ to: [], cc: [] });
      await client.store.mutate(documentOf(iri), (box) =>
        box.message(iri).to.add("mailto:colleague@example.org"),
      );
      expect(await to("reply")).toEqual({ to: ["colleague@example.org"], cc: [] });
      expect(await to("all")).toEqual({
        to: ["colleague@example.org"],
        cc: ["alex@example.org", "noel@example.org"],
      });
      expect(fetched).not.toHaveBeenCalled();
    });
    it.each([
      false,
      true,
    ])("treats the reader's WebID as their own sender in both views (legacy %s)", async (legacy) => {
      const { client, iri, to, fetched } = await answer(
        "Reply-To: elsewhere@example.org",
        undefined,
        legacy,
      );
      await client.store.mutate(documentOf(iri), (box) => {
        const message = box.message(iri);
        message.sender = client.webId;
        message.to.add("mailto:colleague@example.org");
      });
      expect((await client.thread(iri)).messages[0]?.fromMe).toBe(true);
      expect(await to("reply")).toEqual({ to: ["colleague@example.org"], cc: [] });
      expect((await replyPrefill(client, iri, "reply")).replyTo).toBeUndefined();
      expect(await to("all")).toEqual({
        to: ["colleague@example.org"],
        cc: ["alex@example.org", "noel@example.org"],
      });
      expect(fetched).not.toHaveBeenCalled();
    });
    it("asks nothing for a forward, or of an original that isn't the message's own", async () => {
      const { client, iri, to, fetched } = await answer(
        "Reply-To: rota@example.org",
        undefined,
        true,
      );
      expect(await to("forward")).toEqual({ to: [], cc: [] });
      await client.store.mutate(iri.replace("#it", ""), (box) => {
        box.message(iri).encoding = "https://reply.demo.pod/mail/other.eml";
      });
      expect((await to("reply")).to).toEqual(["mira@example.org"]);
      expect(fetched).not.toHaveBeenCalled();
    });
    it.each<[string, () => Response | Promise<Response>]>([
      ["is gone", () => new Response(null, { status: 404 })],
      ["is empty", () => new Response(null)],
      ["can't be reached", () => Promise.reject(new MailError("http", 0))],
      ["is not a message", () => new Response("x".repeat(300_000))],
    ])("answers the sender when the original %s", async (_name, respond) => {
      const { to, fetched } = await answer("Reply-To: rota@example.org", undefined, true);
      fetched.mockImplementation(async () => respond());
      expect((await to("reply")).to).toEqual(["mira@example.org"]);
    });
    it("reads no further than the headers", async () => {
      const { to, fetched } = await answer("Subject: x");
      const cancel = vi.fn();
      const pull = vi.fn((controller: ReadableStreamDefaultController) =>
        controller.enqueue(new TextEncoder().encode("Reply-To: rota@example.org\r\n\r\nHello")),
      );
      fetched.mockImplementation(
        async () => new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 })),
      );
      expect((await to("reply")).to).toEqual(["rota@example.org"]);
      expect(cancel).toHaveBeenCalledOnce();
      expect(pull).toHaveBeenCalledOnce();
      fetched.mockImplementation(async () => new Response("Reply-To: rota@example.org\r\n"));
      expect((await to("reply")).to).toEqual(["rota@example.org"]);
    });
  });
  it("refuses a missing message", async () => {
    const { client, first } = await setup();
    await expect(
      replyPrefill(client, first.replace(/[^/]+\.ttl#it$/, "gone.ttl#it"), "reply"),
    ).rejects.toThrow();
    const exists = first.replace("#it", "#other");
    await expect(replyPrefill(client, exists, "reply")).rejects.toThrow(MailError);
  });
});

describe("reply drafts from unusual imported data", () => {
  function message(fill: (m: ReturnType<MailboxDataset["createMessage"]>) => void) {
    const mailbox = new MailboxDataset(new Store(), DataFactory);
    const m = mailbox.createMessage("https://x.example/mail/a/messages/m.ttl#it");
    fill(m);
    return m;
  }
  it("substitutes an unknown sender, a safe subject, text and date", () => {
    const m = message((m) => {
      m.sender = "mailto:not%20an%20address";
      m.to.add("mailto:b%C3%BCro@example.org");
      m.to.add("https://not-mail.example/#me");
      m.subjectLine = "Line\u0007bell";
      m.dateSent = new Date(Date.UTC(1800, 0, 1));
      m.identifier = "no-brackets";
    });
    const original = originalOf(m);
    expect(original).toMatchObject({
      from: { email: "unknown-sender@invalid" },
      to: [],
      subject: "Line bell",
      text: "",
      date: new Date(0),
    });
    expect(original.messageId).toBeUndefined();
    const draft = replyDraft(original, "reply", ["not valid", "me@example.org"]);
    expect(draft.to).toEqual([]);
    expect(replyDraft(original, "all", []).to).toEqual([]);
  });
  it("keeps names, drops unusable names and gives threading headers", () => {
    const parent = message((m) => {
      m.sender = "mailto:mira@example.org";
      m.identifier = "<parent@example.org>";
      m.dateSent = new Date(Date.UTC(2026, 0, 1));
    });
    const earlier = message((m) => {
      m.identifier = "<root@example.org>";
    });
    expect(originalOf(parent)).toMatchObject({
      from: { email: "mira@example.org" },
      messageId: "<parent@example.org>",
    });
    expect(draftThreading(parent, [earlier, parent])).toEqual({
      inReplyTo: "<parent@example.org>",
      references: ["<root@example.org>", "<parent@example.org>"],
    });
    expect(
      draftThreading(
        message(() => {}),
        [earlier],
      ),
    ).toEqual({});
  });
  it("rethrows unexpected composition failures", () => {
    const original = originalOf(message((m) => (m.sender = "mailto:a@example.org")));
    expect(() => replyDraft({ ...original, date: new Date(Number.NaN) }, "reply", [])).toThrow(
      /date/,
    );
  });
});

describe("recipient suggestions", () => {
  it("reads at most the capped number of documents from the chosen folders", async () => {
    const { client } = await setup();
    const load = vi.spyOn(client.store, "load");
    const two = await client.folderSample(account, ["sent", "inbox"], 2);
    expect(two).toHaveLength(2);
    // Two folder documents and two message documents.
    expect(load).toHaveBeenCalledTimes(4);
    expect(two[0]?.subjectLine).toBe("Re: Garden rota");
    // A folder member whose document is gone is skipped; a missing folder is empty.
    const inbox = folderIriFromKey(client.root(account), "inbox");
    const folder = await client.store.load(inbox.split("#")[0] as string);
    folder.mailbox.findFolder(inbox)?.addMessage(`${client.root(account)}messages/gone.ttl#it`);
    await client.store.save(folder);
    const all = await client.folderSample(account, ["inbox", "trash"], 10);
    expect(all.map((m) => m.subjectLine)).toEqual(["Seeds", "Garden rota"]);
  });
  it("lists people from recent mail without the owner, with counts and names", async () => {
    const { client } = await setup();
    const people = await recentCorrespondents(client, account);
    const byEmail = Object.fromEntries(people.map((p) => [p.email, p]));
    expect(byEmail["sam@example.net"]).toBeUndefined();
    expect(byEmail["mira@example.org"]).toMatchObject({ name: "Mira Vale", frequency: 2 });
    expect(byEmail["noel@example.org"]).toMatchObject({ name: "Noel Reed", frequency: 2 });
    expect(byEmail["sam.alias@example.net"]?.frequency).toBe(1);
  });
  it("drops invalid names and addresses", async () => {
    const client = new MailClient(createDemoPod({ root }).fetch, root);
    vi.spyOn(client, "folderSample").mockImplementation(async () => {
      const mailbox = new MailboxDataset(new Store(), DataFactory);
      const m = mailbox.createMessage("https://x.example/m#it");
      m.sender = "mailto:odd@example.org";
      m.to.add("mailto:nobody");
      m.to.add("mailto:%20spaced%20out@example.org");
      new (await import("../src/apps/mail/lib/model/client-support")).MailContact(
        "mailto:odd@example.org",
        mailbox,
        DataFactory,
      ).name = "Bad\u0001Name";
      return [m];
    });
    const people = await recentCorrespondents(client, account);
    expect(people).toEqual([{ email: "odd@example.org", frequency: 1, lastUsed: 0 }]);
  });
});

describe("reply drafts", () => {
  const input = (inReplyTo: string) => ({
    to: ["mira@example.org"],
    cc: [],
    subject: "Re: Garden rota",
    text: "I will.",
    inReplyTo,
  });
  it("join, stay in, send within and leave the answered conversation", async () => {
    const { client, first, thread } = await setup();
    const saved = await client.saveDraft(account, input(first));
    const draft = await client.draft(saved.iri);
    expect(draft).toMatchObject({ thread, inReplyTo: first });
    expect((await client.thread(thread)).messages.map((m) => m.draft)).toEqual([
      false,
      false,
      true,
    ]);
    const updated = await client.saveDraft(account, { ...input(first), text: "Yes." }, saved);
    expect((await client.draft(saved.iri)).inReplyTo).toBe(first);
    const sent = await client.sendDemo(saved.iri, updated.etag);
    expect(sent.thread).toBe(thread);
    const view = await client.thread(thread);
    expect(view.subject).toBe("Garden rota");
    expect(view.messages.at(-1)).toMatchObject({ demoSent: true, draft: false });

    const second = await client.saveDraft(account, input(first));
    await client.discardDraft(second);
    expect((await client.thread(thread)).messages).toHaveLength(3);
  });
  it("retries a conflicting conversation write and refuses answers across accounts", async () => {
    const { client, first, thread } = await setup();
    const save = client.store.save.bind(client.store);
    let conflicts = 1;
    vi.spyOn(client.store, "save").mockImplementation(async (loaded, dataset) => {
      if (loaded.url === thread.split("#")[0] && conflicts-- > 0)
        throw new MailError("conflict", 412);
      return save(loaded, dataset);
    });
    const saved = await client.saveDraft(account, input(first));
    expect((await client.draft(saved.iri)).thread).toBe(thread);
    conflicts = 3;
    await expect(client.saveDraft(account, input(first))).rejects.toThrow(MailError);
    vi.restoreAllMocks();
    await expect(client.saveDraft("elsewhere", input(first))).rejects.toThrow(
      "Replies must answer a message in the same account",
    );
    await expect(
      client.saveDraft(account, input(first.replace(/[^/]+\.ttl#it$/, "gone.ttl#it"))),
    ).rejects.toThrow(MailError);
  });
  it("creates the answered conversation's document when it is missing", async () => {
    const { client, first } = await setup();
    const loaded = await client.store.load(first.split("#")[0] as string);
    const fresh = `${client.root(account)}threads/fresh.ttl#it`;
    loaded.mailbox.findMessage(first)!.partOfThread = fresh;
    await client.store.save(loaded);
    const saved = await client.saveDraft(account, input(first));
    expect((await client.draft(saved.iri)).thread).toBe(fresh);
    expect((await client.thread(fresh)).messages.map((m) => m.draft)).toEqual([true]);
    const empty = await client.store.load(`${client.root(account)}messages/empty.ttl`, true);
    await client.store.save(empty);
    await expect(
      client.saveDraft(account, input(`${client.root(account)}messages/empty.ttl#it`)),
    ).rejects.toMatchObject({ code: "not-found" });
  });
  it("keeps its own conversation when the answered message has none", async () => {
    const { client, first } = await setup();
    const loaded = await client.store.load(first.split("#")[0] as string);
    loaded.mailbox.findMessage(first)!.partOfThread = undefined;
    await client.store.save(loaded);
    const saved = await client.saveDraft(account, input(first));
    const draft = await client.draft(saved.iri);
    expect(draft.thread).toMatch(/threads\/draft-/);
    expect(draft.inReplyTo).toBe(first);
    await client.discardDraft({ iri: saved.iri, etag: draft.etag });
  });
  it("refuses to send a draft filed in a conversation it does not answer", async () => {
    const { client, thread } = await setup();
    const { inReplyTo: _answer, ...plain } = input("");
    const saved = await client.saveDraft(account, plain);
    const loaded = await client.store.load(saved.iri.split("#")[0] as string);
    loaded.mailbox.findMessage(saved.iri)!.partOfThread = thread;
    await client.store.save(loaded);
    await expect(client.sendDemo(saved.iri, loaded.etag)).rejects.toThrow("Invalid draft thread");
  });
});
