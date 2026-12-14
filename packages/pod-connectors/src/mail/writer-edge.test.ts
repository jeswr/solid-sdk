// AUTHORED-BY Claude Fable 5.2
/** Mail writer reconciliation edges: emptied threads, stale members, untitled known folders and
 * a stored thread that names a document outside the connector. Synthetic messages only. */
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { runImport } from "../core/import-runner.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_PROFILE_DOC, TEST_WEBID } from "../core/testing.js";
import type { ImportContext } from "../core/types.js";
import { rawMessage } from "../gmail/fixtures.js";
import { parseMail } from "./parse.js";
import { folderSlug, messageSlug, threadSlug } from "./paths.js";
import { MAIL_CLASSES, MailCollection } from "./vocab.js";
import { createMailWriter, type MailFolder, type MailWriter } from "./writer.js";

const ROOT = `${TEST_POD_ROOT}integrations/takeout/`;
const ME = "me@example.test";
const url = (slug: string) => `${ROOT}${slug}`;

async function withWriter(
  run: (mail: MailWriter, ctx: ImportContext) => Promise<void>,
  pod = createMemoryPod(),
  known?: readonly MailFolder[],
) {
  await runImport({
    adapter: {
      metadata: {
        id: "takeout",
        name: "T",
        tier: "C",
        authKind: "export-file",
        scopes: [],
        categories: ["mail"],
        whatYouGet: "",
        requirements: [],
      },
      fixtures: () => [],
      async import(ctx) {
        const mail = createMailWriter(ctx, ME);
        await run(mail, ctx);
        await mail.flush(known);
        return {};
      },
    },
    podWriter: createFetchPodWriter({
      adapterId: "takeout",
      webId: TEST_WEBID,
      profileDocumentUrl: TEST_PROFILE_DOC,
      podRoot: TEST_POD_ROOT,
      fetch: pod.fetch,
    }),
    mode: "demo",
  });
  return pod;
}
const raw = (id: string) =>
  Uint8Array.from(
    atob(
      rawMessage([`Message-ID: <${id}@x.test>`, "Subject: S", "", "B"])
        .replace(/-/g, "+")
        .replace(/_/g, "/"),
    ),
    (c) => c.charCodeAt(0),
  );
const item = (id: string, threadKey: string, folders: MailFolder[] = []) => ({
  raw: raw(id),
  folders,
  read: true,
  fallbackId: id,
  threadKey,
});
const iri = (id: string) => `${url(messageSlug(ME, `<${id}@x.test>`))}#it`;
const collection = (pod: ReturnType<typeof createMemoryPod>, slug: string) =>
  new MailCollection(`${url(slug)}#it`, pod.dataset(url(slug)), DataFactory);

