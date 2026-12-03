// AUTHORED-BY Claude Opus 5.5
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { MailClient, recentCorrespondents } from "../src/apps/mail/lib/client";
import { MailboxDataset } from "../src/apps/mail/lib/model";
import { MailContact } from "../src/apps/mail/lib/model/client-support";
import { createDemoPod } from "../src/lib/demo-pod/pod";

vi.mock("../src/apps/mail/lib/address/format", async (original) => {
  const actual = await original<typeof import("../src/apps/mail/lib/address/format")>();
  return {
    ...actual,
    recipient: (value: Parameters<typeof actual.recipient>[0]) => {
      if (value.email === "boom@example.org") throw new TypeError("unexpected");
      return actual.recipient(value);
    },
  };
});

const root = "https://correspondents.demo.pod/";

function message(id: string, to: string, name?: string) {
  const mailbox = new MailboxDataset(new Store(), DataFactory);
  const m = mailbox.createMessage(`https://x.example/${id}#it`);
  m.sender = "mailto:me@example.org";
  m.to.add(to);
  if (name) new MailContact(to, mailbox, DataFactory).name = name;
  return m;
}

describe("recentCorrespondents", () => {
  it("takes a name from a later message when the first one had none", async () => {
    const client = new MailClient(createDemoPod({ root }).fetch, root);
    vi.spyOn(client, "ownerAddresses").mockResolvedValue(["me@example.org"]);
    vi.spyOn(client, "folderSample").mockResolvedValue([
      message("a", "mailto:kit@example.org"),
      message("b", "mailto:kit@example.org", "Kit Moss"),
      message("c", "mailto:kit@example.org", "Other Name"),
    ]);
    const people = await recentCorrespondents(client, "personal");
    expect(people).toEqual([
      { email: "kit@example.org", name: "Kit Moss", frequency: 3, lastUsed: 0 },
    ]);
  });

  it("does not swallow errors other than address errors", async () => {
    const client = new MailClient(createDemoPod({ root }).fetch, root);
    vi.spyOn(client, "ownerAddresses").mockResolvedValue([]);
    vi.spyOn(client, "folderSample").mockResolvedValue([message("d", "mailto:boom@example.org")]);
    await expect(recentCorrespondents(client, "personal")).rejects.toThrow("unexpected");
  });
});
