// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { type Gateway, GatewayError, type ModelCall } from "@jeswr/agent-model-gateway";
import { mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANTHROPIC_MODELS, conversationGateway, modelPrice } from "../src/builtin-gateway.js";
import { createModelBudget, DailyLimitError, limitedGateway } from "../src/usage.js";

type Converse = NonNullable<Gateway["proposer"]["converse"]>;
const input = {} as Parameters<Converse>[0];
const ctx = {} as Parameters<Converse>[1];
let directory: string;
let at: Date;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "usage-"));
  at = new Date("2026-12-24T12:00:00Z");
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const file = () => join(directory, "model-usage.json");
const call = (changes: Partial<ModelCall> = {}) =>
  ({
    id: "urn:call:1",
    context: "proposer",
    provider: "anthropic",
    model: "claude-opus-5-6",
    toolCalls: 0,
    latencyMs: 5,
    retries: 0,
    inputTokens: 100_000,
    outputTokens: 10_000,
    ...changes,
  }) as ModelCall;
const open = (limit = { dollars: 5, requests: 300 }) =>
  createModelBudget({
    directory,
    limit,
    price: { input: 4, output: 20 },
    timeZone: "Europe/London",
    reserve: { requests: 9, outputTokens: 8_000 },
    now: () => at,
  });
function gateway(converse: Converse, budget = open()) {
  const inner: Gateway = {
    reader: { extract: vi.fn() },
    proposer: { propose: vi.fn(), converse },
  };
  return limitedGateway(inner, budget);
}
const answer = (...calls: ModelCall[]) => ({ reply: "Hi", proposals: [], calls });

it("counts requests, retries and an estimate of the cost, in a private file", async () => {
  const limited = gateway(async () => answer(call(), call({ retries: 2 })));
  await limited.proposer.converse?.(input, ctx);
  expect(await open().today()).toEqual({
    version: 1,
    day: "2026-12-24",
    requests: 4,
    dollars: expect.closeTo(1.2, 5),
  });
  expect((await stat(file())).mode & 0o777).toBe(0o600);
});

it("stops asking the model at either limit, also after a restart, until the next day", async () => {
  for (const limit of [
    { dollars: 0.5, requests: 300 },
    { dollars: 5, requests: 1 },
  ]) {
    await rm(file(), { force: true });
    const converse = vi.fn<Converse>(async () => answer(call()));
    await gateway(converse, open(limit)).proposer.converse?.(input, ctx);
    const restarted = gateway(converse, open(limit)).proposer;
    await expect(restarted.converse?.(input, ctx)).rejects.toThrow(DailyLimitError);
    await expect(restarted.propose([], ctx)).rejects.toThrow(DailyLimitError);
    expect(converse).toHaveBeenCalledTimes(1);
    at = new Date("2026-12-25T00:01:00Z");
    await restarted.converse?.(input, ctx);
    expect(converse).toHaveBeenCalledTimes(2);
    at = new Date("2026-12-24T12:00:00Z");
  }
});

it("starts the new day at the owner's midnight", async () => {
  at = new Date("2026-07-03T22:59:00Z");
  await gateway(async () => answer(call())).proposer.converse?.(input, ctx);
  expect((await open().today()).day).toBe("2026-07-03");
  at = new Date("2026-07-03T23:01:00Z");
  expect(await open().today()).toMatchObject({ day: "2026-07-04", requests: 0, dollars: 0 });
});

it("counts a run that never ended, and one that failed", async () => {
  // Cut off: the amount held before the run stays.
  void gateway(() => new Promise(() => {})).proposer.converse?.(input, ctx);
  await vi.waitFor(async () => expect((await open().today()).requests).toBe(9));
  expect((await open().today()).dollars).toBeCloseTo(0.16, 5);
  await rm(file());
  const failing = gateway(async () => {
    throw new GatewayError([call({ retries: 3 })], "unavailable");
  });
  await expect(failing.proposer.converse?.(input, ctx)).rejects.toThrow(GatewayError);
  expect((await open().today()).requests).toBe(4);
});

it("charges at least the amount held for a request that failed without saying what it cost", async () => {
  const { tokens: _tokens, inputTokens: _in, outputTokens: _out, ...bare } = call();
  const unfinished = { ...bare, failed: true as const };
  const fail = async (...calls: ModelCall[]) => {
    await rm(file(), { force: true });
    const failing = gateway(async () => {
      throw new GatewayError(calls, "unavailable");
    });
    await expect(failing.proposer.converse?.(input, ctx)).rejects.toThrow(GatewayError);
    return (await open().today()).dollars;
  };
  expect(await fail(unfinished)).toBeCloseTo(0.16, 5);
  // What is known still counts when it is more: the answer had started, so its input was read.
  const reported = await fail(call());
  expect(await fail(call(), unfinished)).toBeCloseTo(Math.max(reported, 0.16), 5);
  expect(await fail({ ...unfinished, inputTokens: 1_000_000 })).toBeGreaterThan(0.16);
  // This used to use up the day's dollars in half an hour when the provider was down.
  expect(await fail({ ...unfinished, refused: true })).toBe(0);
  expect((await open().today()).requests).toBe(1);
});

it("doesn't ask the model when the count can't be read or saved", async () => {
  const converse = vi.fn<Converse>(async () => answer());
  await writeFile(file(), "{", { mode: 0o600 });
  await expect(gateway(converse).proposer.converse?.(input, ctx)).rejects.toThrow(DailyLimitError);
  expect(await readFile(file(), "utf8")).toBe("{");
  await rm(directory, { recursive: true });
  await expect(gateway(converse).proposer.converse?.(input, ctx)).rejects.toThrow(GatewayError);
  expect(converse).not.toHaveBeenCalled();
});

it("says in the conversation that the limit was reached, why, and how to change it", async () => {
  const limit = { dollars: 0.5, requests: 300 };
  const limited = gateway(async () => answer(call()), open(limit));
  const talk = conversationGateway(limited, async () => ({ instructions: "", places: [] }));
  await talk.proposer.converse?.(input, ctx);
  const { reply } = (await talk.proposer.converse?.(input, ctx)) ?? {};
  for (const part of ["today's limit", "$0.50 or 300 requests", "until tomorrow", "awp setup"])
    expect(reply).toContain(part);
});

it("counts a model it has no price for at the highest price it knows", () => {
  expect(modelPrice("claude-sonnet-5-6")).toEqual({ input: 2, output: 10 });
  const dearest = Math.max(...ANTHROPIC_MODELS.map(({ price }) => price.output));
  expect(modelPrice("something-else").output).toBe(dearest);
});

it("holds more for a message that brings files, until the provider says what they cost", async () => {
  const bytes = (size: number) => new Uint8Array(size);
  const files = [
    { name: "a.txt", turn: 0, content: { type: "text/plain" as const, bytes: bytes(9_000_000) } },
    { name: "b.png", turn: 0, content: { type: "image/png" as const, bytes: bytes(900) } },
    {
      name: "c.pdf",
      turn: 0,
      content: { type: "application/pdf" as const, bytes: bytes(2_000_000) },
    },
    { name: "gone.pdf", turn: 0 },
  ];
  await gateway(async () => {
    throw new GatewayError([
      call({ failed: true, inputTokens: undefined, outputTokens: undefined }),
    ]);
  })
    .proposer.converse?.({ ...input, files }, ctx)
    .catch(() => {});
  // 15,000 tokens of text, 3,000 for the picture and 100,000 for the PDF, beside the usual.
  expect((await open().today()).dollars).toBeCloseTo(0.16 + (118_000 * 4) / 1_000_000, 5);
});
