// AUTHORED-BY Claude Opus 5.5
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkNative } from "../scripts/check-native.mjs";

let root;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "check-native-"));
  await mkdir(join(root, "_next/static/chunks"), { recursive: true });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("rejects an export that carries crypto-browserify (sst-s9qd)", async () => {
  // A minified excerpt of Next's compiled crypto-browserify: its export names survive minification.
  await writeFile(
    join(root, "_next/static/chunks/42.js"),
    "t.DiffieHellmanGroup=t.createDiffieHellmanGroup=t.getDiffieHellman=getDiffieHellman;",
  );
  await expect(checkNative(root)).rejects.toThrow(/crypto-browserify in native export: .*42\.js/);
});

it("accepts a bundle whose hashing goes through the shim, and ignores the name outside scripts", async () => {
  await writeFile(
    join(root, "_next/static/chunks/7.js"),
    'e.createHash=function(t){return"sha256"}',
  );
  await writeFile(join(root, "notes.txt"), "createDiffieHellmanGroup");
  await expect(checkNative(root)).resolves.toBeGreaterThan(0);
});
