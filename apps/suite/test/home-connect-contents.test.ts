// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { afterEach, describe, expect, it } from "vitest";
import { contentsCopy } from "../src/apps/home/lib/connect/contents-copy";
import { setDateLocale } from "../src/lib/dates";

afterEach(() => setDateLocale(undefined));
const SCHEMA = "https://schema.org/";
const kind = (name: string, items: number, names: string[] = [], from?: string, to = from) => ({
  forClass: name.includes(":") ? name : SCHEMA + name,
  items,
  names,
  ...(from && to && { from: new Date(from), to: new Date(to) }),
});
const say = (id: string, kinds: ReturnType<typeof kind>[], skipped = 0, unread = 0) => {
  setDateLocale("en-GB");
  return contentsCopy({ kinds, skipped, unread }, id);
};

describe("what a file holds, in words", () => {
  it("counts, dates and names each kind of thing", () => {
    expect(
      say("netflix", [
        kind("WatchAction", 1204, ["Paper Lanterns", "Night Ferry"], "2019-03-01", "2026-02-14"),
      ]),
    ).toEqual([
      // Intl puts thin spaces around the dash.
      "1,204 titles you watched (1 Mar 2019\u2009–\u200914 Feb 2026), such as “Paper Lanterns” and “Night Ferry”",
    ]);
    expect(say("goodreads", [kind("Book", 1, ["The Glass Orchard"], "2026-01-03")])).toEqual([
      "1 book (3 Jan 2026): “The Glass Orchard”",
    ]);
    expect(say("whatsapp", [kind("Message", 3)])).toEqual(["3 messages"]);
  });

  it("uses the service's own words, and shortens a long name", () => {
    const [line] = say("chatgpt", [kind("TextDigitalDocument", 2, ["A ".repeat(60)])]);
    expect(line).toMatch(/^2 conversations, such as “A A .*A…”$/);
    expect(line?.length).toBeLessThan(90);
    expect(say("google-takeout", [kind("WatchAction", 1)])).toEqual(["1 video you watched"]);
    expect(say("google-takeout", [kind("WatchAction", 1, ["Watched Ferns"])])).toEqual([
      "1 video you watched: “Ferns”",
    ]);
  });

  it("never names a reading after what it measures", () => {
    const observation = `${NS.HEALTH}Observation`;
    expect(say("whoop", [kind(observation, 5, ["Asleep duration"])])).toEqual(["5 readings"]);
  });

  it("counts things it has no word for together, and what holds others not at all", () => {
    const [folder, state] = [
      "http://schema.org/Conversation",
      "https://jeswr.org/fedcon#EmailMarkupState",
    ];
    expect(
      say("google-takeout", [
        kind("http://schema.org/EmailMessage", 4),
        kind("Order", 1),
        kind("ParcelDelivery", 1),
        kind(folder as string, 3),
        kind(state as string, 2),
      ]),
    ).toEqual(["4 emails", "2 other items"]);
    expect(say("x", [kind("Order", 1)])).toEqual(["1 item"]);
  });

  it("says what is left out", () => {
    expect(say("netflix", [kind("WatchAction", 1)], 1)).toEqual([
      "1 title you watched",
      "1 that can't be read, so it is left out",
    ]);
    expect(say("netflix", [], 2)).toEqual(["2 that can't be read, so they are left out"]);
    expect(say("netflix", [kind("WatchAction", 1)], 0, 1)).toEqual([
      "1 title you watched",
      "1 file that can't be read, so it is left out",
    ]);
    expect(say("netflix", [kind("WatchAction", 1)], 0, 2)[1]).toBe(
      "2 files that can't be read, so they are left out",
    );
  });
});
