// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { DAY_DOCUMENT, landedAs, unlandedSends } from "../src/apps/chat/lib/timeline";

const ALICE = "https://alice.demo.pod/profile/card#me";
const BOB = "https://bob.example.org/profile/card#me";
const ROOM = "https://alice.demo.pod/chat/rooms/book-club/";
const ID = "5bf04b50-39d9-4b00-a8ab-7f478b70464d";
// The outbox row: the room-level day document. The stored copy: the sender's member folder.
const row = { id: `${ROOM}2026/12/10.ttl#${ID}`, localId: ID, room: ROOM, author: ALICE };
const stored = { id: `${ROOM}members/1c0848f9/2026/12/10.ttl#${ID}`, author: ALICE };

describe("landedAs", () => {
  it("matches a send stored in the sender's member folder by room, day and local ID", () => {
    expect(DAY_DOCUMENT.test(row.id.split("#")[0] as string)).toBe(true);
    expect(landedAs(row, stored)).toBe(true);
  });
  it("never matches the row itself, another room, another day or another local ID", () => {
    expect(landedAs(row, { id: row.id })).toBe(false);
    expect(landedAs(row, { id: stored.id.replace("rooms/book-club/", "rooms/other/") })).toBe(
      false,
    );
    expect(landedAs(row, { id: stored.id.replace("10.ttl#", "11.ttl#") })).toBe(false);
    expect(landedAs(row, { id: `${stored.id}x` })).toBe(false);
    expect(landedAs(row, { id: stored.id.split("#")[0] as string })).toBe(false);
  });
  it("needs a day document under the row's own ID", () => {
    expect(landedAs({ ...row, id: `${ROOM}index.ttl#${ID}` }, stored)).toBe(false);
  });
});

describe("unlandedSends", () => {
  it("hides a pending row once the timeline holds its stored copy (chat.spec live sync)", () => {
    expect(unlandedSends([{ ...row, status: "sending" as const }], [stored])).toEqual([]);
    expect(unlandedSends([{ ...row, status: "failed" as const }], [stored])).toEqual([]);
  });
  it("keeps a pending row with no stored copy yet", () => {
    const pending = { ...row, status: "sending" as const };
    expect(unlandedSends([pending], [])).toEqual([pending]);
    expect(unlandedSends([pending], [{ ...stored, id: `${ROOM}2026/12/10.ttl#other` }])).toEqual([
      pending,
    ]);
  });
  it("keeps a delivered row, which carries the stored ID and so merges by ID", () => {
    const delivered = { ...row, id: stored.id, status: undefined };
    expect(unlandedSends([delivered], [stored])).toEqual([delivered]);
  });
  it("never hides a send behind another member's message with the same local ID", () => {
    const pending = { ...row, status: "sending" as const };
    expect(unlandedSends([pending], [{ ...stored, author: BOB }])).toEqual([pending]);
  });
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("recognises the posted copy under the exact SolidOS day without widening the replay guard", () => {
  const reply = { id: `${ROOM}2026/12/10/chat.ttl#${ID}`, author: ALICE };
  expect(DAY_DOCUMENT.test(reply.id.split("#")[0] as string)).toBe(false);
  expect(unlandedSends([{ ...row, status: "sending" }], [reply])).toEqual([]);
  expect(landedAs(row, { id: reply.id.replace("2026/", "other/2026/") })).toBe(false);
});
