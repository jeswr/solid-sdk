// AUTHORED-BY Claude Opus 5.5

import type { AgentMemory } from "@jeswr/agent-memory";
import { expect, it, vi } from "vitest";
import { CONTAINER, harness, OWNER, QUERY } from "../../../packages/agent-memory/test/helpers.js";
import {
  checkRememberFact,
  createRememberCommand,
  guardRememberQueue,
  MAX_REMEMBER_FACT_LENGTH,
  RememberNotQueuedError,
  rememberClaim,
} from "../src/remember-command.js";

const TURN = "https://example.org/pod/agent/conversations/c1/0.ttl";
const PENDING = `${CONTAINER}pending/`;

async function fixture() {
  const h = await harness();
  const propose = vi.spyOn(h.memory, "proposeRemember");
  const command = createRememberCommand({ memory: h.memory, ownerWebId: OWNER });
  const pending = async () =>
    (await h.storage.list(PENDING)).items.filter((member) => member.kind !== "container");
  return { ...h, propose, command, pending };
}

it("stages one owner turn as a self-reported pending proposal that recall sees once approved", async () => {
  const { command, queue, pending, memory, sign, storage } = await fixture();
  const proposal = await command.handle({
    url: TURN,
    author: OWNER,
    text: "/remember I prefer afternoon meetings",
  });
  expect(proposal?.kind).toBe("remember");
  expect(proposal?.id.startsWith(PENDING)).toBe(true);
  expect(proposal?.trig).toContain("SelfReportedExplicit");
  expect(proposal?.trig).toContain("I prefer afternoon meetings");
  expect(proposal?.trig).not.toContain("Inferred");
  expect(await pending()).toHaveLength(1);
  expect([...queue.proposals.keys()]).toEqual([proposal?.id]);
  if (!proposal) throw new Error("Expected a proposal");

  expect(await memory.recall(QUERY)).toEqual([]);
  const target = await memory.approveRemember(proposal.id, await sign(proposal));
  expect(target).toBe(proposal.target);
  expect(await pending()).toHaveLength(0);
  const members = (await storage.list(CONTAINER)).items.map((member) => member.url);
  expect(members).toContain(target);
  expect(members).toContain(`${target}.approval.json`);
  const recalled = await memory.recall(QUERY);
  expect(recalled.map((entry) => entry.resource)).toEqual([target]);
  expect(
    recalled[0]?.dataset
      .getQuads(null, null, null, null)
      .some((q) => q.object.value.includes("I prefer afternoon meetings")),
  ).toBe(true);
});

it("passes the owner-conversation origin and preference fact to memory", async () => {
  const { command, propose } = await fixture();
  await command.handle({ url: TURN, author: OWNER, text: "/remember\n  Tea, not coffee \n" });
  expect(propose).toHaveBeenCalledWith({
    fact: { template: "preference", value: { propertyID: "note", value: "Tea, not coffee" } },
    categories: ["pd:Preference"],
    origin: { kind: "owner-conversation", source: TURN, quote: "Tea, not coffee" },
  });
});

it("ignores a turn whose verified author is not the owner", async () => {
  const { command, propose, pending } = await fixture();
  for (const author of ["https://example.org/agents/assistant", `${OWNER}x`, ""])
    expect(
      await command.handle({ url: TURN, author, text: "/remember I prefer afternoon meetings" }),
    ).toBeUndefined();
  expect(propose).not.toHaveBeenCalled();
  expect(await pending()).toHaveLength(0);
});

it("ignores owner turns that are not the command", async () => {
  const { command, propose } = await fixture();
  for (const text of [
    "I prefer afternoon meetings",
    "/rememberance of things past",
    " /remember leading space",
    "please /remember this",
    "/stop",
  ])
    expect(await command.handle({ url: TURN, author: OWNER, text })).toBeUndefined();
  expect(propose).not.toHaveBeenCalled();
});

it("rejects a command with nothing to remember, without a write", async () => {
  const { command, propose, pending } = await fixture();
  for (const text of ["/remember", "/remember ", "/remember \n\t "])
    await expect(command.handle({ url: TURN, author: OWNER, text })).rejects.toThrow(
      "Nothing to remember",
    );
  expect(propose).not.toHaveBeenCalled();
  expect(await pending()).toHaveLength(0);
});

