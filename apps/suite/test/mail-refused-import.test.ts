// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { PrivateContainerError } from "../src/lib/private-container-error";

const message = (id: string) =>
  `From a@example.org Thu Jan 01 00:00:00 2026\nMessage-ID: <${id}@example.org>\nFrom: a@example.org\nSubject: ${id}\n\nHello\n`;
async function* mailbox() {
  yield new TextEncoder().encode([message("one"), message("two")].join("\n"));
}

it("stops an import when the folder can't be private, unless some mail is there already", async () => {
  const refusing = (from: string) => {
    const pod = createDemoPod({ root: "https://refused.example/" });
    const client = new MailClient(pod.fetch, pod.root);
    const save = client.store.save.bind(client.store);
    vi.spyOn(client.store, "save").mockImplementation(async (loaded) => {
      if (loaded.url.includes(from)) throw new PrivateContainerError(loaded.url);
      return save(loaded);
    });
    return client.importMailbox("work", mailbox());
  };
  await expect(refusing("messages/")).rejects.toBeInstanceOf(PrivateContainerError);
  expect(await refusing("two")).toMatchObject({ messages: 1, failed: 1 });
});
