// AUTHORED-BY Claude Fable 5.2
/** Telegram export edges: unusable chat names and ids, repeated chat ids, text and date bounds. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import { MAX_BODY_CHARS } from "../core/export-fields.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { sha256Hex32 } from "../core/slug.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, Message } from "../core/vocab.js";
import { flattenText, parseTelegramMessage, telegramFileAdapter } from "./file-adapter.js";

const ROOT = `${TEST_POD_ROOT}integrations/telegram/social/telegram/`;
const chatDoc = async (id: string) => `${ROOT}${await sha256Hex32(id)}.ttl`;
const msg = (id: number, text: string) => ({ id, type: "message", text });
const file = (value: unknown) => memoryFile("result.json", JSON.stringify(value));

describe("telegram message fields", () => {
  it("stops joining entity parts once the body cap is passed", () => {
    const half = "x".repeat(MAX_BODY_CHARS / 2 + 1);
    const text = flattenText([half, { type: "bold", text: half }, "never read"]);
    expect(text).toHaveLength(MAX_BODY_CHARS);
    expect(text?.endsWith("x")).toBe(true);
  });

  it("reads a zoneless date as UTC and refuses other date text", () => {
    const dated = parseTelegramMessage({ ...msg(1, "a"), date: "2024-01-02T10:00:00" });
    expect(typeof dated === "object" && dated.date?.toISOString()).toBe("2024-01-02T10:00:00.000Z");
    for (const date of ["yesterday", "2024-01-02 10:00:00", "2024-02-30T10:00:00", 1704103200]) {
      const parsed = parseTelegramMessage({ ...msg(1, "a"), date, edited: date });
      expect(typeof parsed === "object" && parsed.date).toBeUndefined();
      expect(typeof parsed === "object" && parsed.edited).toBeUndefined();
    }
  });
});

describe("telegram chats", () => {
  it("skips a chat whose id is not a safe token and ignores a non-text name", async () => {
    const { pod, report } = await fileImport(
      telegramFileAdapter,
      file({
        chats: {
          list: [
            { name: "Unsafe", id: "../escape", messages: [msg(1, "lost")] },
            { name: "Fractional", id: 1.5, messages: [msg(1, "lost too")] },
            { name: 42, id: "chan_7", messages: [msg(1, "kept")] },
          ],
        },
      }),
    );
    expect(report.skipped).toBe(2);
    expect(report.written.map((w) => w.url)).toEqual([await chatDoc("chan_7")]);
    const [kept] = things(pod.dataset(await chatDoc("chan_7")), CLASSES.Message, Message);
    expect(kept?.text).toBe("kept");
    expect(kept?.conversation).toBeUndefined();
  });

  it("merges two list members with the same chat id into one document", async () => {
    const { pod, report } = await fileImport(
      telegramFileAdapter,
      file({
        chats: {
          list: [
            { name: "Chat", id: 9, messages: [msg(1, "one"), msg(2, "two")] },
            { name: "Chat again", id: 9, messages: [msg(2, "duplicate"), msg(3, "three")] },
          ],
        },
      }),
    );
    expect(report.written.map((w) => w.url)).toEqual([await chatDoc("9")]);
    expect(
      things(pod.dataset(await chatDoc("9")), CLASSES.Message, Message)
        .map((m) => m.text)
        .sort(),
    ).toEqual(["one", "three", "two"]);
  });

  it("withholds a capped chat that has no usable id without touching other chats", async () => {
    const adapter: FileImportAdapter = {
      ...telegramFileAdapter,
      importFile: (source, ctx) => telegramFileAdapter.importFile(source, { ...ctx, maxRows: 2 }),
    };
    const { report } = await fileImport(
      adapter,
      file({
        chats: {
          list: [
            { name: "Kept", id: 1, messages: [msg(1, "one")] },
            { name: "No id", messages: [msg(1, "a"), msg(2, "b"), msg(3, "c")] },
          ],
        },
      }),
    );
    expect(report.written.map((w) => w.url)).toEqual([await chatDoc("1")]);
    // Two rows past the cap, plus the one staged row of the capped chat.
    expect(report.skipped).toBe(3);
  });
});
