// AUTHORED-BY Claude Fable 5.2
import { afterEach, describe, expect, test } from "vitest";
import {
  type Installation,
  type PushRegistration,
  type PushState,
  removeRegistration,
} from "../src/push-state.js";
import type { RelayStore } from "../src/store.js";

export interface StoreHarness {
  /** Two relay processes' views of one backend. */
  stores: [RelayStore, RelayStore];
  /**
   * Replay lifetime the suite reserves with. On a real clock make it far longer than the test
   * can run, so "still held" never depends on how fast the runner is.
   */
  ttl: number;
  /**
   * Real clocks only: lifetime of the separate key whose expiry is observed. The one timing
   * assumption is that `advance` waits at least this long, which a slow runner only helps.
   */
  expiryTtl?: number;
  /** Moves the backend's clock (or waits) by this many milliseconds. */
  advance(ms: number): Promise<void> | void;
  /** The clock is controlled, so the expiry boundary can be asserted to the millisecond. */
  exactClock: boolean;
  close?(): Promise<void> | void;
}

const installation = (id: string, extra: Partial<Installation> = {}): Installation => ({
  installationId: id,
  platform: "android",
  pushToken: "token",
  tokenVersion: 0,
  tokenUpdatedAt: 1,
  devicePublicKey: "device-key",
  authSecret: "auth-secret",
  deviceSigningKey: { kty: "EC", crv: "P-256", x: "x", y: "y" },
  activated: false,
  challengeHash: "challenge",
  challengeAttempts: [],
  createdAt: 1,
  admittedBy: "https://id.example/me",
  ...extra,
});
const registration = (id: string, installationId: string): PushRegistration => ({
  registrationId: id,
  installationId,
  webId: "https://id.example/me",
  protocol: "solid",
  storage: "https://pod.example/",
  topics: [
    { index: 0, kind: "inbox", topic: "https://pod.example/inbox/", channel: "c", expiresAt: 9 },
    {
      index: 1,
      kind: "chat",
      topic: "https://pod.example/chat",
      channel: "d",
      sender: "s",
      expiresAt: 9,
    },
  ],
  expiresAt: 9,
  inboxSecretHash: "hash",
});
const snapshot = (store: RelayStore) => store.transaction((state) => state);
/** No registration without its installation: the P3 lifecycle invariant. */
function expectNoDangling(state: PushState) {
  for (const entry of state.registrations.values())
    expect(state.installations.has(entry.installationId)).toBe(true);
}

