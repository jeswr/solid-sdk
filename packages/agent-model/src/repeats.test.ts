// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  dropRepeat,
  dueTime,
  MAX_REPEATS,
  putRepeat,
  type Repeat,
  repeatsIn,
  validRepeat,
  WEEKDAYS,
} from "./repeats.js";

const BASE = "https://alice.example/agent/conversations/";
const DOCUMENT = `${BASE}repeats.ttl`;
const repeat = (change: Partial<Repeat> = {}, slug = "plans"): Repeat => ({
  conversation: `${BASE}${slug}/`,
  question: `${BASE}${slug}/4.ttl`,
  owner: "https://alice.example/profile/card#me",
  days: ["Monday", "Friday"],
  time: "08:00",
  timeZone: "Europe/London",
  since: "2026-12-01T10:00:00.000Z",
  ...change,
});

describe("keeping them", () => {
  it("keeps the selected message digest and refuses conflicting or damaged bindings", async () => {
    const selected = repeat({ questionDigest: `sha-256:${"a".repeat(64)}` });
    const store = new Store();
    putRepeat(store, DOCUMENT, selected);
    const body = await serialize([...store], { format: "text/turtle" });
    const read = async (text: string) =>
      repeatsIn(await parseRdf(text, "text/turtle", { baseIRI: DOCUMENT }), DOCUMENT);
    expect(await read(body)).toEqual([selected]);
    expect(await read(body.replace("a".repeat(64), "broken"))).toEqual([]);
    const other = new Store();
    putRepeat(other, DOCUMENT, { ...selected, questionDigest: `sha-256:${"b".repeat(64)}` });
    expect(repeatsIn(new Store([...store, ...other]), DOCUMENT)).toEqual([]);
  });
  it("reads back what was written, one for each conversation, oldest first", async () => {
    const store = new Store();
    putRepeat(store, DOCUMENT, repeat({ since: "2026-12-02T10:00:00.000Z" }, "later"));
    putRepeat(store, DOCUMENT, repeat({ time: "07:00" }));
    putRepeat(store, DOCUMENT, repeat({ days: ["Sunday", "Tuesday"] }));
    const body = await serialize([...store], { format: "text/turtle" });
    const read = new Store([...(await parseRdf(body, "text/turtle", { baseIRI: DOCUMENT }))]);
    expect(repeatsIn(read, DOCUMENT)).toEqual([
      repeat({ days: ["Tuesday", "Sunday"] }),
      repeat({ since: "2026-12-02T10:00:00.000Z" }, "later"),
    ]);
    dropRepeat(read, DOCUMENT, repeat().conversation);
    expect(repeatsIn(read, DOCUMENT).map(({ conversation }) => conversation)).toEqual([
      `${BASE}later/`,
    ]);
    dropRepeat(read, DOCUMENT, `${BASE}later/`);
    expect(read.size).toBe(0);
  });
  it("takes only what can be used", () => {
    expect(validRepeat(repeat())).toBe(true);
    for (const wrong of [
      { days: [] },
      { days: ["Monday", "Monday"] as const },
      { questionDigest: "" },
      { questionDigest: "wrong" },
      { questionDigest: `sha-256:${"a".repeat(63)}` },
      { time: "24:00" },
      { time: "8:00" },
      { timeZone: "Mars/Base" },
      { since: "soon" },
      { question: `${BASE}other/4.ttl` },
      { question: `${BASE}plans/names.ttl` },
    ]) {
      expect(validRepeat(repeat(wrong))).toBe(false);
      expect(() => putRepeat(new Store(), DOCUMENT, repeat(wrong))).toThrow("Choose a time");
    }
  });
  it("leaves out an entry that is damaged, doubled or about somewhere else", () => {
    const store = new Store();
    const entry = DataFactory.namedNode(`${DOCUMENT}#plans`);
    putRepeat(store, DOCUMENT, repeat());
    const time = DataFactory.namedNode("https://schema.org/startTime");
    store.addQuad(entry, time, DataFactory.literal("09:00"));
    expect(repeatsIn(store, DOCUMENT)).toEqual([]);
    store.removeQuads(store.getQuads(entry, time, null, null));
    expect(repeatsIn(store, DOCUMENT)).toEqual([]);
    store.addQuad(entry, time, DataFactory.namedNode("https://alice.example/eight"));
    expect(repeatsIn(store, DOCUMENT)).toEqual([]);

    const elsewhere = new Store();
    const away = "https://alice.example/notes/plans/";
    putRepeat(elsewhere, DOCUMENT, repeat({ conversation: away, question: `${away}4.ttl` }));
    const deep = `${BASE}a/plans/`;
    expect(repeatsIn(elsewhere, DOCUMENT)).toEqual([]);
    putRepeat(elsewhere, DOCUMENT, repeat({ conversation: deep, question: `${deep}4.ttl` }));
    expect(repeatsIn(elsewhere, DOCUMENT)).toEqual([]);
    const bare = new Store();
    bare.addQuad(
      entry,
      DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
      DataFactory.namedNode("https://schema.org/Schedule"),
    );
    expect(repeatsIn(bare, DOCUMENT)).toEqual([]);
  });
  it("reads no more than there may be", () => {
    const store = new Store();
    for (let n = 0; n <= MAX_REPEATS; n++) putRepeat(store, DOCUMENT, repeat({}, `c${n}`));
    expect(repeatsIn(store, DOCUMENT)).toHaveLength(MAX_REPEATS);
  });
});

