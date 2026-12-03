// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";
import { container, etag } from "./case-helpers.js";
import { sq8Cases } from "./optional-cases.js";
import type { ConformanceCase } from "./types.js";

const TOTAL = 100;

/** ADR-008 A1: a restart loses nothing. Needs a target that owns the server process. */
const durable: ConformanceCase = {
  id: "SQ-1-durable-restart",
  requires: [],
  needs: ["restart"],
  async run(target) {
    assert(target.restart, "Missing restart fixture");
    const parent = await container(target, "sq1-durable");
    const before = new Map<string, { etag: string; bytes: Uint8Array; up: string | null }>();
    for (let start = 0; start < TOTAL; start += 16) {
      const created = await Promise.all(
        Array.from({ length: Math.min(16, TOTAL - start) }, (_, offset) => {
          const index = start + offset;
          return index % 2 === 0
            ? target.storage.create(parent, Uint8Array.from([0, 255, index, 13, 10]), {
                name: `blob-${index}.bin`,
                contentType: "application/octet-stream",
              })
            : target.storage.create(parent, `<#it> <https://example.org/index> ${index} .\n`, {
                name: `doc-${index}.ttl`,
                contentType: "text/turtle",
              });
        }),
      );
      for (const item of created) {
        const read = await target.storage.read(item.url);
        before.set(item.url, {
          etag: await etag(target.storage, item.url),
          bytes: await read.bytes(),
          up: await target.storage.parentOf(item.url),
        });
      }
    }
    assert.equal(before.size, TOTAL);
    await target.restart();
    for (const [url, expected] of before) {
      const read = await target.storage.read(url);
      assert.deepEqual(await read.bytes(), expected.bytes, "Bytes changed across the restart");
      assert.equal(read.etag, expected.etag, "ETag changed across the restart");
      assert.equal(await target.storage.parentOf(url), expected.up, "Containment changed");
    }
    const listed = new Set<string>();
    for await (const entry of target.storage.listAll(parent)) listed.add(entry.url);
    assert.deepEqual([...listed].sort(), [...before.keys()].sort());
  },
};

/**
 * Acceptance tests the harness cannot evaluate until the named ask lands. Each is listed so the
 * matrix shows it, and names the scenario to alias (as SQ-8 does) once the server supports it.
 */
const waiting: readonly (readonly [id: string, ask: string])[] = [
  // Anonymous image pull and two deployed hosts: nothing a local target can observe.
  ["SQ-2-published-image", "A2"],
  // Zero-probe discovery with serverSearch/realtimeCollab advertised; extends SC-CAP.
  ["SQ-3-advertisement", "A3"],
  // SSE subscription with revocation closing the stream; alias SC-NOTIFY-push-events.
  ["SQ-4a-sse-notifications", "A4"],
  // /sparql in LWS mode scoped by grants; needs a serverSearch scenario and two grantees.
  ["SQ-4b-lws-sparql", "A4"],
  // Yjs relay convergence and presence; alias SC-SYNC once y-solid live mode exists.
  ["SQ-5-crdt-sync", "A5"],
  // RFC 9728 challenge with legacyLwsChallenge:false; alias SC-AUTH-challenge-login-retry.
  ["SQ-6-rfc9728-challenge", "A6"],
  // npm packages and an LWS switch for the WASM server: a release check, not a storage one.
  ["SQ-7-npm-release", "A7"],
  // Cross-origin browser access; a Playwright lane in the app repositories.
  ["SQ-9-lws-cors", "A9"],
  // ACP in Solid mode; alias SC-ACCESS-second-identity with an ACP sparq-solid target.
  ["SQ-10-solid-acp", "A10"],
];

/** SQ-1..10 (ADR-008 Part B); they run only on sparq targets. */
export const sqCases: readonly ConformanceCase[] = [
  durable,
  ...sq8Cases,
  ...waiting.map(
    ([id, pending]): ConformanceCase => ({
      id,
      requires: [],
      pending,
      async run() {
        throw new Error("Pending scenarios are never run");
      },
    }),
  ),
];
