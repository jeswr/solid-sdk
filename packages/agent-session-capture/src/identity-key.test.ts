// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { chmod, link, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "fs/promises";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownerIdentityKey } from "./identity-key.js";
import { sequenceConversation } from "./queue.js";

vi.mock("fs/promises", async (original) => {
  const fs = await original<typeof import("fs/promises")>();
  return { ...fs, link: vi.fn(fs.link) };
});

const owner = "https://owner.example/profile#me";
const { signal } = new AbortController();
let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solid-capture-key-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const keyFile = async () => join(directory, (await readdir(directory))[0] as string);

describe("the owner's identity key", () => {
  it("makes one private random key per owner and reuses it", async () => {
    const key = await ownerIdentityKey(directory, owner, signal);
    expect(key).toHaveLength(32);
    expect((await stat(await keyFile())).mode & 0o777).toBe(0o600);
    expect(await ownerIdentityKey(directory, owner, signal)).toEqual(key);
    expect(await ownerIdentityKey(directory, "https://other.example/#me", signal)).not.toEqual(key);
    expect(await readdir(directory)).toHaveLength(2);
  });

  it("gives hooks that start together the same key", async () => {
    const keys = await Promise.all(
      Array.from({ length: 8 }, () => ownerIdentityKey(directory, owner, signal)),
    );
    expect(new Set(keys.map((key) => Buffer.from(key).toString("hex"))).size).toBe(1);
    expect(await readdir(directory)).toHaveLength(1);
  });

  it("refuses a readable, damaged or linked key instead of replacing it", async () => {
    await ownerIdentityKey(directory, owner, signal);
    const path = await keyFile();
    const text = await readFile(path, "utf8");
    await chmod(path, 0o644);
    await expect(ownerIdentityKey(directory, owner, signal)).rejects.toThrow("Unsafe");
    await chmod(path, 0o600);
    await writeFile(path, "");
    await expect(ownerIdentityKey(directory, owner, signal)).rejects.toThrow("Invalid");
    const elsewhere = join(directory, "elsewhere");
    await writeFile(elsewhere, text, { mode: 0o600 });
    await rm(path);
    await symlink(elsewhere, path);
    await expect(ownerIdentityKey(directory, owner, signal)).rejects.toThrow();
  });

  it("fails when the key cannot be stored", async () => {
    await rm(directory, { recursive: true });
    await expect(ownerIdentityKey(directory, owner, signal)).rejects.toThrow();
  });

  it("fails, and leaves no copy of the key, where files cannot be linked", async () => {
    const refusal = Object.assign(new Error("no hard links here"), { code: "EPERM" });
    vi.mocked(link).mockRejectedValueOnce(refusal);
    await expect(ownerIdentityKey(directory, owner, signal)).rejects.toBe(refusal);
    expect(await readdir(directory)).toEqual([]);
  });

  it("still gives this run a key when the stored one is deleted at once", async () => {
    vi.mocked(link).mockImplementationOnce(async (temp) => {
      expect(await readFile(temp, "utf8")).toMatch(/^[a-f0-9]{64}$/);
    });
    const key = await ownerIdentityKey(directory, owner, signal);
    expect(key).toHaveLength(32);
    expect(await readdir(directory)).toEqual([]);
    // The next run makes and keeps another.
    const next = await ownerIdentityKey(directory, owner, signal);
    expect(next).not.toEqual(key);
    expect(await ownerIdentityKey(directory, owner, signal)).toEqual(next);
  });
});

describe("messages captured before fingerprints were keyed", () => {
  const target = { podRoot: "https://pod.example/", webId: owner };
  const old = "a".repeat(64);
  const keyed = "b".repeat(64);
  const chat = (id: string) => ({
    provider: "claude" as const,
    conversationId: "c".repeat(64),
    title: "Claude Code session",
    channel: "hook" as const,
    messages: [{ id, role: "user" as const, text: "Hello", createdAt: "2026-10-25T12:00:00.000Z" }],
  });
  const idOf = async (id: string, legacy?: Record<string, string>) =>
    (await sequenceConversation(directory, target, chat(id), signal, legacy)).messages[0]?.id;

  it("keep their ID, so a second capture does not write them twice", async () => {
    const before = await idOf(old);
    expect(await idOf(keyed, { [keyed]: old })).toBe(before);
  });

  it("are the only ones that do", async () => {
    const id = await idOf(keyed, { [keyed]: old });
    expect(id).toContain(keyed.slice(8));
    expect(await idOf(keyed, { [keyed]: old })).toBe(id);
  });
});
