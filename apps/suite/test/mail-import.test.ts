// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { assert, describe, expect, it, vi } from "vitest";
import {
  folderIriFromKey,
  isMailFile,
  MailClient,
  type MessageView,
  mailErrorMessage,
  mailSources,
  replyPrefill,
} from "../src/apps/mail/lib/client";
import {
  changeMessages,
  documentOf,
  folderNamed,
  introduction,
  MailError,
  type MailSource,
  mailDocument,
} from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const account = "imported";
const headers = (id: string, more: string[] = [], from = "Nora <nora@example.org>") => [
  `Message-ID: <${id}@example.org>`,
  `From: ${from}`,
  "To: Alice Wilder <alice@example.org>",
  `Subject: ${id}`,
  ...more,
];
const DATE = "Date: Tue, 01 Dec 2026 10:00:00 +0000";
const LINE = "From - Mon Dec 21 10:00:00 2026";
const mbox = (...messages: string[][]) =>
  messages.map((lines) => `${LINE}\n${lines.join("\n")}\n\nHello\n`).join("\n");
const file = (text: BlobPart, name = "mail.mbox") => new File([text], name);
function setup() {
  const pod = createDemoPod({ root: "https://import.example/" });
  const fetch = vi.fn(pod.fetch);
  const client = new MailClient(fetch, pod.root);
  const read = (files: File[]) => mailSources(files, () => {});
  return {
    client,
    fetch,
    add: (files: File[], own: string[] = []) => client.importMailbox(account, read(files), { own }),
    /** What a folder shows: subject, whether unread, and the day. */
    async shown(key: string) {
      const { items } = await client.threads(
        account,
        folderIriFromKey(client.root(account), key),
        0,
        99,
      );
      return Object.fromEntries(
        items.map((row) => [
          row.subject,
          `${row.unread ? "unread" : "read"} ${row.latest.toISOString().slice(0, 16)}`,
        ]),
      );
    },
  };
}

describe("dates", () => {
  it("keeps every message, with the best date there is", async () => {
    const { client, add, shown } = setup();
    const received = (date: string) => `Received: from a by b with SMTP;\n ${date}`;
    const result = await add([
      file(
        [
          mbox(
            headers("dated", [DATE, received("Wed, 02 Dec 2026 09:00:00 +0000")]),
            headers("received", [
              "Date: yesterday, I think",
              "Received: by somewhere without a time",
              received("Wed, 02 Dec 2026 09:30:00 +0100"),
              received("Wed, 02 Dec 2026 01:00:00 +0000"),
            ]),
            headers("separator", ["Date: ????"]),
          ),
          `From 123@xxx Thu Dec 03 10:20:30 +0200 2026\n${headers("offset").join("\n")}\n\nHello\n`,
          `From a@b Thu Dec  3 07:08 2026 -0130\n${headers("trailing").join("\n")}\n\nHello\n`,
          `From a@b Thu Xyz 03 07:08:00 2026\n${headers("undated").join("\n")}\n\nHello\n`,
          `From ${"nobody ".repeat(200)}\n${headers("nothing").join("\n")}\n\nHello\n`,
        ].join("\n"),
      ),
    ]);
    expect(result).toMatchObject({ messages: 7, failed: 0, failures: [] });
    expect(await shown("inbox")).toEqual({
      dated: "unread 2026-12-01T10:00",
      received: "unread 2026-12-02T08:30",
      separator: "unread 2026-12-21T10:00",
      offset: "unread 2026-12-03T08:20",
      trailing: "unread 2026-12-03T08:38",
      undated: "unread 1970-01-01T00:00",
      nothing: "unread 1970-01-01T00:00",
    });
    // Nothing made up is stored for one without any date, and it isn't shown as sent in 1970.
    const [undated] = await client.search(account, "subject:nothing");
    expect(undated).toHaveProperty("undated", true);
    const { iri, ...message } = (await client.thread(undated?.iri as string))
      .messages[0] as MessageView;
    expect(message.undated).toBe(true);
    const reply = await replyPrefill(client, iri, "reply");
    expect(reply.text).toMatch(/^\s*Nora <nora@example.org> wrote:/);
    const [dated] = await client.search(account, "subject:dated");
    expect(dated).not.toHaveProperty("undated");
  });
});

