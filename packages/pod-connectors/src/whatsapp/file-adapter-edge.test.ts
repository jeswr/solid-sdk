// AUTHORED-BY Claude Fable 5.2
/** WhatsApp transcript edges: unreadable timestamps, line endings, byte accounting and caps. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, Message } from "../core/vocab.js";
import {
  MAX_WHATSAPP_MESSAGE_BYTES,
  parseWhatsappChat,
  whatsappFileAdapter,
} from "./file-adapter.js";

const DOC = `${TEST_POD_ROOT}integrations/whatsapp/social/whatsapp-chat.ttl`;

describe("whatsapp transcript parser", () => {
  it("reads 12-hour clocks at noon and midnight", () => {
    const parsed = parseWhatsappChat(
      [
        "2/14/23, 12:05 AM - Alice: Midnight",
        "2/14/23, 12:05 PM - Alice: Noon",
        "2/14/23, 1:05 PM - Alice: Afternoon",
        "2/14/23, 1:05 AM - Alice: Night",
      ].join("\n"),
    );
    expect(parsed.map((m) => m.when?.toISOString().slice(11, 16))).toEqual([
      "00:05",
      "12:05",
      "13:05",
      "01:05",
    ]);
  });

  it("keeps a message whose date is impossible, without a time", () => {
    const parsed = parseWhatsappChat(
      "[31/13/2023, 09:30:15] Alice: Bad month\n[0/5/2023, 09:30:15] Bob: Bad day",
    );
    expect(parsed.map((m) => [m.sender, m.text, m.when])).toEqual([
      ["Alice", "Bad month", undefined],
      ["Bob", "Bad day", undefined],
    ]);
  });

  it("splits CRLF transcripts and returns nothing for no limit or no messages", () => {
    const crlf = "[14/02/2023, 09:30:15] Alice: One\r\nmore\r\n[14/02/2023, 09:31:15] Bob: Two\r\n";
    expect(parseWhatsappChat(crlf).map((m) => m.text)).toEqual(["One\nmore", "Two\n"]);
    expect(parseWhatsappChat(crlf, 0)).toEqual([]);
    expect(parseWhatsappChat(crlf, 1).map((m) => m.sender)).toEqual(["Alice"]);
    expect(parseWhatsappChat("")).toEqual([]);
    expect(parseWhatsappChat("no timestamp here")).toEqual([]);
  });

  it("counts UTF-8 bytes, not characters, against the message cap", () => {
    const head = "[14/02/2023, 09:30:15] Alice: ";
    // Two-byte characters: half the cap in characters already exceeds it in bytes.
    const twoByte = "é".repeat(MAX_WHATSAPP_MESSAGE_BYTES / 2);
    expect(parseWhatsappChat(`${head}${twoByte}\n[14/02/2023, 09:31:15] Bob: Kept`)).toEqual([
      expect.objectContaining({ sender: "Bob", text: "Kept" }),
    ]);
    const threeByte = "€".repeat(Math.ceil(MAX_WHATSAPP_MESSAGE_BYTES / 3));
    expect(parseWhatsappChat(`${head}${threeByte}\n[14/02/2023, 09:31:15] Bob: Kept`)).toEqual([
      expect.objectContaining({ sender: "Bob", text: "Kept" }),
    ]);
    const fits = "é".repeat((MAX_WHATSAPP_MESSAGE_BYTES - head.length) / 2);
    expect(parseWhatsappChat(`${head}${fits}`).map((m) => m.text.length)).toEqual([fits.length]);
  });
});

describe("whatsapp file import", () => {
  it("stores a message with an impossible date without inventing a time", async () => {
    const { pod } = await fileImport(
      whatsappFileAdapter,
      memoryFile("_chat.txt", "[31/13/2023, 09:30:15] Alice: Undated"),
    );
    const [only] = things(pod.dataset(DOC), CLASSES.Message, Message);
    expect(only?.text).toBe("Undated");
    expect(only?.dateCreated).toBeUndefined();
  });

  it("stops at the row cap and writes nothing for a file without messages", async () => {
    const adapter: FileImportAdapter = {
      ...whatsappFileAdapter,
      importFile: (file, ctx) => whatsappFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    const { pod } = await fileImport(
      adapter,
      memoryFile("_chat.txt", "[14/02/2023, 09:30:15] Alice: One\n[14/02/2023, 09:31:15] Bob: Two"),
    );
    expect(things(pod.dataset(DOC), CLASSES.Message, Message).map((m) => m.text)).toEqual(["One"]);
    await expect(
      fileImport(whatsappFileAdapter, memoryFile("_chat.txt", "just some notes\n")),
    ).rejects.toThrow(/No importable records/);
  });
});

describe("the order of a chat's dates", () => {
  const line = (date: string, text: string) => `${date}, 09:30 - Alice: ${text}`;
  const add = async (
    pod: Awaited<ReturnType<typeof fileImport>>["pod"] | undefined,
    ...lines: string[]
  ) => {
    const done = await fileImport(
      whatsappFileAdapter,
      memoryFile("_chat.txt", lines.join("\n")),
      pod && { pod },
    );
    const dates = things(done.pod.dataset(DOC), CLASSES.Message, Message)
      .map((m) => `${m.text} ${m.dateCreated?.toISOString().slice(0, 16)}`)
      .sort();
    return { pod: done.pod, warnings: done.report.warnings, dates };
  };

  it("is one for the whole chat, whichever message shows it", async () => {
    // Each message used to decide alone, so a chat from March had one from April at its start.
    const { dates, warnings } = await add(undefined, line("3/4/26", "a"), line("3/13/26", "b"));
    expect(dates).toEqual(["a 2026-03-04T09:30", "b 2026-03-13T09:30"]);
    expect(warnings).toBeUndefined();
    expect(
      parseWhatsappChat(`${line("3/4/26", "a")}\n${line("3/13/26", "b")}`).map((m) =>
        m.when?.toISOString().slice(0, 10),
      ),
    ).toEqual(["2026-03-04", "2026-03-13"]);
  });

  it("is day first, and said so, when nothing settles it", async () => {
    const { dates, warnings } = await add(undefined, line("3/4/26", "a"));
    expect(dates).toEqual(["a 2026-04-03T09:30"]);
    expect(warnings).toEqual([expect.stringContaining("We read 3/4/26 as 3 April 2026.")]);
  });

  it("follows what an earlier export settled", async () => {
    const first = await add(undefined, line("3/4/26", "a"), line("3/13/26", "b"));
    const next = await add(first.pod, line("3/4/26", "a"), line("4/5/26", "c"));
    expect(next.dates).toEqual(["a 2026-03-04T09:30", "b 2026-03-13T09:30", "c 2026-04-05T09:30"]);
    expect(next.warnings).toBeUndefined();
  });

  it("puts right what an earlier, shorter export was read as, without doubling it", async () => {
    const first = await add(undefined, line("3/4/26", "a"), line("3/5/26", "b"));
    expect((await add(first.pod, line("3/4/26", "a"))).warnings).toBeUndefined();
    const longer = await add(
      first.pod,
      line("3/4/26", "a"),
      line("3/5/26", "b"),
      line("3/13/26", "c"),
    );
    expect(longer.dates).toEqual([
      "a 2026-03-04T09:30",
      "b 2026-03-05T09:30",
      "c 2026-03-13T09:30",
    ]);
  });

  it("reads a long line of spaces after a time in time that grows with its length only", () => {
    const from = performance.now();
    for (const start of ["[14/02/2026, 09:30]", "14/02/2026, 09:30 -"])
      expect(parseWhatsappChat(`${start}${" ".repeat(200_000)}`)).toEqual([]);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});
