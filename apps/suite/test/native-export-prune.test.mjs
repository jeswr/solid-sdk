// AUTHORED-BY Claude Opus 5.5
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pruneFullPayloads } from "../scripts/stage-native.mjs";

let root;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "suite-native-prune-"));
  await mkdir(join(root, "_next/static/chunks"), { recursive: true });
  await writeFile(join(root, "_next/static/chunks/main.js"), 'let u="/_tree",i="/_index";');
  for (const dir of ["", "drive/my"]) {
    await mkdir(join(root, dir), { recursive: true });
    await writeFile(join(root, dir, "index.html"), "<html></html>");
    await writeFile(join(root, dir, "index.txt"), `payload ${dir}`);
    await writeFile(join(root, dir, "__next._full.txt"), `payload ${dir}`);
    await writeFile(join(root, dir, "__next._tree.txt"), "tree");
  }
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("drops each full payload that duplicates index.txt and keeps the segment files", async () => {
  expect(await pruneFullPayloads(root)).toBe("payload ".length * 2 + "drive/my".length);
  for (const dir of [root, join(root, "drive/my")])
    expect((await readdir(dir)).filter((name) => name.endsWith(".txt")).sort()).toEqual([
      "__next._tree.txt",
      "index.txt",
    ]);
});

it("refuses to drop a full payload that differs from index.txt", async () => {
  await writeFile(join(root, "drive/my/__next._full.txt"), "something else");
  await expect(pruneFullPayloads(root)).rejects.toThrow("Full payload differs from index.txt");
  // A refusal deletes nothing, including the root copy checked before the mismatch.
  expect(await readdir(root)).toContain("__next._full.txt");
  await rm(join(root, "drive/my/index.txt"));
  await expect(pruneFullPayloads(root)).rejects.toThrow("Full payload differs from index.txt");
});

it("refuses to prune when the client requests the /_full segment", async () => {
  await writeFile(join(root, "_next/static/chunks/main.js"), 'let u="/_full";');
  await expect(pruneFullPayloads(root)).rejects.toThrow("Client requests the /_full segment");
  expect(await readdir(root)).toContain("__next._full.txt");
});