describe("importing again", () => {
  it("says what is there already, and changes nothing about it", async () => {
    const { client, add, shown } = setup();
    const mailbox = file(mbox(headers("one", [DATE]), headers("two", [DATE])));
    expect(await add([mailbox])).toMatchObject({ messages: 2, already: 0 });
    const iri = `${mailDocument(client.root(account), "messages", "<one@example.org>")}#it`;
    await client.file([{ iri, places: ["archive"] }]);
    await client.markRead([iri], true);
    const progress = vi.fn();
    const again = await client.importMailbox(
      account,
      mailSources([mailbox, file(mbox(headers("new", [DATE])))], () => {}),
      { onProgress: progress },
    );
    expect(again).toMatchObject({ messages: 1, already: 2, failed: 0, failures: [] });
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ messages: 1, already: 2 }));
    expect(Object.keys(await shown("inbox")).sort()).toEqual(["new", "two"]);
    expect(await shown("archive")).toEqual({ one: "read 2026-12-01T10:00" });
  });
  it("knows a message without a Message-ID by its content", async () => {
    const { add } = setup();
    const saved = file(`From: a@example.org\n${DATE}\nSubject: hi\n\nhey\n`, "one.eml");
    expect(await add([saved])).toMatchObject({ messages: 1, already: 0 });
    expect(await add([saved])).toMatchObject({ messages: 0, already: 1 });
    expect(
      await add([file(`From: a@example.org\n${DATE}\nSubject: hi\n\nho\n`, "two.eml")]),
    ).toMatchObject({ messages: 1, already: 0 });
  });
  it.each<[string, RegExp]>([
    ["its own document", /\/messages\/[^/]+\.ttl$/],
    ["its attachment", /\/attachments\//],
    ["its conversation", /\/threads\//],
    ["its label", /\/folders\/Travel/],
  ])("finishes a message whose import stopped at %s", async (_name, stopped) => {
    const { client, fetch, add, shown } = setup();
    const mailbox = file(
      mbox(
        headers("one", [
          DATE,
          "X-Gmail-Labels: Travel,Inbox",
          "MIME-Version: 1.0",
          'Content-Type: text/plain; name="a.txt"',
          "Content-Disposition: attachment",
        ]),
      ),
    );
    const answer = fetch.getMockImplementation() as typeof globalThis.fetch;
    fetch.mockImplementation(async (input, init) =>
      init?.method === "PUT" && stopped.test(String(input))
        ? new Response(null, { status: 503 })
        : answer(input, init),
    );
    const { failures, ...failed } = await add([mailbox]);
    expect(failed).toMatchObject({ messages: 0, failed: 1 });
    expect(failures).toMatchObject([{ position: 1, subject: "one", from: "Nora" }]);
    fetch.mockImplementation(answer);
    expect(await add([mailbox])).toMatchObject({ failed: 0 });
    for (const folder of ["inbox", "label:Travel"])
      expect(await shown(folder)).toEqual({ one: "read 2026-12-01T10:00" });
    const [row] = await client.search(account, "in:travel");
    const { attachments } = (await client.thread(row?.iri as string)).messages[0] ?? {};
    expect((await client.binaryFetch(attachments?.[0]?.url as string)).status).toBe(200);
  });
});