describe("when one is due", () => {
  // 28 December 2026 is a Monday.
  const at = (time: string) => new Date(`2026-12-28T${time}:00.000Z`);
  it("comes at its time, and stays for the rest of that day", () => {
    expect(dueTime(repeat(), at("07:59"))).toBeUndefined();
    expect(dueTime(repeat(), at("08:00"))).toBe("2026-12-28T08:00");
    expect(dueTime(repeat(), at("23:59"))).toBe("2026-12-28T08:00");
    expect(dueTime(repeat(), new Date("2026-12-29T08:00:00Z"))).toBeUndefined();
    expect(dueTime(repeat({ days: WEEKDAYS }), new Date("2026-12-29T00:01:00Z"))).toBeUndefined();
  });
  it("counts days and hours on its own clock", () => {
    const tokyo = repeat({ timeZone: "Asia/Tokyo", days: ["Tuesday"] });
    expect(dueTime(tokyo, at("22:59"))).toBeUndefined();
    expect(dueTime(tokyo, at("23:00"))).toBe("2026-12-29T08:00");
    // In summer, 08:00 in London is 07:00 UTC.
    expect(dueTime(repeat(), new Date("2027-07-05T07:00:00Z"))).toBe("2027-07-05T08:00");
  });
  it("still comes when the clocks skip its time", () => {
    const early = repeat({ days: ["Sunday"], time: "01:30" });
    expect(dueTime(early, new Date("2027-03-28T00:59:00Z"))).toBeUndefined();
    expect(dueTime(early, new Date("2027-03-28T01:00:00Z"))).toBe("2027-03-28T01:30");
  });
  it("keeps a late question due for three hours across midnight with the same key", () => {
    const late = repeat({ time: "23:59" });
    const due = "2026-12-28T23:59";
    expect(dueTime(late, at("23:58"))).toBeUndefined();
    expect(dueTime(late, at("23:59"))).toBe(due);
    expect(dueTime(late, new Date("2026-12-29T00:00:03Z"))).toBe(due);
    expect(dueTime(late, new Date("2026-12-29T02:58:59Z"))).toBe(due);
    expect(dueTime(late, new Date("2026-12-29T03:00:00Z"))).toBeUndefined();
    expect(dueTime(late, new Date("2026-12-30T00:01:00Z"))).toBeUndefined();
    expect(
      dueTime({ ...late, since: "2026-12-29T00:00:00Z" }, new Date("2026-12-29T00:01:00Z")),
    ).toBeUndefined();
    expect(dueTime({ ...late, time: "20:00" }, new Date("2026-12-29T00:01:00Z"))).toBeUndefined();
  });
  it("takes yesterday from the chosen clock even at a year boundary", () => {
    const japan = repeat({ days: ["Thursday"], time: "23:45", timeZone: "Asia/Tokyo" });
    const nextYear = new Date("2026-12-31T15:30:00Z");
    expect(dueTime(japan, nextYear)).toBe("2026-12-31T23:45");
    expect(dueTime({ ...japan, days: ["Friday"] }, nextYear)).toBeUndefined();
    expect(dueTime({ ...japan, days: WEEKDAYS, time: "00:00" }, nextYear)).toBe("2027-01-01T00:00");
  });
  it("keeps one identity in a repeated hour and none from before the choice", () => {
    const repeatedHour = repeat({ days: ["Sunday"], time: "01:30" });
    expect(dueTime(repeatedHour, new Date("2027-10-31T00:35:00Z"))).toBe("2027-10-31T01:30");
    expect(dueTime(repeatedHour, new Date("2027-10-31T01:35:00Z"))).toBe("2027-10-31T01:30");
    expect(
      dueTime({ ...repeatedHour, since: "2027-10-31T01:10:00Z" }, new Date("2027-10-31T00:35:00Z")),
    ).toBeUndefined();
  });
  it("makes up for nothing from before it was chosen", () => {
    expect(dueTime(repeat({ since: "2026-12-28T09:00:00Z" }), at("10:00"))).toBeUndefined();
    expect(dueTime(repeat({ since: "2026-12-28T08:00:20Z" }), at("08:01"))).toBeUndefined();
    expect(dueTime(repeat({ since: "2026-12-28T07:00:00Z" }), at("08:00"))).toBeDefined();
  });
});
