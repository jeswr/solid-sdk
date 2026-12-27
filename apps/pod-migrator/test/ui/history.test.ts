// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { MoveRow } from "../../src/engine/record.js";
import { accountPair, listMoves, openMove, removeMove } from "../../src/history.js";
import { browserHistory } from "./history-fake.js";

const from = {
  root: "https://old.test/p/",
  ownerWebId: "https://identity.test/old#me",
  token: "TOKEN_OLD",
};
const to = {
  root: "https://new.test/p/",
  ownerWebId: "https://identity.test/new#me",
  accessToken: "TOKEN_NEW",
};
const pair = accountPair(from, to);
const options = {
  destination: to.root,
  leaving: true,
  rewriteIris: true,
  rewriteWebId: false,
  authorization: "TOKEN_HEADER",
};
const row = (i: number): MoveRow => ({
  sourceUrl: from.root + i,
  targetUrl: to.root + i,
  stage: "copied",
  hash: "c".repeat(64),
  pending: true,
  acl: `${to.root + i}.acl`,
  aclEtag: '"tag"',
  etag: '"file"',
  contentType: "text/plain",
});
afterEach(() => vi.unstubAllGlobals());

it("restores more than 10,000 items across opens, one small row each, without any credentials or rule bodies", async () => {
  const { stores, writes } = browserHistory();
  const move = await openMove(pair, options);
  const count = 10_005;
  const excluded = `${from.root}left/`;
  const saved = await move.run([excluded], async () => {
    for (let i = 0; i < count; i++) {
      const tainted = {
        ...row(i),
        accessToken: "TOKEN_ACCESS",
        refreshToken: "TOKEN_REFRESH",
        turtle: "RULES",
        body: "PRIVATE_BYTES",
      };
      await move.journal.put(tainted);
    }
    await move.journal.put({ ...row(4), stage: "sharing" });
    return false;
  });
  expect(saved.done).toBe(false);
  expect(writes.length).toBeLessThan(count + 8);
  expect(writes.every((write) => write.size < 650)).toBe(true);
  const items = stores.get("items");
  expect(items?.size).toBe(count + 1);
  for (const entries of stores.values())
    expect(JSON.stringify([...entries])).not.toMatch(/TOKEN|PRIVATE_BYTES|RULES/);
  const reopened = await openMove(pair, options);
  expect(reopened.excluded).toEqual([excluded]);
  expect(reopened.journal.previous.size).toBe(count);
  expect(reopened.journal.previous.get(row(4).sourceUrl)).toMatchObject({
    ...row(4),
    stage: "sharing",
  });
  expect(reopened.journal.previous.get(row(count - 1).sourceUrl)).toMatchObject(row(count - 1));
  const before = writes.length;
  const done = await reopened.run([], async () => true);
  expect(writes.length - before).toBeLessThan(5);
  expect(done.done).toBe(true);
  expect(await listMoves(pair)).toEqual([done]);
  await removeMove(pair, done);
  expect(await listMoves(pair)).toEqual([]);
  expect(items?.size).toBe(0);
}, 30_000);

it("scopes records to both WebIDs, both roots, direction, folder and link choices", async () => {
  browserHistory();
  const move = await openMove(pair, options);
  const saved = await move.run([], async () => {
    await move.journal.put(row(1));
    return false;
  });
  for (const other of [
    accountPair(to, from),
    accountPair({ ...from, root: `${from.root}other/` }, to),
    accountPair({ ...from, ownerWebId: to.ownerWebId }, to),
    accountPair(from, { ...to, root: `${to.root}other/` }),
    accountPair(from, { ...to, ownerWebId: from.ownerWebId }),
  ]) {
    expect(await listMoves(other)).toEqual([]);
    await expect(removeMove(other, saved)).rejects.toThrow();
  }
  for (const change of [
    { destination: `${to.root}else/` },
    { leaving: false },
    { rewriteIris: false },
    { rewriteWebId: true },
  ]) {
    const separate = await openMove(pair, { ...options, ...change });
    expect(separate.journal.previous.size).toBe(0);
  }
  expect(await listMoves(pair)).toEqual([saved]);
});