it("does not stage a second proposal for a repeated turn URL", async () => {
  const { command, propose, pending } = await fixture();
  const turn = { url: TURN, author: OWNER, text: "/remember I prefer afternoon meetings" };
  const [first, concurrent] = await Promise.all([command.handle(turn), command.handle(turn)]);
  const again = await command.handle(turn);
  expect(concurrent).toEqual(first);
  expect(again).toEqual(first);
  expect(propose).toHaveBeenCalledTimes(1);
  expect(await pending()).toHaveLength(1);
  await expect(command.handle({ ...turn, text: "/remember something else" })).rejects.toThrow(
    "Turn text changed",
  );
  expect(propose).toHaveBeenCalledTimes(1);
  // A different turn with the same text is a new statement by the owner.
  await command.handle({ ...turn, url: `${TURN}-2` });
  expect(propose).toHaveBeenCalledTimes(2);
});

it("lets the host retry a turn whose proposal failed", async () => {
  const proposeRemember = vi
    .fn<AgentMemory["proposeRemember"]>()
    .mockRejectedValueOnce(new Error("pod unavailable"))
    .mockResolvedValueOnce({ kind: "remember" } as Awaited<
      ReturnType<AgentMemory["proposeRemember"]>
    >);
  const command = createRememberCommand({ memory: { proposeRemember }, ownerWebId: OWNER });
  const turn = { url: TURN, author: OWNER, text: "/remember x" };
  await expect(command.handle(turn)).rejects.toThrow("pod unavailable");
  await expect(command.handle(turn)).resolves.toEqual({ kind: "remember" });
  expect(proposeRemember).toHaveBeenCalledTimes(2);
});

it("documents why the queue guard is needed: an unguarded queue failure is retried and stages twice", async () => {
  // createAgentMemory stages before it queues and does not roll back (review M1).
  let fail = true;
  const h = await harness({
    queueApproval: async () => {
      if (fail) {
        fail = false;
        throw new Error("queue disk full");
      }
    },
  });
  const command = createRememberCommand({ memory: h.memory, ownerWebId: OWNER });
  const turn = { url: TURN, author: OWNER, text: "/remember I prefer afternoon meetings" };
  await expect(command.handle(turn)).rejects.toThrow("queue disk full");
  await command.handle(turn);
  const staged = (await h.storage.list(PENDING)).items.filter((m) => m.kind !== "container");
  expect(staged).toHaveLength(2);
});

it("does not stage a second proposal after a guarded queue failure, and names the pending resource", async () => {
  const queued: string[] = [];
  let fail = true;
  const h = await harness({
    queueApproval: guardRememberQueue(async (proposal) => {
      if (fail) {
        fail = false;
        throw new Error("queue disk full");
      }
      queued.push(proposal.id);
    }),
  });
  const propose = vi.spyOn(h.memory, "proposeRemember");
  const command = createRememberCommand({ memory: h.memory, ownerWebId: OWNER });
  const turn = { url: TURN, author: OWNER, text: "/remember I prefer afternoon meetings" };
  const error = await command.handle(turn).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(RememberNotQueuedError);
  if (!(error instanceof RememberNotQueuedError)) throw error;
  expect((error.cause as Error).message).toBe("queue disk full");
  const staged = (await h.storage.list(PENDING)).items.filter((m) => m.kind !== "container");
  expect(staged.map((m) => m.url)).toEqual([error.pending]);
  expect(error.proposal.id).toBe(error.pending);
  // The repeat rejects with the same error and stages nothing.
  await expect(command.handle(turn)).rejects.toBe(error);
  expect(propose).toHaveBeenCalledTimes(1);
  expect((await h.storage.list(PENDING)).items.filter((m) => m.kind !== "container")).toHaveLength(
    1,
  );
  expect(queued).toEqual([]);
  expect(() => guardRememberQueue(undefined as never)).toThrow("Missing approval queue");
});

it("refuses facts over the quote limit, without a write and with a clear error", async () => {
  const { command, propose, pending } = await fixture();
  const long = "x".repeat(MAX_REMEMBER_FACT_LENGTH + 1);
  await expect(
    command.handle({ url: TURN, author: OWNER, text: `/remember ${long}` }),
  ).rejects.toThrow(`at most ${MAX_REMEMBER_FACT_LENGTH} characters`);
  expect(propose).not.toHaveBeenCalled();
  expect(await pending()).toHaveLength(0);
  // The limit counts code points, so 300 astral characters are accepted.
  const astral = "\u{1F375}".repeat(MAX_REMEMBER_FACT_LENGTH);
  await command.handle({ url: TURN, author: OWNER, text: `/remember ${astral}` });
  expect(propose).toHaveBeenCalledTimes(1);
});

