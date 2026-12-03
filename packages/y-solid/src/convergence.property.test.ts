// AUTHORED-BY Claude Fable 5.2
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Doc, encodeStateVector } from "yjs";
import { SolidPersistence } from "./provider.js";
import { makeStorage, members, PROTOCOLS } from "./testStorage.js";

type Op =
  | { kind: "insert"; client: number; position: number; value: string }
  | { kind: "delete"; client: number; position: number; length: number }
  | { kind: "set"; client: number; key: string; value: number }
  | { kind: "flush" | "sync" | "compact"; client: number };

const CLIENTS = 4;
const client = fc.nat({ max: CLIENTS - 1 });

const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant("insert" as const),
      client,
      position: fc.nat({ max: 40 }),
      value: fc.string({ minLength: 1, maxLength: 4 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("delete" as const),
      client,
      position: fc.nat({ max: 40 }),
      length: fc.integer({ min: 1, max: 5 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("set" as const),
      client,
      key: fc.constantFrom("a", "b", "c"),
      value: fc.nat({ max: 9 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constantFrom("flush" as const, "sync" as const), client }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("compact" as const), client }) },
);

/** Each step runs one to three operations concurrently, so their requests interleave. */
const schedule = fc.array(fc.array(op, { minLength: 1, maxLength: 3 }), {
  minLength: 1,
  maxLength: 25,
});

describe.each(PROTOCOLS)("convergence on the memory backend (%s)", (protocol) => {
  it("N clients, random edits, interleavings and compactions end in identical state vectors", async () => {
    await fc.assert(
      fc.asyncProperty(schedule, fc.integer({ min: 2, max: CLIENTS }), async (steps, count) => {
        // A small page size makes LWS listings span several pages.
        const { storage, container } = await makeStorage(protocol, { pageSize: 3 });
        const errors: Error[] = [];
        const clients = await Promise.all(
          Array.from({ length: count }, async () => {
            const doc = new Doc();
            const provider = new SolidPersistence({
              doc,
              container,
              storage,
              compaction: false,
              debounceMs: 0,
            });
            provider.on("error", (error) => errors.push(error));
            await provider.whenSynced;
            return { doc, provider };
          }),
        );
        const run = async (step: Op): Promise<void> => {
          const { doc, provider } = clients[step.client % count] as (typeof clients)[number];
          const body = doc.getText("body");
          switch (step.kind) {
            case "insert":
              body.insert(Math.min(step.position, body.length), step.value);
              break;
            case "delete": {
              const position = Math.min(step.position, body.length);
              body.delete(position, Math.min(step.length, body.length - position));
              break;
            }
            case "set":
              doc.getMap("meta").set(step.key, step.value);
              break;
            case "flush":
              await provider.flush();
              break;
            case "sync":
              await provider.sync();
              break;
            case "compact":
              await provider.compact();
              break;
          }
        };
        for (const step of steps) await Promise.all(step.map(run));

        for (const { provider } of clients) await provider.flush();
        for (const { provider } of clients) await provider.sync();
        // A reader that never saw the history loads the same state from what is left.
        const late = new Doc();
        const reader = new SolidPersistence({ doc: late, container, storage, compaction: false });
        reader.on("error", (error) => errors.push(error));
        await reader.whenSynced;

        const docs = [...clients.map((entry) => entry.doc), late];
        const vector = encodeStateVector(late);
        for (const doc of docs) {
          expect(encodeStateVector(doc)).toEqual(vector);
          expect(doc.getText("body").toString()).toBe(late.getText("body").toString());
          expect(doc.getMap("meta").toJSON()).toEqual(late.getMap("meta").toJSON());
        }
        expect(errors).toEqual([]);

        // One more compaction leaves a single snapshot that still holds everything.
        await clients[0]?.provider.compact();
        const remaining = await members(storage, container);
        expect(remaining.length).toBeLessThanOrEqual(1);
        const compacted = new Doc();
        await new SolidPersistence({ doc: compacted, container, storage, compaction: false })
          .whenSynced;
        expect(encodeStateVector(compacted)).toEqual(vector);
        expect(compacted.getText("body").toString()).toBe(late.getText("body").toString());
        for (const { provider } of clients) provider.destroy();
      }),
      { numRuns: 60 },
    );
  }, 60_000);
});