/** The behaviour every RelayStore backend owes the relay, asserted from two instances. */
export function relayStoreContract(name: string, create: () => Promise<StoreHarness>) {
  describe(`RelayStore contract: ${name}`, () => {
    let harness: StoreHarness | undefined;
    async function open() {
      harness = await create();
      return harness;
    }
    afterEach(async () => {
      await harness?.close?.();
      harness = undefined;
    });

    test("a replay key has exactly one winner across instances until it expires", async () => {
      const h = await open();
      const [a, b] = h.stores;
      const claims = await Promise.all(
        Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).insertIfAbsent("proof", h.ttl)),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await a.insertIfAbsent("other-proof", h.ttl)).toBe(true);
      expect(await b.insertIfAbsent("other-proof", h.ttl)).toBe(false);
      expect(await a.insertIfAbsent("proof", h.ttl)).toBe(false);
      expect(await b.insertIfAbsent("proof", h.ttl)).toBe(false);
      let expired = "proof";
      let life = h.ttl;
      if (h.exactClock) {
        await h.advance(h.ttl - 1);
        expect(await b.insertIfAbsent("proof", h.ttl)).toBe(false);
        await h.advance(1);
      } else {
        if (h.expiryTtl === undefined) throw new Error("A real-clock harness needs expiryTtl");
        expired = "short-proof";
        life = h.expiryTtl;
        expect(await a.insertIfAbsent(expired, life)).toBe(true);
        await h.advance(life);
        // The long-lived reservations outlast the wait.
        expect(await b.insertIfAbsent("proof", h.ttl)).toBe(false);
        expect(await a.insertIfAbsent("other-proof", h.ttl)).toBe(false);
      }
      expect(
        (
          await Promise.all([a.insertIfAbsent(expired, life), b.insertIfAbsent(expired, life)])
        ).filter(Boolean),
      ).toHaveLength(1);
    });

    test("refuses replay lifetimes that would not expire or not reserve", async () => {
      const [a] = (await open()).stores;
      for (const ttl of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
        await expect(a.insertIfAbsent("bad", ttl)).rejects.toThrow("lifetime");
      expect(await a.insertIfAbsent("bad", 1_000)).toBe(true);
    });

    test("commits are visible to the other instance and keep every stored field", async () => {
      const [a, b] = (await open()).stores;
      expect(await a.transaction((state) => state.installations.size)).toBe(0);
      const stored = installation("i1", { challengeAttempts: [1, 2], activated: true });
      const attached = { ...registration("r1", "i1"), unauthenticated: true };
      await a.transaction((state) => {
        state.installations.set("i1", stored);
        state.registrations.set("r1", attached);
      });
      const seen = await snapshot(b);
      expect([...seen.installations]).toEqual([["i1", stored]]);
      expect([...seen.registrations]).toEqual([["r1", attached]]);
    });

    test("a throwing transaction commits nothing and later transactions still run", async () => {
      const [a, b] = (await open()).stores;
      await expect(
        a.transaction((state) => {
          state.installations.set("rollback", installation("rollback"));
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
      await expect(a.transaction(async () => undefined)).rejects.toThrow("synchronous");
      expect((await snapshot(b)).installations.size).toBe(0);
      expect((await snapshot(a)).installations.size).toBe(0);
    });

    test("returned and retained state cannot reach the stored state", async () => {
      const [a, b] = (await open()).stores;
      await a.transaction((state) => void state.installations.set("i1", installation("i1")));
      const returned = await a.transaction((state) => state);
      returned.installations.set("external", installation("external"));
      (returned.installations.get("i1") as Installation).activated = true;
      let retained: PushState | undefined;
      await a.transaction((state) => {
        retained = state;
      });
      (retained as PushState).installations.delete("i1");
      for (const store of [a, b])
        expect([...(await snapshot(store)).installations]).toEqual([["i1", installation("i1")]]);
    });

    test("two instances racing one registration compare-and-set: exactly one creates it", async () => {
      const [a, b] = (await open()).stores;
      await a.transaction((state) => void state.installations.set("i1", installation("i1")));
      const claim = (store: RelayStore, webId: string) =>
        store.transaction((state) => {
          if (state.registrations.has("r1")) return false;
          state.registrations.set("r1", { ...registration("r1", "i1"), webId });
          return true;
        });
      const won = await Promise.all([
        claim(a, "https://id.example/a"),
        claim(b, "https://id.example/b"),
      ]);
      expect(won.filter(Boolean)).toHaveLength(1);
      // The loser's write is absent, not merged or last-writer-wins.
      expect((await snapshot(a)).registrations.get("r1")?.webId).toBe(
        won[0] ? "https://id.example/a" : "https://id.example/b",
      );
    });

    test("two instances racing one activation nonce: exactly one consumes it", async () => {
      const [a, b] = (await open()).stores;
      await a.transaction((state) => void state.installations.set("i1", installation("i1")));
      const activate = (store: RelayStore) =>
        store.transaction((state) => {
          const live = state.installations.get("i1");
          if (!live || live.activated || live.challengeHash !== "challenge") return false;
          live.activated = true;
          live.challengeHash = "";
          return true;
        });
      const won = await Promise.all([activate(a), activate(b), activate(a), activate(b)]);
      expect(won.filter(Boolean)).toHaveLength(1);
      expect((await snapshot(b)).installations.get("i1")).toMatchObject({
        activated: true,
        challengeHash: "",
      });
    });

    test("concurrent counter updates from both instances lose no increment", async () => {
      const [a, b] = (await open()).stores;
      await a.transaction((state) => void state.installations.set("i1", installation("i1")));
      const granted = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          (i % 2 ? a : b).transaction((state) => {
            const live = state.installations.get("i1") as Installation;
            // The three-per-hour challenge budget: check and spend in one step.
            const allowed = live.challengeAttempts.length < 3;
            if (allowed) live.challengeAttempts.push(i);
            live.tokenVersion++;
            return allowed;
          }),
        ),
      );
      const live = (await snapshot(a)).installations.get("i1") as Installation;
      expect(live.tokenVersion).toBe(12);
      expect(granted.filter(Boolean)).toHaveLength(3);
      expect(live.challengeAttempts).toHaveLength(3);
    });

    test("concurrent last-registration deletions leave no orphan installation", async () => {
      const [a, b] = (await open()).stores;
      await a.transaction((state) => {
        state.installations.set("i1", installation("i1"));
        state.installations.set("i2", installation("i2"));
        state.registrations.set("r1", registration("r1", "i1"));
        state.registrations.set("r2", registration("r2", "i1"));
        state.registrations.set("r3", registration("r3", "i2"));
      });
      await Promise.all([
        a.transaction((state) => removeRegistration(state, "r1")),
        b.transaction((state) => removeRegistration(state, "r2")),
      ]);
      const state = await snapshot(a);
      expect([...state.installations.keys()]).toEqual(["i2"]);
      expect([...state.registrations.keys()]).toEqual(["r3"]);
    });

    test("a deletion racing an attachment never deletes a live installation", async () => {
      const [a, b] = (await open()).stores;
      await a.transaction((state) => {
        state.installations.set("i1", installation("i1"));
        state.registrations.set("r1", registration("r1", "i1"));
      });
      const [, attached] = await Promise.all([
        a.transaction((state) => removeRegistration(state, "r1")),
        b.transaction((state) => {
          if (!state.installations.has("i1")) return false;
          state.registrations.set("r2", registration("r2", "i1"));
          return true;
        }),
      ]);
      const state = await snapshot(b);
      expectNoDangling(state);
      expect(state.registrations.has("r1")).toBe(false);
      expect(state.registrations.has("r2")).toBe(attached);
      expect(state.installations.has("i1")).toBe(attached);
    });
  });
}
