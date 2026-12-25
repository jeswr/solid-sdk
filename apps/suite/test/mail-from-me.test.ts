// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";

async function* mbox(...messages: string[]) {
  yield new TextEncoder().encode(
    messages.map((m) => `From x@example.org Thu Jan 01 00:00:00 2026\n${m}`).join("\n"),
  );
}
const message = (id: string, from: string, to: string) =>
  `Message-ID: <${id}@example.org>\nFrom: ${from}\nTo: ${to}\nDate: Thu, 01 Jan 2026 10:00:00 +0000\nSubject: ${id}\nX-Gmail-Labels: Inbox\n\nHello\n`;

it("says a message is the reader's from its address, never from the sender's name", async () => {
  const pod = createDemoPod({ root: "https://from.example/" });
  const client = new MailClient(pod.fetch, pod.root);
  await client.importMailbox(
    "imported",
    mbox(
      message("mine", "Sam Hill <SAM@example.org>", "Nora <nora@example.org>"),
      message("named", '"Me" <pat@example.org>', "Sam Hill <sam@example.org>"),
    ),
  );
  await client.editOwnerAddresses("imported", { add: ["sam@example.org"] });
  const inbox = folderIriFromKey(client.root("imported"), "inbox");
  const { items } = await client.threads("imported", inbox);
  const row = (subject: string) => items.find((item) => item.subject === subject);
  expect(row("mine")).toMatchObject({ participants: ["me"], recipients: ["Nora"] });
  // Someone else who calls themselves "me" is shown by their address and isn't the reader.
  expect(row("named")).toMatchObject({ participants: ["pat@example.org"] });
  expect(row("named")?.recipients).toBeUndefined();
  const open = async (subject: string) =>
    (await client.thread(row(subject)?.iri as string)).messages[0];
  expect(await open("mine")).toMatchObject({ fromMe: true, from: "me <SAM@example.org>" });
  expect(await open("named")).toMatchObject({ fromMe: false, from: "pat@example.org" });
});
