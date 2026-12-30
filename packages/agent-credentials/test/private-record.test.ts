// AUTHORED-BY Codex GPT-6.1-Sol
// biome-ignore-all lint/style/useNodejsImportProtocol: credential package uses bare module specifiers
import { existsSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, it } from "vitest";
import { z } from "zod";
import { CredentialStore } from "../src/index.js";

it("validates generic private records before atomic replacement", () => {
  const dir = mkdtempSync(join(tmpdir(), "credential-record-"));
  try {
    const store = new CredentialStore(dir);
    const schema = z.strictObject({ value: z.string() });
    expect(store.privateRecord("fixture", schema)).toBeUndefined();
    store.putPrivateRecord("fixture", schema, { value: "synthetic" });
    expect(store.privateRecord("fixture", schema)).toEqual({ value: "synthetic" });
    expect(() => store.putPrivateRecord("fixture", schema, { value: 1 } as never)).toThrow();
    expect(store.privateRecord("fixture", schema)).toEqual({ value: "synthetic" });
    expect(() => store.putPrivateRecord("fixture", schema, { value: "x".repeat(65536) })).toThrow(
      "private record is too large",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("reads its other records when something else is named like the private folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "credential-record-"));
  try {
    writeFileSync(join(dir, "vault"), "another file", { mode: 0o600 });
    const store = new CredentialStore(dir);
    expect(store.profiles()).toEqual([]);
    expect(() => store.privateRecord("fixture", z.unknown())).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("makes the private folder only in a store that it may use", () => {
  const base = mkdtempSync(join(tmpdir(), "credential-record-"));
  try {
    const dir = join(base, "store");
    const store = new CredentialStore(dir);
    expect(() => store.privateRecord("../fixture", z.unknown())).toThrow("invalid name");
    expect(existsSync(join(dir, "vault"))).toBe(false);
    renameSync(dir, join(base, "elsewhere"));
    symlinkSync(join(base, "elsewhere"), dir);
    expect(() => store.privateRecord("fixture", z.unknown())).toThrow();
    expect(existsSync(join(base, "elsewhere", "vault"))).toBe(false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
