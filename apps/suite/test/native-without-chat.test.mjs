// AUTHORED-BY Claude Opus 5.6
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { nativeSettings } from "../scripts/native-settings.mjs";
import { filesUnder } from "../scripts/route-manifest.mjs";
import { stageWithoutChat } from "../scripts/stage-native.mjs";

let root;
const chat = "app/(suite)/chat";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "suite-without-chat-"));
  await cp(new URL(`../src/${chat}`, import.meta.url), join(root, chat), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("leaves Chat out of the phone app unless told otherwise", () => {
  expect(nativeSettings({}).without).toBe("chat");
  expect(nativeSettings({ NEXT_PUBLIC_SUITE_WITHOUT: "" }).without).toBe("");
  // Only Chat has pages that stand in for it.
  expect(() => nativeSettings({ NEXT_PUBLIC_SUITE_WITHOUT: "mail" })).toThrow(
    "only leave out chat",
  );
});

it("keeps every Chat address, without Chat's screens", async () => {
  const pages = async () =>
    (await filesUnder(join(root, chat))).filter((path) => path.endsWith("/page.tsx")).sort();
  const before = await pages();
  await stageWithoutChat(root);
  expect(await pages()).toEqual(before);
  expect(await readFile(join(root, chat, "layout.tsx"), "utf8")).toContain("<ChatOnTheWeb />");
  for (const path of await filesUnder(join(root, chat)))
    expect(await readFile(path, "utf8")).not.toContain("@/apps/chat/");
});

it("stops when a new Chat route would bring its screens back", async () => {
  await writeFile(join(root, chat, "extra.tsx"), 'import "@/apps/chat/components/chat.css";');
  await expect(stageWithoutChat(root)).rejects.toThrow("extra.tsx");
});