describe("MailWriter reconciliation edges", () => {
  it("removes a thread emptied by a move and does not recreate it at flush", async () => {
    const pod = createMemoryPod();
    await withWriter(async (mail) => void (await mail.add(item("a", "old"))), pod);
    expect([...collection(pod, threadSlug(ME, "old")).members]).toEqual([iri("a")]);
    await withWriter(async (mail) => void (await mail.add(item("a", "new"))), pod);
    expect(pod.get(url(threadSlug(ME, "old")))).toBeUndefined();
    expect([...collection(pod, threadSlug(ME, "new")).members]).toEqual([iri("a")]);
  });

  it("removes a thread whose only remaining member lost its document", async () => {
    const pod = createMemoryPod();
    await withWriter(async (mail) => {
      await mail.add(item("a", "t"));
      await mail.add(item("b", "t"));
    }, pod);
    await withWriter(async (mail, ctx) => {
      // An interrupted run deleted b's document but left its thread membership.
      await ctx.remove(messageSlug(ME, "<b@x.test>"));
      await mail.add(item("a", "u"));
    }, pod);
    expect(pod.get(url(threadSlug(ME, "t")))).toBeUndefined();
    expect([...collection(pod, threadSlug(ME, "u")).members]).toEqual([iri("a")]);
  });

  it("keeps a label's title when the source lists the folder without one", async () => {
    const pod = await withWriter(
      async (mail) => void (await mail.add(item("a", "t", [{ key: "Label_1", title: "Work" }]))),
      createMemoryPod(),
      [
        { key: "Label_1", title: "" },
        { key: "Label_2", title: "" },
      ],
    );
    expect(collection(pod, folderSlug(ME, "Label_1")).title).toBe("Work");
    // An untitled, empty custom folder is never created.
    expect(pod.get(url(folderSlug(ME, "Label_2")))).toBeUndefined();
  });

  it("refuses a stored thread member outside the connector", async () => {
    const pod = createMemoryPod();
    const slug = threadSlug(ME, "t");
    await withWriter(async (_mail, ctx) => {
      const dataset = new Store();
      const thread = new MailCollection(`${url(slug)}#it`, dataset, DataFactory);
      thread.types.add(MAIL_CLASSES.Conversation);
      thread.members.add("https://elsewhere.example.test/mail/messages/x.ttl#it");
      await ctx.write({
        slug,
        category: "mail",
        forClass: MAIL_CLASSES.Conversation,
        dataset,
        skipRegistration: true,
      });
    }, pod);
    await expect(
      withWriter(async (mail) => void (await mail.add(item("a", "t"))), pod),
    ).rejects.toThrow("Mail document outside the connector");
    // The stored thread keeps its inventory; the foreign document was never read or removed.
    expect([...collection(pod, slug).members]).toEqual([
      "https://elsewhere.example.test/mail/messages/x.ttl#it",
    ]);
  });
});

it("names an attachment without a file name", async () => {
  const mime = [
    "MIME-Version: 1.0",
    "Subject: S",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    "body",
    "--b",
    "Content-Type: application/octet-stream",
    "Content-Disposition: attachment",
    "Content-Transfer-Encoding: base64",
    "",
    "AAEC",
    "--b--",
    "",
  ].join("\r\n");
  const mail = await parseMail(new TextEncoder().encode(mime));
  expect(mail.attachments).toEqual([
    {
      name: "attachment",
      contentType: "application/octet-stream",
      content: new Uint8Array([0, 1, 2]),
    },
  ]);
});

it("leaves sub-containers and other files in the folders container alone", async () => {
  const pod = createMemoryPod();
  const folders = url(folderSlug(ME, "Inbox")).replace(/[^/]+$/, "");
  // Another app's resources beside the folder documents: neither is a folder to reconcile.
  const foreign = [`${folders}archive/2019.ttl`, `${folders}notes.txt`];
  for (const resource of foreign) {
    const response = await pod.fetch(resource, {
      method: "PUT",
      headers: { "content-type": resource.endsWith(".ttl") ? "text/turtle" : "text/plain" },
      body: resource.endsWith(".ttl") ? '<#it> <https://schema.org/name> "Kept".' : "Kept",
    });
    expect(response.ok).toBe(true);
  }
  const before = foreign.map((resource) => pod.get(resource));
  await withWriter(
    async (mail) => void (await mail.add(item("a", "t", [{ key: "Inbox", title: "Inbox" }]))),
    pod,
  );
  expect([...collection(pod, folderSlug(ME, "Inbox")).members]).toEqual([iri("a")]);
  // A later run that deletes the message reconciles the same listing.
  await withWriter((mail) => mail.removeMessage(messageSlug(ME, "<a@x.test>")), pod);
  expect([...collection(pod, folderSlug(ME, "Inbox")).members]).toEqual([]);
  expect(foreign.map((resource) => pod.get(resource))).toEqual(before);
  expect(
    pod
      .urls()
      .filter((resource) => resource.startsWith(folders))
      .sort(),
  ).toEqual([...foreign, url(folderSlug(ME, "Inbox"))].sort());
});