it("keeps exclusions and decisions in the same row as a later receipt", async () => {
  const { stores } = browserHistory();
  const move = await openMove(pair, options);
  const file = row(1);
  const choices = {
    account: { registrations: false, profile: true },
    answers: new Map([[file.sourceUrl, { id: "owner-only" as const }]]),
  };
  const saved = await move.run(
    [file.sourceUrl],
    async () => {
      await move.journal.put(file);
      return false;
    },
    choices,
  );
  const retry = await openMove(pair, options, saved.id);
  expect(retry.excluded).toEqual([file.sourceUrl]);
  expect(retry.choices).toEqual(choices);
  expect(stores.get("items")?.size).toBe(1);
  expect(retry.journal.previous.get(file.sourceUrl)).toMatchObject(file);
  await expect(openMove(pair, options, "a different move")).rejects.toThrow(/saved choices/i);
});

it.each([
  "answer",
  "account",
])("refuses to resume a move with an incomplete %s choice", async (part) => {
  const { stores } = browserHistory();
  const move = await openMove(pair, options);
  const url = row(0).sourceUrl;
  const saved = await move.run([], async () => false, {
    account: { registrations: false, profile: false },
    answers: new Map([[url, { first: "skip", second: "owner-only" }]]),
  });
  if (part === "answer")
    stores
      .get("items")
      ?.set(JSON.stringify([saved.id, url]), { sourceUrl: url, answers: { first: "skip" } });
  else {
    const data = stores.get("moves");
    const key = data?.keys().next().value as string;
    data?.set(key, { ...saved, account: { registrations: false } });
  }
  await expect(openMove(pair, options, saved.id)).rejects.toThrow(/saved choices/i);
});

it("excludes a second writer and reader while copying and rejects plans prepared before another tab wrote", async () => {
  const { held } = browserHistory();
  const first = await openMove(pair, options),
    second = await openMove(pair, options);
  const arrived = vi.fn(async () => true);
  const saved = await first.run([], async () => {
    expect(held.size).toBe(1);
    await expect(second.run([], arrived)).rejects.toThrow(/another tab/i);
    await expect(openMove(pair, options)).rejects.toThrow(/another tab/i);
    await first.journal.put(row(0));
    return false;
  });
  expect(held.size).toBe(0);
  await expect(second.run([], arrived)).rejects.toThrow(/new plan/i);
  expect(arrived).not.toHaveBeenCalled();
  const fresh = await openMove(pair, options);
  const next = await fresh.run([], async () => {
    await expect(removeMove(pair, saved)).rejects.toThrow(/another tab/i);
    return true;
  });
  await expect(removeMove(pair, saved)).rejects.toThrow(/new plan/i);
  expect(await listMoves(pair)).toEqual([next]);
});

it("does not lose pending work on a storage failure, and always releases the tab lock", async () => {
  const { held, failWrite } = browserHistory();
  const first = await openMove(pair, options);
  await expect(first.journal.put(row(1))).rejects.toThrow();
  await expect(
    first.run([], async () => {
      await first.journal.put(row(0));
      failWrite();
      await first.journal.put(row(1));
      return true;
    }),
  ).rejects.toMatchObject({ reason: "storage" });
  expect(held.size).toBe(0);
  const again = await openMove(pair, options);
  expect([...again.journal.previous.keys()]).toEqual([row(0).sourceUrl]);
  expect((await listMoves(pair))[0]?.done).toBe(false);
});

it("does not start an unrecorded or unlocked move without browser support", async () => {
  browserHistory();
  vi.stubGlobal("indexedDB", undefined);
  await expect(openMove(pair, options)).rejects.toMatchObject({ reason: "storage" });
  browserHistory();
  Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
  await expect(openMove(pair, options)).rejects.toThrow(/browser/i);
});