it("refuses invisible facts and control or bidi-override characters before staging", async () => {
  const { command, propose, pending } = await fixture();
  for (const fact of ["\u200b", "\u200b\u00a0\u2060"])
    await expect(
      command.handle({ url: TURN, author: OWNER, text: `/remember ${fact}` }),
    ).rejects.toThrow("Nothing to remember");
  for (const fact of ["a\u0000b", "red \u001b[31m", "x\u007f", "abc\u202edef", "a\u2066b"])
    await expect(
      command.handle({ url: TURN, author: OWNER, text: `/remember ${fact}` }),
    ).rejects.toThrow("control characters");
  expect(propose).not.toHaveBeenCalled();
  expect(await pending()).toHaveLength(0);
  // Tabs, line breaks and joiners inside an emoji are kept.
  await command.handle({
    url: TURN,
    author: OWNER,
    text: "/remember a\tb\r\nc \u{1F469}\u200d\u{1F4BB}",
  });
  expect(propose).toHaveBeenCalledTimes(1);
});

it("never evicts an in-flight proposal", async () => {
  const resolvers: Array<() => void> = [];
  const proposeRemember = vi.fn(
    () =>
      new Promise<never>((resolve) => {
        resolvers.push(() => resolve({ kind: "remember" } as never));
      }),
  );
  const command = createRememberCommand({
    memory: { proposeRemember },
    ownerWebId: OWNER,
    maxTurns: 1,
  });
  const a = { url: `${TURN}-a`, author: OWNER, text: "/remember a" };
  const first = command.handle(a);
  const second = command.handle({ ...a, url: `${TURN}-b` });
  const repeat = command.handle(a);
  expect(proposeRemember).toHaveBeenCalledTimes(2);
  for (const resolve of resolvers) resolve();
  await Promise.all([first, second, repeat]);
  proposeRemember.mockImplementation(async () => ({ kind: "remember" }) as never);
  // Once settled, the record shrinks back to maxTurns.
  await command.handle({ ...a, url: `${TURN}-c` });
  await command.handle(a);
  expect(proposeRemember).toHaveBeenCalledTimes(4);
});

it("forgets the oldest turn URLs beyond maxTurns", async () => {
  const proposeRemember = vi.fn(async () => ({ kind: "remember" }) as never);
  const command = createRememberCommand({
    memory: { proposeRemember },
    ownerWebId: OWNER,
    maxTurns: 2,
  });
  for (const n of [1, 2, 3, 1])
    await command.handle({ url: `${TURN}-${n}`, author: OWNER, text: "/remember x" });
  expect(proposeRemember).toHaveBeenCalledTimes(4);
  await command.handle({ url: `${TURN}-1`, author: OWNER, text: "/remember x" });
  expect(proposeRemember).toHaveBeenCalledTimes(4);
});

it("refuses invalid configuration and turn URLs", async () => {
  const memory = { proposeRemember: vi.fn() };
  expect(() => createRememberCommand({ memory, ownerWebId: "not an iri" })).toThrow(TypeError);
  expect(() => createRememberCommand({ memory: {} as typeof memory, ownerWebId: OWNER })).toThrow(
    "Missing owner memory",
  );
  for (const maxTurns of [0, 1.5, Number.NaN])
    expect(() => createRememberCommand({ memory, ownerWebId: OWNER, maxTurns })).toThrow(
      RangeError,
    );
  const command = createRememberCommand({ memory, ownerWebId: OWNER });
  await expect(
    command.handle({ url: "relative/0.ttl", author: OWNER, text: "/remember x" }),
  ).rejects.toThrow("Turn URL must be an IRI");
  expect(memory.proposeRemember).not.toHaveBeenCalled();
});

it("exposes its fact check and claim for the daemon's conversation watcher", () => {
  expect(checkRememberFact("Tea, not coffee")).toBeUndefined();
  expect(checkRememberFact(" \u200B ")).toBe("empty");
  expect(checkRememberFact("tea\u2066")).toBe("control");
  expect(checkRememberFact("x".repeat(MAX_REMEMBER_FACT_LENGTH + 1))).toBe("too-long");
  expect(rememberClaim(TURN, "Tea")).toEqual({
    fact: { template: "preference", value: { propertyID: "note", value: "Tea" } },
    categories: ["pd:Preference"],
    origin: { kind: "owner-conversation", source: TURN, quote: "Tea" },
  });
});
