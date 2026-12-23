// AUTHORED-BY Claude Opus 5.6
/**
 * Mail imported before system folders were named `system%3A…` lists them with a literal colon. It
 * must open as before, and new changes must land in the same folders.
 */
import { expect, it } from "vitest";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { MailStore } from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT } from "../src/lib/demo-pod/seed";
import { mailboxChunks } from "./fixtures/mail-mbox";

const account = "imported";

/** Imports with today's names, then moves every system folder back to the older spelling. */
async function olderMailbox() {
  const written = createDemoPod({ root: DEMO_ROOT });
  await new MailClient(written.fetch, DEMO_ROOT).importMailbox(account, mailboxChunks(12), {
    mintId: () => "fallback",
  });
  const pod = createDemoPod({ root: DEMO_ROOT });
  const older = (text: string) => text.replaceAll("system%3A", "system:");
  const copy = async (url: string): Promise<void> => {
    const response = await written.fetch(url);
    const body = await response.text();
    if (!url.endsWith("/")) {
      const put = await pod.fetch(older(url), {
        method: "PUT",
        headers: { "content-type": response.headers.get("content-type") ?? "text/turtle" },
        body: older(body),
      });
      expect(put.ok).toBe(true);
      return;
    }
    for (const child of await new MailStore(written.fetch, DEMO_ROOT).list(url)) await copy(child);
  };
  await copy(`${DEMO_ROOT}mail/`);
  const requests: string[] = [];
  const client = new MailClient(async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    requests.push(`${method} ${input instanceof Request ? input.url : String(input)}`);
    return pod.fetch(input, init);
  }, DEMO_ROOT);
  const folder = (key: string) => folderIriFromKey(client.root(account), key);
  return { pod, client, folder, requests };
}

it("opens the Inbox before and after the folders are listed", async () => {
  const { client, folder } = await olderMailbox();
  const before = await client.threads(account, folder("inbox"));
  expect(before.total).toBeGreaterThan(0);
  const folders = await client.folders(account);
  expect(folders.filter((row) => row.key === "inbox")).toHaveLength(1);
  expect(folders.find((row) => row.key === "inbox")).toMatchObject({
    iri: folder("inbox"),
    total: 12,
  });
  expect((await client.threads(account, folder("inbox"))).total).toBe(before.total);
});

it("archives into one set of folders and writes the Inbox where it already is", async () => {
  const { client, folder, requests } = await olderMailbox();
  const [row] = (await client.threads(account, folder("inbox"))).items;
  const thread = await client.thread(row?.iri as string);
  const iris = thread.messages.map((message) => message.iri);
  expect((await client.archive(iris)).failed).toEqual([]);
  const folders = await client.folders(account);
  expect(folders.filter((entry) => entry.key === "inbox")).toHaveLength(1);
  expect(folders.find((entry) => entry.key === "inbox")?.total).toBe(12 - iris.length);
  expect(folders.find((entry) => entry.key === "archive")?.total).toBe(iris.length);
  expect(requests.filter((line) => /^PUT .*inbox\.ttl$/.test(line))).not.toContainEqual(
    expect.stringContaining("%3A"),
  );
});

it("never asks for the older address when no folder uses it", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const asked: string[] = [];
  const client = new MailClient(async (input, init) => {
    asked.push(input instanceof Request ? input.url : String(input));
    return pod.fetch(input, init);
  }, DEMO_ROOT);
  await client.threads(account, folderIriFromKey(client.root(account), "inbox"));
  await client.importMailbox(account, mailboxChunks(2), { mintId: () => "fallback" });
  // Community Solid Server answers it with 401, which would look like a lost sign-in.
  expect(asked.filter((url) => url.includes("system:"))).toEqual([]);
});
