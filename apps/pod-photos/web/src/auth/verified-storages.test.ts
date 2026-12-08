// AUTHORED-BY Claude Fable 5.2
// The storages discovery may read with the session fetch: what the sign-in core has verified for
// the session's account, and nothing else (sst-t0ke L3).
import { beforeEach, describe, expect, it, vi } from "vitest";

const ALICE = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const FIRST = "https://storage.example/alice/";
const SECOND = "https://second.example/alice/";

type Core = { identity(): Promise<{ webId: string | null; storages: readonly string[] } | null> };
const shared = vi.hoisted(() => ({ getPodAuth: vi.fn() }));
// The app's own core getter is what `createAppPodAuth` returns.
vi.mock("@jeswr/app-session", async (original) => ({
  ...(await original<typeof import("@jeswr/app-session")>()),
  createAppPodAuth: () => shared.getPodAuth,
}));

import { getPodAuth, verifiedStorages } from "./pod-auth";

const holding = (identity: Awaited<ReturnType<Core["identity"]>>) => async (): Promise<Core> => ({
  identity: async () => identity,
});

beforeEach(() => {
  shared.getPodAuth.mockReset();
});

describe("verifiedStorages", () => {
  it("returns every storage the core has verified for the account, as a copy", async () => {
    const storages = [FIRST, SECOND];
    const result = await verifiedStorages(ALICE, holding({ webId: ALICE, storages }));
    expect(result).toEqual([FIRST, SECOND]);
    expect(result).not.toBe(storages);
  });

  it("returns none when the core has verified none", async () => {
    expect(await verifiedStorages(ALICE, holding({ webId: ALICE, storages: [] }))).toEqual([]);
  });

  it.each([
    ["another account is signed in", { webId: BOB, storages: ["https://storage.example/bob/"] }],
    ["nobody is signed in", null],
    ["the identity has no WebID", { webId: null, storages: [FIRST] }],
  ])("returns none when %s", async (_case, identity) => {
    expect(await verifiedStorages(ALICE, holding(identity))).toEqual([]);
  });

  it("returns none when the core cannot be created or asked", async () => {
    const noCore = async (): Promise<Core> => {
      throw new Error("Browser required");
    };
    const noAnswer = async (): Promise<Core> => ({
      identity: async () => {
        throw new Error("storage unavailable");
      },
    });
    expect(await verifiedStorages(ALICE, noCore)).toEqual([]);
    expect(await verifiedStorages(ALICE, noAnswer)).toEqual([]);
  });

  it("asks the app's own sign-in core by default", async () => {
    expect(getPodAuth).toBe(shared.getPodAuth);
    shared.getPodAuth.mockImplementation(holding({ webId: ALICE, storages: [SECOND] }));
    expect(await verifiedStorages(ALICE)).toEqual([SECOND]);
    expect(shared.getPodAuth).toHaveBeenCalledTimes(1);
  });
});
