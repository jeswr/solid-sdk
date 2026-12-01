// AUTHORED-BY Claude Fable 5.2
import { expect, test, vi } from "vitest";
import { createFakeAccountManager, createFakeSuite, createNotify } from "./testing.js";

const ALICE = "https://alice.example/profile#me";
const BOB = "https://bob.example/profile#me";

test("the fake manager follows the account-manager contract without credentials", async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response("ok"));
  const manager = createFakeAccountManager({
    accounts: [
      { webId: ALICE },
      { webId: BOB, issuer: "https://op.example/", storages: ["https://pod.example/bob/"] },
    ],
    signedIn: [ALICE, BOB],
    fetch: transport,
  });
  const changes = vi.fn();
  const expired = vi.fn();
  const stopChange = manager.on("change", changes);
  manager.on("expired", expired);
  expect(manager.accounts().map((identity) => identity.webId)).toEqual([ALICE, BOB]);
  expect(manager.active()).toMatchObject({
    webId: ALICE,
    issuer: "https://alice.example/",
    storages: ["https://alice.example/"],
    protocol: "solid-oidc",
  });
  expect(await manager.restoreAll()).toHaveLength(2);
  // Removing an account that is not active leaves the active one alone.
  await manager.remove(BOB);
  expect(manager.active()?.webId).toBe(ALICE);
  expect((await manager.add({ webId: BOB })).webId).toBe(BOB);
  expect(manager.active()?.webId).toBe(BOB);
  await manager.switchTo(ALICE);
  await manager.switchTo(BOB);
  expect(manager.active()?.storages).toEqual(["https://pod.example/bob/"]);
  await expect(manager.switchTo("https://nobody.example/#me")).rejects.toThrow("Unknown account");
  expect(() => manager.fetchFor("https://nobody.example/#me")).toThrow("Unknown account");
  expect(manager.fetchFor(ALICE)).not.toBe(manager.fetchFor(BOB));
  await manager.fetch("https://pod.example/bob/a");
  await manager.fetchFor(ALICE)("https://alice.example/a");
  expect(transport).toHaveBeenCalledTimes(2);

  const auth = manager.authFor(BOB);
  expect(await auth.identity()).toMatchObject({ webId: BOB });
  expect(await auth.restore()).toMatchObject({ webId: BOB });
  expect(auth.fetchFor({ webId: BOB, issuer: "https://op.example/" })).toBe(auth.fetch);
  expect(await auth.remembered()).toEqual([]);
  expect(await auth.retireIfOwnedBy({ webId: BOB, issuer: "x" })).toEqual({
    retired: false,
    reason: "no-grant",
  });
  const events = vi.fn();
  const stop = auth.on("logout", events);
  auth.on("logout", events)();
  auth.on("expired", events);
  manager.expire("https://nobody.example/#me");
  manager.expire(BOB);
  expect(expired).toHaveBeenCalledWith(BOB);
  expect(events).toHaveBeenCalledWith(expect.objectContaining({ type: "expired", identity: null }));
  expect(manager.active()?.webId).toBe(ALICE);
  stop();

  // The anonymous core signs in through add(), and a core's logout removes only its account.
  const anonymous = manager.authFor(null);
  expect(manager.authFor("https://nobody.example/#me")).toBe(anonymous);
  expect(await anonymous.restore()).toBeNull();
  await anonymous.logout();
  await anonymous.fetch("https://public.example/");
  expect(await anonymous.login({ issuer: "https://op.example/" })).toMatchObject({ webId: BOB });
  await expect(manager.add({ webId: "https://nobody.example/#me" })).rejects.toThrow(
    "No fake account",
  );
  await manager.authFor(BOB).logout();
  expect(manager.accounts().map((identity) => identity.webId)).toEqual([ALICE]);
  await manager.remove("https://nobody.example/#me");
  await manager.remove(ALICE);
  expect(manager.active()).toBeNull();
  await manager.fetch("https://public.example/");
  expect(transport).toHaveBeenCalledTimes(4);

  const count = changes.mock.calls.length;
  stopChange();
  manager.on("change", changes);
  manager.dispose();
  expect((await manager.add()).webId).toBe(ALICE);
  expect(changes).toHaveBeenCalledTimes(count);
});

test("defaults: Alice is signed in, the transport answers 404, storages are per root and protocol", async () => {
  const suite = createFakeSuite({ protocol: "lws" });
  expect(suite.manager.active()?.webId).toBe(ALICE);
  expect((await suite.manager.fetch("https://alice.example/x")).status).toBe(404);
  expect(suite.storage()).toBe(suite.storage("https://alice.example/"));
  expect(suite.storage().protocol).toBe("lws");
  expect(suite.storage("https://other.example/")).not.toBe(suite.storage());
  expect(createFakeSuite().storage().protocol).toBe("solid");
  expect(() => createFakeSuite({ signedIn: [] }).storage()).toThrow("No active fake account");
  expect(suite.adapters.createOutbox?.(ALICE)).toBeNull();
  expect(createNotify).toBeTypeOf("function");
});
