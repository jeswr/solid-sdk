// AUTHORED-BY Codex GPT-6.1-Sol
import { parseNanopublications } from "@jeswr/pkg-memory";
import { expect, it, vi } from "vitest";
import { createAgentMemory } from "../src/index.js";
import { CONTAINER, harness, OWNER, QUERY } from "./helpers.js";

const input = {
  commit: "a".repeat(40),
  source: "https://example.org/registry/rules/communication-rules.yaml",
  yaml: 'rules:\n  - id: meetings\n    rule: "Prefer afternoon meetings."\n  - id: contact\n    rule: "Use email for nonurgent contact."\n',
};
it("imports once with explicit owner attribution and pinned revision, then recalls only after approval", async () => {
  const h = await harness();
  const proposal = await h.memory.importCommunicationRules(input);
  const data = await parseNanopublications(proposal.trig);
  expect(data.nanopubs).toHaveLength(2);
  for (const np of data.nanopubs)
    expect(np).toMatchObject({
      epistemic: "SelfReportedExplicit",
      validity: "Current",
      attributedTo: [OWNER],
    });
  expect(proposal.trig).toContain(`communication-rules.yaml@${input.commit}`);
  expect(proposal.trig).toContain(input.source);
  expect(await h.memory.recall(QUERY)).toEqual([]);
  await h.memory.approveRemember(proposal.id, await h.sign(proposal));
  expect(await h.memory.recall(QUERY)).toHaveLength(2);
  const queue = vi.fn();
  const restarted = createAgentMemory({ ...h.options, queueApproval: queue });
  expect(
    await restarted.importCommunicationRules({
      ...input,
      commit: "b".repeat(40),
      yaml: "rules: []",
    }),
  ).toEqual(proposal);
  expect(queue).not.toHaveBeenCalled();
  expect(
    (await h.storage.list(CONTAINER)).items
      .filter((e) => e.kind === "resource")
      .map((e) => e.url)
      .sort(),
  ).toEqual([proposal.target, `${proposal.target}.approval.json`]);
});
it("recovers the original pending rules after an interrupted approval evidence write", async () => {
  const h = await harness();
  const item = await h.memory.importCommunicationRules(input);
  const approval = await h.sign(item);
  const write = vi.spyOn(h.storage, "write").mockRejectedValueOnce(new Error("offline"));
  await expect(h.memory.approveRemember(item.id, approval)).rejects.toThrow("offline");
  write.mockRestore();
  expect(await (await h.storage.read(item.target)).text()).toBe(item.trig);
  expect(await h.memory.recall(QUERY)).toEqual([]);
  const queueApproval = vi.fn();
  const restarted = createAgentMemory({ ...h.options, queueApproval });
  expect(await restarted.importCommunicationRules({ ...input, commit: "b".repeat(40) })).toEqual(
    item,
  );
  expect(queueApproval).toHaveBeenCalledExactlyOnceWith(item);
  await restarted.approveRemember(item.id, approval);
  expect(await restarted.recall(QUERY)).toHaveLength(2);
  await restarted.importCommunicationRules(input);
  expect(queueApproval).toHaveBeenCalledOnce();
});
it("preserves conflicting pending and copied rules without requeueing", async () => {
  const h = await harness();
  const item = await h.memory.importCommunicationRules(input);
  await h.storage.create(CONTAINER, `${item.trig}\n# changed\n`, {
    name: item.target.split("/").at(-1),
    contentType: "application/trig",
  });
  const queueApproval = vi.fn();
  const restarted = createAgentMemory({ ...h.options, queueApproval });
  await expect(restarted.importCommunicationRules(input)).rejects.toThrow("Conflicting");
  expect(queueApproval).not.toHaveBeenCalled();
  expect(await (await h.storage.read(item.id)).text()).toBe(item.trig);
});
it("deduplicates concurrent imports across instances and requeues pending imports after restart", async () => {
  const h = await harness();
  const second = createAgentMemory(h.options);
  const [left, right] = await Promise.all([
    h.memory.importCommunicationRules(input),
    second.importCommunicationRules(input),
  ]);
  expect(left).toEqual(right);
  expect((await h.storage.list(`${CONTAINER}pending/`)).items).toHaveLength(1);
  const queue = vi.fn();
  expect(
    await createAgentMemory({ ...h.options, queueApproval: queue }).importCommunicationRules(input),
  ).toEqual(left);
  expect(queue).toHaveBeenCalledWith(left);
});
it("preserves pending imports after queue failure so the original content can be requeued", async () => {
  const h = await harness({
    queueApproval: async () => {
      throw new Error("offline queue");
    },
  });
  await expect(h.memory.importCommunicationRules(input)).rejects.toThrow("offline queue");
  const queue = vi.fn();
  const result = await createAgentMemory({
    ...h.options,
    queueApproval: queue,
  }).importCommunicationRules(input);
  expect(result.nanopublications).toHaveLength(2);
  expect(queue).toHaveBeenCalledOnce();
});
it.each([
  "rules: []",
  "rules: [one]",
  "rules: [{id: same, rule: a}, {id: same, rule: b}]",
  "rules: [{id: a, rule: 12}]",
  "rules: [{id: a, rule: b, secret: unhandled}]",
  "rules: [",
  "rules: []\nrules: []",
  "rules: &alias [{id: a, rule: b}, *alias]",
  "rules: [{id: a, rule: !!unknown text}]",
])("rejects unsupported YAML atomically: %s", async (yaml) => {
  const h = await harness();
  await expect(h.memory.importCommunicationRules({ ...input, yaml })).rejects.toThrow();
  expect((await h.storage.list(`${CONTAINER}pending/`)).items).toHaveLength(0);
});
it("rejects unpinned sources and oversized import input", async () => {
  const h = await harness();
  await expect(h.memory.importCommunicationRules({ ...input, commit: "main" })).rejects.toThrow(
    "full source commit",
  );
  await expect(
    h.memory.importCommunicationRules({ ...input, yaml: " ".repeat(1_048_577) }),
  ).rejects.toThrow("size limit");
});

