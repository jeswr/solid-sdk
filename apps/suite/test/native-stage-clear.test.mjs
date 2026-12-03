import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearStage } from "../scripts/stage-native.mjs";

const receipts = ".next/cache/next-agentic-upgrade-retries";
let stage;
beforeEach(async () => {
  stage = join(await mkdtemp(join(tmpdir(), "suite-native-stage-")), "stage");
});
afterEach(() => rm(join(stage, ".."), { recursive: true, force: true }));

async function tree(dir, prefix = "") {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) out.push(...(await tree(join(dir, entry.name), `${path}/`)));
    else out.push(path);
  }
  return out.sort();
}

it("does nothing when the stage does not exist yet", async () => {
  await clearStage(stage);
  await expect(readdir(stage)).rejects.toMatchObject({ code: "ENOENT" });
});

it("removes the previous build but leaves Next's retry receipts", async () => {
  for (const dir of ["src/app", "out", ".next/server", ".next/cache/webpack", receipts])
    await mkdir(join(stage, dir), { recursive: true });
  for (const file of [
    "package.json",
    "src/app/page.tsx",
    "out/index.html",
    ".next/BUILD_ID",
    ".next/server/app.js",
    ".next/cache/webpack/0.pack",
  ])
    await writeFile(join(stage, file), "stale");
  await writeFile(join(stage, receipts, "abc.json"), '{"issuedAt":1}');

  await clearStage(stage);

  expect(await tree(stage)).toEqual([`${receipts}/abc.json`]);
  expect(await readFile(join(stage, receipts, "abc.json"), "utf8")).toBe('{"issuedAt":1}');
});

it("keeps the browser-test stage's receipts when the main stage is cleared", async () => {
  await mkdir(join(stage, "browser", receipts), { recursive: true });
  await mkdir(join(stage, "browser/src"), { recursive: true });
  await writeFile(join(stage, "browser", receipts, "def.json"), "{}");
  await writeFile(join(stage, "browser/src/page.tsx"), "stale");

  await clearStage(stage);

  expect(await tree(stage)).toEqual([`browser/${receipts}/def.json`]);
});

it("removes a link standing where a kept directory would be, without following it", async () => {
  const outside = join(stage, "..", "outside");
  await mkdir(outside);
  await writeFile(join(outside, "keep.txt"), "untouched");
  await mkdir(stage);
  await symlink(outside, join(stage, ".next"));

  await clearStage(stage);

  expect(await readdir(stage)).toEqual([]);
  expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("untouched");
});

it("removes a link at the cache or receipts directory without touching its target", async () => {
  const outside = join(stage, "..", "outside");
  await mkdir(outside);
  await writeFile(join(outside, "keep.txt"), "untouched");
  for (const at of [".next/cache", receipts]) {
    await rm(stage, { recursive: true, force: true });
    await mkdir(join(stage, at, ".."), { recursive: true });
    await symlink(outside, join(stage, at));

    await clearStage(stage);

    expect(await tree(stage)).toEqual([]);
    expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("untouched");
  }
});

it("removes a file standing where a kept directory would be", async () => {
  await mkdir(join(stage, ".next"), { recursive: true });
  await writeFile(join(stage, ".next/cache"), "not a directory");

  await clearStage(stage);

  expect(await tree(stage)).toEqual([]);
});

it("removes a stage that is a link, leaving the link's target alone", async () => {
  const outside = join(stage, "..", "outside");
  await mkdir(join(outside, "src"), { recursive: true });
  await writeFile(join(outside, "src/keep.txt"), "untouched");
  await symlink(outside, stage);

  await clearStage(stage);

  await expect(readdir(stage)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(join(outside, "src/keep.txt"), "utf8")).toBe("untouched");
});

it("removes a stage that is a file", async () => {
  await writeFile(stage, "not a directory");

  await clearStage(stage);

  await expect(readdir(stage)).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps the receipts when the browser-test stage itself is cleared", async () => {
  const browser = join(stage, "browser");
  await mkdir(join(browser, receipts), { recursive: true });
  await mkdir(join(browser, "www"), { recursive: true });
  await writeFile(join(browser, receipts, "def.json"), "{}");
  await writeFile(join(browser, "www/index.html"), "stale");

  await clearStage(browser);

  expect(await tree(browser)).toEqual([`${receipts}/def.json`]);
});

it("is what the native build uses to empty its stage", async () => {
  const build = await readFile(
    fileURLToPath(new URL("../scripts/build-native.mjs", import.meta.url)),
    "utf8",
  );
  expect(build).toContain("await clearStage(stage);");
  expect(build).not.toMatch(/rm\(stage,/);
});
