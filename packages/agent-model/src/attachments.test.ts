// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  attachmentFolder,
  attachmentName,
  attachmentText,
  attachmentType,
  attachmentUrl,
} from "./attachments.js";
import { recordFromTurtle, recordToTurtle } from "./rdf/records.js";
import { podRecordSchema } from "./records.js";
import { exampleRecords } from "./testing.js";

const CONVERSATION = "https://pod.example/agent/conversations/one/";
const url = (name: string) => attachmentUrl(CONVERSATION, name, "0a1b2c3d");

describe("where a file goes", () => {
  it.each([
    ["Garden plan.pdf", "Garden plan.pdf"],
    ["Übung – café.png", "Übung – café.png"],
    ["../../secrets/a:b.txt", "..-..-secrets-a-b.txt"],
    ["100% done?.txt", "100- done-.txt"],
    ["evil\u202Egpj.exe", "evil-gpj.exe"],
    [`${"long ".repeat(40)}.jpeg`, `${"long ".repeat(15)}.jpeg`],
    [`${"a".repeat(79)} b and more words`, "a".repeat(79)],
    ["  ", "file"],
    ["\ud800.txt", "-.txt"],
  ])("keeps the name of “%s” readable and in its folder", (name, kept) => {
    const at = url(name);
    expect(at.startsWith(attachmentFolder(CONVERSATION))).toBe(true);
    expect(new URL(at).href).toBe(at);
    expect(at.slice(attachmentFolder(CONVERSATION).length)).not.toMatch(/[/?#]/);
    expect(attachmentName(CONVERSATION, at)).toBe(kept);
  });
  it("can always be read back, however long the name", () => {
    for (let length = 60; length < 90; length++)
      for (const end of [" b", " .pdf", ". x", " b. and more words", "é b.txt"])
        expect(attachmentName(CONVERSATION, url("a".repeat(length) + end))).toBeDefined();
  });
  it("needs an identifier of its own", () => {
    expect(() => attachmentUrl(CONVERSATION, "a.txt", "../x")).toThrow("identifier");
  });
  it.each([
    "https://pod.example/private/diary.txt",
    `${CONVERSATION}0.ttl`,
    `${CONVERSATION}files/`,
    `${CONVERSATION}files/0a1b2c3d-a/b.txt`,
    `${CONVERSATION}files/0a1b2c3d-..%2F..%2Fdiary.txt`,
    `${CONVERSATION}files/0a1b2c3d-%E0%A4%A.txt`,
    `${CONVERSATION}files/a.txt`,
    `${CONVERSATION}files/0a1b2c3d-a.txt?x=1`,
    "https://pod.example/agent/conversations/two/files/0a1b2c3d-a.txt",
  ])("knows that %s is no file of this conversation", (other) => {
    expect(attachmentName(CONVERSATION, other)).toBeUndefined();
  });
});

const bytes = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
describe("what a file is", () => {
  it.each([
    ["\u00ff\u00d8\u00ff\u00e0", "image/jpeg"],
    ["\u0089PNG\r\n\u001a\n....", "image/png"],
    ["GIF87a..", "image/gif"],
    ["GIF89a..", "image/gif"],
    ["RIFF....WEBPVP8 ", "image/webp"],
    ["%PDF-1.7", "application/pdf"],
    ["Milk, eggs\n", "text/plain"],
    ["RIFF....WAVE", "text/plain"],
    ["", undefined],
    [" \n", undefined],
    ["PK\u0003\u0004", undefined],
    ["\u00ff\u00fe", undefined],
  ])("reads it from the bytes: %j", (start, type) => {
    expect(attachmentType(bytes(start))).toBe(type);
  });
  it("gives the words of a text file only", () => {
    expect(attachmentText(new TextEncoder().encode("café"))).toBe("café");
    expect(attachmentText(bytes("a\u0000b"))).toBeUndefined();
  });
});

describe("a message with files", () => {
  const turn = {
    ...exampleRecords["conversation-turn"],
    attachments: [url("One.png"), url("Two.pdf")],
  } as const;
  it("keeps them in order", async () => {
    const record = podRecordSchema.parse(turn);
    expect(await recordFromTurtle(await recordToTurtle(record), record.id)).toEqual(record);
  });
  it("has one to five, or no list at all", () => {
    expect(podRecordSchema.safeParse({ ...turn, attachments: [] }).success).toBe(false);
    expect(
      podRecordSchema.safeParse({ ...turn, attachments: Array(6).fill(url("a.png")) }).success,
    ).toBe(false);
  });
});