it("does not reimport if approval finishes between the existence check and pending create", async () => {
  const h = await harness();
  const original = await h.memory.importCommunicationRules(input);
  const approval = await h.sign(original);
  await h.memory.approveRemember(original.id, approval);
  const existing = await h.storage.read(original.target);
  const originalBytes = await existing.text();
  const originalEtag = existing.etag as string;
  // Simulate the approved copy appearing after this instance observed no previous import.
  await h.storage.delete(original.target, { ifMatch: originalEtag });
  const create = h.storage.create.bind(h.storage);
  let restored = false;
  h.storage.create = async (parent, body, options) => {
    if (!restored && parent.endsWith("pending/")) {
      restored = true;
      await create(CONTAINER, originalBytes, {
        name: original.target.split("/").at(-1),
        contentType: "application/trig",
      });
    }
    return create(parent, body, options);
  };
  const queue = vi.fn();
  const restarted = createAgentMemory({ ...h.options, queueApproval: queue });
  const actual = await restarted.importCommunicationRules({
    ...input,
    commit: "b".repeat(40),
    yaml: "rules: [{id: changed, rule: Different rule}]",
  });
  expect(actual).toEqual(original);
  expect(queue).not.toHaveBeenCalled();
  expect((await h.storage.list(`${CONTAINER}pending/`)).items).toHaveLength(0);
});

it("keeps imported nanopub identifiers distinct across owners and import agents", async () => {
  const h = await harness();
  const original = await h.memory.importCommunicationRules(input);
  const otherOwner = await harness({ ownerWebId: "https://example.org/people/morgan#me" });
  const otherAgent = await harness({ agentId: "https://example.org/agents/another" });
  const ownerImport = await otherOwner.memory.importCommunicationRules(input);
  const agentImport = await otherAgent.memory.importCommunicationRules(input);
  expect(
    new Set([
      ...original.nanopublications,
      ...ownerImport.nanopublications,
      ...agentImport.nanopublications,
    ]).size,
  ).toBe(6);
});
it("gives an import after a refused one an address of its own", async () => {
  const refused = new Set<string>();
  const h = await harness({ loadRefused: async () => refused });
  const first = await h.memory.importCommunicationRules(input);
  await h.memory.approveRemember(first.id, await h.sign(first));
  refused.add(first.id);
  expect(await h.memory.recall(QUERY)).toEqual([]);
  const second = await h.memory.importCommunicationRules(input);
  expect(second.id).not.toBe(first.id);
  await h.memory.approveRemember(second.id, await h.sign(second));
  expect((await h.memory.recall(QUERY)).map(({ resource }) => resource)).toEqual([
    second.target,
    second.target,
  ]);
  // Still once per owner, and another refusal moves it on again.
  expect((await h.memory.importCommunicationRules(input)).id).toBe(second.id);
  refused.add(second.id);
  const third = await h.memory.importCommunicationRules(input);
  expect([first.id, second.id]).not.toContain(third.id);
});