it("finishes a reply whose import stopped before it joined its conversation", async () => {
  const { client, fetch, add } = setup();
  const pod = fetch.getMockImplementation() as typeof globalThis.fetch;
  await add([file(mbox(headers("root", [DATE])))]);
  const reply = file(mbox(headers("reply", [DATE, "In-Reply-To: <root@example.org>"])));
  fetch.mockImplementation(async (input, init) =>
    init?.method === "PUT" && String(input).includes("/threads/")
      ? new Response(null, { status: 503 })
      : pod(input, init),
  );
  expect(await add([reply])).toMatchObject({ failed: 1 });
  fetch.mockImplementation(pod);
  expect(await add([reply])).toMatchObject({ already: 1 });
  expect(await client.search(account, "root")).toMatchObject([{ count: 2 }]);
  // Once more, with nothing left to finish.
  expect(await add([reply])).toMatchObject({ already: 1 });
  expect(await client.search(account, "root")).toMatchObject([{ count: 2 }]);
});

describe("mail without Gmail's labels", () => {
  it("files what the person wrote in Sent, and keeps what was read as read", async () => {
    const { client, add, shown } = setup();
    const own = "Alice Wilder <Alice@example.org>";
    const result = await add(
      [
        file(
          mbox(
            headers("read", [DATE, "X-Mozilla-Status: 0001"]),
            headers("unread", [DATE, "X-Mozilla-Status: 0000"]),
            headers("strange", [DATE, "X-Mozilla-Status: maybe"]),
            headers("starred", [DATE, "X-Mozilla-Status: 0005"]),
            headers("deleted", [DATE, "X-Mozilla-Status: 0009"]),
            headers("status", [DATE, "Status: RO"]),
            headers("old", [DATE, "Status: O"]),
            headers("mine", [DATE], own).map((line) =>
              line.startsWith("To:") ? "To: nora@example.org" : line,
            ),
            headers("group", [DATE], own).map((line) =>
              line.startsWith("To:") ? "To: Us: nora@example.org, alice@example.org;" : line,
            ),
            headers("note", [DATE], own),
            headers("nobody", [DATE], "").filter((line) => !line.startsWith("To:")),
          ),
        ),
      ],
      ["alice@example.org"],
    );
    expect(result).toMatchObject({ messages: 11, failed: 0 });
    const state = (marks: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(marks).map(([name, mark]) => [name, `${mark} 2026-12-01T10:00`]),
      );
    expect(await shown("inbox")).toEqual(
      state({
        read: "read",
        unread: "unread",
        strange: "unread",
        starred: "read",
        status: "read",
        old: "unread",
        group: "read",
        note: "read",
        nobody: "unread",
      }),
    );
    expect(await shown("sent")).toEqual(state({ mine: "read", group: "read", note: "read" }));
    expect(await shown("starred")).toEqual(state({ starred: "read" }));
    expect(await shown("trash")).toEqual(state({ deleted: "read" }));
    expect(await client.ownerAddresses(account)).toEqual(["alice@example.org"]);
    // The next import knows the address without being told.
    await add([file(mbox(headers("later", [DATE], own)))]);
    expect(await shown("sent")).toHaveProperty("later");
  });
  it("learns the person's address from where mail was delivered", async () => {
    const { add, shown } = setup();
    await add([
      file(
        mbox(
          headers("came", [
            "Delivered-To: alice@example.org",
            "Received: by mx.example.org; Tue, 1 Dec 2026 10:00:00 +0000",
            "Delivered-To: list@x.org",
            DATE,
          ]),
          headers("went", [DATE], "alice@example.org").filter((line) => !line.startsWith("To:")),
          headers("list", [DATE], "list@x.org"),
        ),
      ),
    ]);
    expect(Object.keys(await shown("sent"))).toEqual(["went"]);
    expect(Object.keys(await shown("inbox")).sort()).toEqual(["came", "list"]);
  });
  it("takes the person's address and labels only from what their own server and export wrote", async () => {
    const { add, shown, client } = setup();
    const received = "Received: by mx.example.org; Tue, 1 Dec 2026 10:00:00 +0000";
    await add([
      file(
        mbox(
          headers("first", [
            "Delivered-To: alice@example.org",
            received,
            "Delivered-To: sender@x.org",
            "X-Gmail-Labels: Sent",
            DATE,
          ]),
          headers("second", [DATE], "sender@x.org"),
        ),
      ),
    ]);
    expect(await shown("sent")).toEqual({});
    expect(await client.ownerAddresses(account)).toEqual(["alice@example.org"]);
  });
  it("learns no address from one saved message", async () => {
    const { add, client } = setup();
    const received = "Received: by mx.example.org; Tue, 1 Dec 2026 10:00:00 +0000";
    const saved = ["X-Gmail-Labels: Sent", "Delivered-To: sender@x.org", received, DATE];
    await add([file(headers("saved", saved, "sender@x.org").join("\n"), "saved.eml")]);
    expect(await client.ownerAddresses(account)).toEqual([]);
  });
  it("goes by the name of a mail app's own mailbox files", async () => {
    const { add, shown } = setup();
    await add([
      file(mbox(headers("sent", [DATE])), "Sent-1.mbox"),
      file(mbox(headers("junk", [DATE])), "Junk.mbox"),
      file(mbox(headers("trip", [DATE])), "Travel.mbox"),
    ]);
    expect(await shown("sent")).toEqual({ sent: "read 2026-12-01T10:00" });
    expect(await shown("spam")).toEqual({ junk: "unread 2026-12-01T10:00" });
    expect(await shown("inbox")).toEqual({ trip: "unread 2026-12-01T10:00" });
    expect(
      ["Sent Items (2).mbox", "drafts.mbx", "Deleted_Messages.mbox", "Archives.mbox", "mbox"].map(
        folderNamed,
      ),
    ).toEqual(["Sent", "Drafts", "Trash", "Archive", undefined]);
  });
});

