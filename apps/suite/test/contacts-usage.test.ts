// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import {
  combinedUsage,
  FREQUENT_LIMIT,
  frequentContacts,
  MAX_USAGE_ENTRIES,
  readUsage,
  recordUsage,
  saveUsage,
  usageKey,
} from "../src/apps/contacts/state/usage";

function memory(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(usageKey("https://me.example/#me"), initial);
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}
const me = "https://me.example/#me";

describe("Contacts usage counts", () => {
  it("scopes the stored counts to the account", () => {
    expect(usageKey(me)).toBe("solid-suite:contacts:usage:https://me.example/#me");
  });

  it("reads nothing when the store is empty, unreadable or not a list", () => {
    expect(readUsage(memory(), me).size).toBe(0);
    expect(readUsage(memory("{not json"), me).size).toBe(0);
    expect(readUsage(memory('{"a":1}'), me).size).toBe(0);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
    };
    expect(readUsage(throwing, me).size).toBe(0);
  });

  it("keeps only well-formed entries and drops extra fields", () => {
    const stored = JSON.stringify([
      ["a", { count: 2, last: 5, extra: true }],
      "loose",
      ["only-id"],
      [1, { count: 1, last: 1 }],
      ["null", null],
      ["text", "usage"],
      ["count-text", { count: "1", last: 1 }],
      ["fraction", { count: 1.5, last: 1 }],
      ["zero", { count: 0, last: 1 }],
      ["last-text", { count: 1, last: "1" }],
      ["last-null", { count: 1, last: null }],
    ]);
    expect([...readUsage(memory(stored), me)]).toEqual([["a", { count: 2, last: 5 }]]);
  });

  it("counts each action, saves it and ranks by count, then recency, then id", () => {
    const storage = memory();
    let usage = recordUsage(storage, me, new Map(), "b", 10);
    usage = recordUsage(storage, me, usage, "a", 10);
    usage = recordUsage(storage, me, usage, "c", 20);
    usage = recordUsage(storage, me, usage, "b", 30);
    expect([...usage]).toEqual([
      ["b", { count: 2, last: 30 }],
      ["c", { count: 1, last: 20 }],
      ["a", { count: 1, last: 10 }],
    ]);
    expect(readUsage(storage, me)).toEqual(usage);
    // Equal count and time: the id decides, whichever order the entries arrive in.
    const tie = recordUsage(storage, me, new Map([["z", { count: 1, last: 1 }]]), "y", 1);
    expect([...tie.keys()]).toEqual(["y", "z"]);
    const reversed = recordUsage(storage, me, new Map([["a", { count: 1, last: 1 }]]), "b", 1);
    expect([...reversed.keys()]).toEqual(["a", "b"]);
  });

  it("caps a count and forgets the least used contacts beyond the limit", () => {
    const storage = memory();
    const capped = recordUsage(
      storage,
      me,
      new Map([["a", { count: 1_000_000, last: 1 }]]),
      "a",
      2,
    );
    expect(capped.get("a")).toEqual({ count: 1_000_000, last: 2 });
    const many = new Map(
      Array.from(
        { length: MAX_USAGE_ENTRIES },
        (_, i) => [`p${i}`, { count: 2, last: i }] as const,
      ),
    );
    const next = recordUsage(storage, me, many, "new", 1000);
    expect(next.size).toBe(MAX_USAGE_ENTRIES);
    expect(next.has("new")).toBe(false);
    expect(next.has("p0")).toBe(true);
  });

  it("lists reached contacts most used first, skipping removed ones and stopping at the limit", () => {
    const contacts = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}` }));
    const usage = new Map([
      ["gone", { count: 9, last: 9 }],
      ["c2", { count: 1, last: 1 }],
      ["c1", { count: 3, last: 1 }],
    ]);
    expect(frequentContacts(contacts, usage).map((c) => c.id)).toEqual(["c1", "c2"]);
    const all = new Map(contacts.map((c, i) => [c.id, { count: 1, last: i }]));
    expect(frequentContacts(contacts, all)).toHaveLength(FREQUENT_LIMIT);
    expect(frequentContacts(contacts, all, 2).map((c) => c.id)).toEqual(["c29", "c28"]);
  });

  it("adds up what was done with contacts that are merged, and can put a count back", () => {
    const usage = new Map([
      ["kept", { count: 2, last: 50 }],
      ["copy", { count: 3, last: 90 }],
    ]);
    expect(combinedUsage(usage, ["kept", "copy", "unused"])).toEqual({ count: 5, last: 90 });
    expect(combinedUsage(usage, ["unused"])).toBeUndefined();
    const storage = memory();
    const saved = saveUsage(storage, me, usage, "kept", { count: 5, last: 90 });
    expect(readUsage(storage, me).get("kept")).toEqual({ count: 5, last: 90 });
    expect(saveUsage(storage, me, saved, "kept", undefined).has("kept")).toBe(false);
    expect([...readUsage(storage, me).keys()]).toEqual(["copy"]);
  });
});
