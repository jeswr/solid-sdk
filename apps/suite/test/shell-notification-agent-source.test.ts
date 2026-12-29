// AUTHORED-BY Codex GPT-6.1-Sol
import { exampleRecords } from "@jeswr/agent-model/testing";
import { beforeEach, expect, it, vi } from "vitest";
import { collection } from "../src/apps/agent/lib/collections";
import { createAgentNotificationSource } from "../src/shell/notifications/agent-source";
import type { SuiteAccount } from "../src/shell/session/types";

const mocks = vi.hoisted(() => ({
  discover: vi.fn(),
  client: vi.fn(),
  audit: vi.fn(),
  proposals: vi.fn(),
  approvals: vi.fn(),
  outbox: vi.fn(),
  verify: vi.fn(),
  memories: vi.fn(),
}));
vi.mock("../src/apps/agent/lib/memory", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/memory")>()),
  readMemoryRequests: mocks.memories,
}));
vi.mock("../src/apps/agent/lib/paths", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/paths")>()),
  discoverWorkspace: mocks.discover,
}));
vi.mock("../src/apps/agent/lib/client", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/client")>()),
  createAgentClient: mocks.client,
}));
vi.mock("../src/apps/agent/lib/readers", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/readers")>()),
  readAudit: mocks.audit,
  readProposals: mocks.proposals,
  readApprovals: mocks.approvals,
  readOutbox: mocks.outbox,
}));
vi.mock("../src/apps/agent/lib/verify", () => ({ createAgentVerifier: mocks.verify }));

import { AgentReadError } from "../src/apps/agent/lib/client";

const account: SuiteAccount = {
  id: "agent-source",
  webId: "https://pod.example/profile#me",
  storageUrl: "https://pod.example/",
  name: "Owner",
  kind: "solid",
};
const loaded = <T>(record: T) => ({
  record,
  url: "https://pod.example/record",
  etag: null,
  verified: "unchecked" as const,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.discover.mockResolvedValue("https://pod.example/agent/");
  mocks.client.mockReturnValue({});
  mocks.audit.mockResolvedValue([]);
  mocks.proposals.mockResolvedValue(collection([]));
  mocks.approvals.mockResolvedValue(collection([]));
  mocks.outbox.mockResolvedValue(collection([]));
  mocks.memories.mockResolvedValue(collection([]));
});
const proposalAt = (name: string, parameters = {}) => ({
  ...exampleRecords["action-proposal"],
  id: `https://pod.example/agent/proposals/${name}.ttl`,
  intent: { ...exampleRecords["action-proposal"].intent, parameters },
  createdAt: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 60000).toISOString(),
});
it("tells of things to remember, and counts what the Approvals badge counts", async () => {
  const memory = (name: string, fact?: string) => ({
    id: `https://pod.example/agent/memory/pending/${name}.trig`,
    termsDigest: name,
    memory: fact && { fact },
    at: fact && "2026-12-01T09:00:00Z",
  });
  mocks.memories.mockResolvedValue(
    collection([
      loaded(memory("tea", "I like tea")),
      loaded(memory("odd")),
      loaded(memory("done", "I like cake")),
    ]),
  );
  mocks.approvals.mockResolvedValue(
    collection([
      loaded({
        approves: memory("done").id,
        termsDigest: "done",
        decision: "approve",
        verification: "verified",
        createdAt: new Date(Date.now() - 1000).toISOString(),
        expires: new Date(Date.now() + 60000).toISOString(),
      }),
    ]),
  );
  // The permissions forbid this one, so there is nothing for the owner to answer.
  mocks.proposals.mockResolvedValue(
    collection([loaded(proposalAt("reply")), loaded(proposalAt("never", { prohibited: true }))]),
  );
  const list = () =>
    createAgentNotificationSource(account, vi.fn()).list(new AbortController().signal);
  const items = await list();
  expect(items.map(({ title, href }) => [title, href])).toEqual([
    ["Your agent needs approval", "/agent/approvals/reply"],
    ["Remember that you like tea", "/agent/approvals/tea"],
    ["Your agent wants to remember something", "/agent/approvals/odd"],
  ]);
  expect(items[1]?.createdAt).toEqual(new Date("2026-12-01T09:00:00Z"));
  // Memories that can't be read don't hide the rest.
  mocks.memories.mockRejectedValue(new Error("offline"));
  expect(await list()).toHaveLength(1);
});
it("projects sent activity and pending approvals using the agent's verified queue", async () => {
  const proposal = {
    ...exampleRecords["action-proposal"],
    id: "https://pod.example/agent/proposals/reply.ttl",
    createdAt: new Date(Date.now() - 1000).toISOString(),
    validUntil: new Date(Date.now() + 60000).toISOString(),
  };
  mocks.proposals.mockResolvedValue(collection([loaded(proposal)]));
  mocks.audit.mockResolvedValue([
    loaded({
      at: proposal.createdAt,
      hash: "sent",
      record: { type: "transmission", status: "sent", proposal: proposal.id },
    }),
    loaded({
      at: proposal.createdAt,
      hash: "refused",
      record: { type: "transmission", status: "refused" },
    }),
  ]);
  const source = createAgentNotificationSource(account, vi.fn());
  expect(source.id).toBe("agent:agent-source");
  const items = await source.list(new AbortController().signal);
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({
    category: "agent-action",
    target: { id: proposal.id, title: "Agent activity" },
    href: "/agent/activity",
  });
  expect(items[1]).toMatchObject({
    category: "agent-approval",
    blocking: true,
    href: "/agent/approvals/reply",
  });
  expect(mocks.verify).toHaveBeenCalledWith(expect.objectContaining({ webId: account.webId }));
});
it("treats unavailable optional agent workspaces and reads as no agent", async () => {
  const source = createAgentNotificationSource(account, vi.fn());
  expect(source.optional).toBe(true);
  mocks.audit.mockRejectedValueOnce(new AgentReadError(404));
  expect(await source.list(new AbortController().signal)).toEqual([]);
  mocks.audit.mockRejectedValueOnce(new AgentReadError(403));
  expect(await source.list(new AbortController().signal)).toEqual([]);
  for (const message of [
    "offline",
    "Could not read workspace: 503",
    "Workspace storage URL mismatch",
  ]) {
    mocks.discover.mockRejectedValueOnce(new Error(message));
    expect(await source.list(new AbortController().signal)).toEqual([]);
  }
});
it("passes the listing signal through fetch and fences ignored cancellation", async () => {
  const fetch = vi.fn(async () => new Response());
  const abort = new AbortController();
  mocks.discover.mockImplementationOnce(async (fetch) => {
    await fetch(account.webId);
    return `${account.storageUrl}agent/`;
  });
  await createAgentNotificationSource(account, fetch).list(abort.signal);
  expect(fetch).toHaveBeenCalledWith(account.webId, { signal: abort.signal });
  mocks.audit.mockImplementationOnce(async () => {
    abort.abort();
    return [];
  });
  await expect(createAgentNotificationSource(account, fetch).list(abort.signal)).rejects.toThrow();
  mocks.discover.mockImplementationOnce(async (fetch) => {
    await fetch(account.webId);
    return `${account.storageUrl}agent/`;
  });
  await expect(createAgentNotificationSource(account, fetch).list(abort.signal)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});