describe("files", () => {
  it("imports several saved messages at once, however they were saved", async () => {
    const { client, shown } = setup();
    const text = (id: string) => `${headers(id, [DATE]).join("\r\n")}\r\n\r\nHello\r\n`;
    const files = [
      file(text("plain"), "plain.eml"),
      file(`\uFEFF${text("marked")}`, "marked.EML"),
      file(`From - Mon Dec 21 10:00:00 2026\r\n${text("wrapped")}`, "wrapped.eml"),
      file(mbox(headers("boxed", [DATE])), "mbox"),
    ];
    expect(files.every(isMailFile)).toBe(true);
    expect(isMailFile(file("", "notes.txt"))).toBe(false);
    const read = vi.fn();
    const result = await client.importMailbox(account, mailSources(files, read));
    expect(result).toMatchObject({ messages: 4, failed: 0 });
    expect(read).toHaveBeenLastCalledWith(files.reduce((sum, { size }) => sum + size, 0));
    // A message that was saved had been opened.
    expect(await shown("inbox")).toEqual({
      plain: "read 2026-12-01T10:00",
      marked: "read 2026-12-01T10:00",
      wrapped: "read 2026-12-01T10:00",
      boxed: "unread 2026-12-01T10:00",
    });
    const original = documentOf(
      `${mailDocument(client.root(account), "messages", "<plain@example.org>")}#it`,
    ).replace(".ttl", ".eml");
    expect(await (await client.binaryFetch(original)).text()).toBe(text("plain"));
  });
  it("keeps two different messages that go by one name", async () => {
    const { add, shown } = setup();
    const text = (subject: string) =>
      [
        ...headers("same", [DATE]).filter((line) => !line.startsWith("Subject")),
        `Subject: ${subject}`,
        "",
        subject,
      ].join("\n");
    const files = [file(text("one"), "one.eml"), file(text("two"), "two.eml")];
    expect(await add(files)).toMatchObject({ messages: 2, already: 0, failed: 0 });
    expect(Object.keys(await shown("inbox")).sort()).toEqual(["one", "two"]);
    expect(await add(files)).toMatchObject({ messages: 0, already: 2, failed: 0 });
  });
  it("keeps mail that differs only in its files or its day, and knows each again", async () => {
    const { add, client } = setup();
    const scan = (name: string, date: string, more: string[] = []) =>
      file(
        [
          ...more,
          ...headers("scan", [date, 'Content-Type: multipart/mixed; boundary="b"']),
          "",
          "--b",
          "Content-Type: text/plain",
          "",
          "See attached",
          "--b",
          "Content-Type: application/pdf",
          `Content-Disposition: attachment; filename="${name}"`,
          "",
          "pdf",
          "--b--",
          "",
        ].join("\n"),
        `${name}.eml`,
      );
    const files = [
      scan("1.pdf", DATE),
      scan("2.pdf", DATE),
      scan("1.pdf", DATE.replace("01", "02")),
    ];
    expect(await add(files)).toMatchObject({ messages: 3, already: 0, failed: 0 });
    // Reading it changed a line of the next export, not the message.
    const read = [scan("2.pdf", DATE, ["X-Mozilla-Status: 0001"])];
    expect(await add(read)).toMatchObject({ messages: 0, already: 1, failed: 0 });
    expect(await client.search(account, "in:inbox")).toHaveLength(3);
  });
  it("keeps a reply in its conversation when another message has its name", async () => {
    const { add, client } = setup();
    await add([file(mbox(headers("reply", [DATE])))]);
    const answer = (id: string, to: string) =>
      headers(id, [DATE, `In-Reply-To: <${to}@example.org>`]);
    const other = answer("reply", "middle").map((line) =>
      line.replace(/^Subject: .*/, "Subject: Re"),
    );
    const box = mbox(headers("start", [DATE]), answer("middle", "start"), other);
    expect(await add([file(box)])).toMatchObject({ messages: 3, failed: 0 });
    const rows = await client.search(account, "in:inbox");
    const count = async (iri: string) => (await client.filed(iri)).length;
    expect((await Promise.all(rows.map((row) => count(row.iri)))).sort()).toEqual([1, 3]);
    expect(await add([file(box)])).toMatchObject({ messages: 0, already: 3 });
  });
  it("knows a message again whatever a later export says around it", async () => {
    const { add } = setup();
    const undated = headers("undated");
    expect(await add([file(mbox(undated))])).toMatchObject({ messages: 1 });
    const later = mbox(undated).replace("Dec 21", "Dec 22");
    expect(await add([file(later)])).toMatchObject({ messages: 0, already: 1 });
    const nameless = headers("nameless", [DATE, "X-Mozilla-Status: 0000"]).slice(1);
    expect(await add([file(mbox(nameless))])).toMatchObject({ messages: 1 });
    const read = nameless.map((line) => line.replace(": 0000", ": 0001"));
    expect(await add([file(mbox(read))])).toMatchObject({ messages: 0, already: 1 });
    const counted = ["X-UIDL: 7", ...nameless];
    expect(await add([file(mbox(counted))])).toMatchObject({ messages: 0, already: 1 });
    const windows = mbox(nameless).replaceAll("\n", "\r\n");
    expect(await add([file(windows)])).toMatchObject({ messages: 0, already: 1 });
  });
  it("reads a date without a time zone the same on every computer", async () => {
    const { add, shown } = setup();
    const zoneless = [file(mbox(headers("zoneless", [DATE.replace(" +0000", "")])))];
    vi.stubEnv("TZ", "Europe/London");
    expect(await add(zoneless)).toMatchObject({ messages: 1 });
    vi.stubEnv("TZ", "America/New_York");
    expect(await add(zoneless)).toMatchObject({ messages: 0, already: 1 });
    vi.unstubAllEnvs();
    // One that can't be read with a zone added is still read.
    expect(await add([file(mbox(headers("iso", ["Date: 2026-12-01T10:00:00"])))])).toMatchObject({
      messages: 1,
    });
    expect((await shown("inbox")).iso).toContain("2026-12-01T");
  });
  // Once told apart by their bytes, then only by sender, date, subject and words: the second was lost.
  it("keeps every message that names itself in no way, however alike two of them are", async () => {
    const { add } = setup();
    const lines = (...more: string[]) => headers("alike", [DATE, ...more]).slice(1);
    const other = (from: string, to: string, message: string[]) =>
      message.map((line) => line.replace(from, to));
    const page = (address: string) => [
      ...lines("Content-Type: text/html", ""),
      `<a href="https://example.org/${address}">Read it</a>`,
    ];
    const attached = (content: string) => [
      ...lines("Content-Type: multipart/mixed; boundary=b", "", "--b", "", "Hello", "--b"),
      "Content-Type: application/octet-stream",
      "Content-Disposition: attachment; filename=a.bin",
      "Content-Transfer-Encoding: base64",
      "",
      content,
      "--b--",
    ];
    const box = [
      file(
        mbox(
          lines(),
          other("alice@", "bob@", lines()),
          page("one"),
          page("two"),
          attached("AAAA"),
          attached("BBBB"),
          other("Tue, 01 Dec", "Someday 1", lines()),
          other("Tue, 01 Dec", "Someday 2", lines()),
        ),
      ),
    ];
    expect(await add(box)).toMatchObject({ messages: 8, already: 0, failed: 0 });
    expect(await add(box)).toMatchObject({ messages: 0, already: 8 });
  });
  it("never gives a message the file that another one left when it could not be saved", async () => {
    const { add, client, fetch, shown } = setup();
    const same = (subject: string) =>
      headers("same", [DATE]).map((line) => line.replace(/^Subject: .*/, `Subject: ${subject}`));
    const document = documentOf(
      `${mailDocument(client.root(account), "messages", "<same@example.org>")}#it`,
    );
    const pod = fetch.getMockImplementation();
    assert.isDefined(pod);
    let refused = false;
    let unreadable = false;
    fetch.mockImplementation(async (input, init) => {
      if (unreadable && !init?.method && String(input) === document.replace(".ttl", ".eml"))
        return new Response("Busy", { status: 503 });
      if (!refused && init?.method === "PUT" && String(input) === document) {
        refused = true;
        return new Response(null, { status: 500 });
      }
      return pod(input, init);
    });
    const box = [file(mbox(same("one"), same("two")))];
    expect(await add(box)).toMatchObject({ messages: 1, failed: 1 });
    expect(Object.keys(await shown("inbox"))).toEqual(["two"]);
    // While that file can't be read, nobody can say whose it is.
    unreadable = true;
    expect(await add([file(mbox(same("one")))])).toMatchObject({ messages: 0, failed: 1 });
    unreadable = false;
    // The next import finishes the one that failed.
    expect(await add(box)).toMatchObject({ messages: 1, already: 1, failed: 0 });
    expect(Object.keys(await shown("inbox")).sort()).toEqual(["one", "two"]);
  });
  it("ends quietly when the person stops the import of a single file", async () => {
    const { client } = setup();
    const stop = new AbortController();
    async function* chunks() {
      stop.abort();
      yield new TextEncoder().encode("From: a@example.org\n\nHello");
    }
    const source: MailSource[] = [{ name: "a.eml", kind: "message", chunks: chunks() }];
    const result = client.importMailbox(account, source, { signal: stop.signal });
    expect(await result).toMatchObject({ messages: 0, failed: 0, aborted: true });
  });
  it("counts nothing as failed that was not read because the person stopped", async () => {
    const { client } = setup();
    const stop = new AbortController();
    const files = ["a", "b", "c", "d"].map((id) =>
      file(`${headers(id, [DATE]).join("\n")}\n\nHello`, `${id}.eml`),
    );
    const result = await client.importMailbox(
      account,
      mailSources(files, () => {}),
      {
        signal: stop.signal,
        onProgress: () => stop.abort(),
      },
    );
    expect(result).toMatchObject({ messages: 1, failed: 0, aborted: true, failures: [] });
  });
  it("files and deletes an imported draft like other mail", async () => {
    const { add, client, shown } = setup();
    await add([file(mbox(headers("plan", [DATE])), "Drafts.mbox")]);
    const [row] = await client.search(account, "in:drafts");
    assert.isDefined(row);
    const [message] = await client.filed(row.iri);
    assert.isDefined(message);
    await changeMessages(
      client.store,
      client.root(account),
      new Map([[message.iri, { places: ["trash"] }]]),
    );
    expect(await shown("drafts")).toEqual({});
    expect(Object.keys(await shown("trash"))).toEqual(["plan"]);
  });
  it("names a file that holds no mail, and imports the others", async () => {
    const { add } = setup();
    const result = await add([
      file("just notes", "notes.mbox"),
      file("PNG", "picture.eml"),
      file("From alone", "empty.eml"),
      file(`${headers("good", [DATE]).join("\n")}\n\nHello`, "good.eml"),
    ]);
    expect(result).toMatchObject({ messages: 1, failed: 3 });
    expect(result.failures).toMatchObject([
      { position: 1, subject: "notes.mbox" },
      { position: 2, subject: "picture.eml" },
      { position: 3, subject: "empty.eml" },
    ]);
    const only = add([file("just notes", "notes.mbox")]);
    await expect(only).rejects.toThrow();
    expect(mailErrorMessage(await only.catch((error: unknown) => error))).toBe(
      "This file has no mail that can be read. Choose a mailbox export or a saved message.",
    );
  });
  it("names the messages that can't be read by subject and sender", async () => {
    const { client } = setup();
    async function* large(): AsyncGenerator<Uint8Array> {
      const encode = (text: string) => new TextEncoder().encode(text);
      yield encode(mbox(headers("first", [DATE])));
      yield encode(`\n${LINE}\n${headers("huge", [DATE]).join("\n")}\n\n`);
      for (let i = 0; i < 26; i++) yield new Uint8Array(1024 * 1024).fill(120);
      yield encode(`\n${LINE}\n${headers("endless", ["X: ".padEnd(3e6, "x")]).join("\n")}\n\n`);
    }
    const saved: MailSource = { name: "huge.eml", kind: "message", chunks: large() };
    const box: MailSource = { name: "all.mbox", kind: "mailbox", chunks: large() };
    const result = await client.importMailbox(account, [box, saved]);
    expect(result).toMatchObject({ messages: 1, failed: 3 });
    expect(result.failures).toMatchObject([
      { position: 2, subject: "huge", from: "Nora" },
      { position: 3, subject: "endless", from: "Nora" },
      { position: 4, subject: "huge.eml" },
    ]);
  });
  it("says nothing of a start that says nothing", async () => {
    expect(await introduction(new Uint8Array(0))).toEqual({});
    expect(await introduction(new TextEncoder().encode("From: a@example.org"))).toEqual({
      from: "a@example.org",
    });
    const endless = new TextEncoder().encode(`X: ${"x".repeat(3e6)}`);
    expect(await introduction(endless)).toEqual({});
  });
  it("passes on a storage failure while it looks for a message stored before", async () => {
    const { client, add, fetch } = setup();
    fetch.mockResolvedValue(new Response(null, { status: 403 }));
    const { failures } = await add([
      file(`Date: x\n\nHello`, "one.eml"),
      file(`Date: x\n\nHello 2`, "two.eml"),
    ]);
    expect(failures.map(({ error }) => error)).toEqual([
      expect.any(MailError),
      expect.any(MailError),
    ]);
    expect(failures[0]).not.toHaveProperty("subject");
    expect(client.store).toBeDefined();
  });
});
