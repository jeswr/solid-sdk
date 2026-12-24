// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import type { RefusedMemories } from "@jeswr/agent-memory/contract";
import { mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRefusedMemories } from "../src/refused.js";

const digest = (letter: string) => `sha-256:${letter.repeat(64)}`;
const A = digest("a");
const B = digest("b");
let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "refused-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const refusals = (...entries: [string, boolean][]): RefusedMemories =>
  new Map(entries.map(([key, verified]) => [key, { verified }]));
const file = () => join(directory, "refused.json");

it("keeps a refusal after it is deleted from the pod, also across a restart", async () => {
  const current = vi.fn(async () => refusals([A, true]));
  const open = () => createRefusedMemories({ directory, current });
  const before = open();
  expect((await before.load()).has(A)).toBe(true);
  expect((await stat(file())).mode & 0o777).toBe(0o600);
  current.mockResolvedValue(refusals());
  expect((await before.load()).has(A)).toBe(true);
  const after = await open().load();
  expect(after.has(A)).toBe(true);
  expect(after.has(B)).toBe(false);
});

it("respects a refusal whose key is gone, but keeps only verified ones for good", async () => {
  const current = vi.fn(async () => refusals([A, false]));
  const store = createRefusedMemories({ directory, current });
  expect((await store.load()).has(A)).toBe(true);
  await expect(stat(file())).rejects.toThrow();
  current.mockResolvedValue(refusals());
  expect((await store.load()).has(A)).toBe(false);
});

it("keeps addresses too, and still reads a list that has only terms", async () => {
  const address = "https://pod.example/agent/memory/pending/x.trig";
  await writeFile(file(), JSON.stringify({ version: 1, refused: [A] }), { mode: 0o600 });
  const current = vi.fn(async () => refusals([address, true], [B, true]));
  const open = () => createRefusedMemories({ directory, current }).load();
  await open();
  expect(JSON.parse(await readFile(file(), "utf8"))).toEqual({
    version: 2,
    refused: [A, B],
    addresses: [address],
  });
  current.mockResolvedValue(refusals());
  const after = await open();
  for (const key of [A, B, address]) expect(after.has(key)).toBe(true);
  expect(after.has(`${address}x`)).toBe(false);
});

it("rejects when the pod or its own file can't be read, so nothing is recalled", async () => {
  const offline = createRefusedMemories({
    directory,
    current: async () => {
      throw new Error("offline");
    },
  });
  await expect(offline.load()).rejects.toThrow("offline");
  await writeFile(file(), "{", { mode: 0o600 });
  const damaged = createRefusedMemories({ directory, current: async () => refusals() });
  await expect(damaged.load()).rejects.toThrow();
  // It is not replaced by an empty one either.
  expect(await readFile(file(), "utf8")).toBe("{");
});

it("rejects until a refusal it has seen is saved, even once it has left the pod", async () => {
  const missing = join(directory, "later");
  const current = vi.fn(async () => refusals([A, true]));
  const store = createRefusedMemories({ directory: missing, current });
  await expect(store.load()).rejects.toThrow();
  current.mockResolvedValue(refusals());
  await expect(store.load()).rejects.toThrow();
});
