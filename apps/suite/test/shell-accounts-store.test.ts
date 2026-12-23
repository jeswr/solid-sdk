// AUTHORED-BY Codex GPT-6.1-Sol
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNTS_KEY,
  accountsReducer,
  applyAccountDisplay,
  emptyAccounts,
  markSignOut,
  parseAccounts,
  pendingSignOuts,
  serializeAccounts,
} from "../src/shell/lib/accounts-store";
import type { SuiteAccount } from "../src/shell/session/types";

const first: SuiteAccount = {
  id: "a",
  name: "Alex Example",
  webId: "https://example.org/alex#me",
  storageUrl: "https://example.org/alex/",
  issuer: "https://id.example.org/",
  photoUrl: "https://example.org/avatar.png",
  kind: "solid",
};
const second: SuiteAccount = {
  id: "b",
  name: "Robin Example",
  webId: "https://example.com/robin#me",
  storageUrl: "https://example.com/robin/",
  kind: "demo",
};
describe("remembered accounts", () => {
  it("remembers, updates, and switches without duplicates", () => {
    expect(ACCOUNTS_KEY).toBe("suite.accounts.v1");
    let state = accountsReducer(emptyAccounts, { type: "remember", account: first });
    state = accountsReducer(state, { type: "remember", account: second });
    state = accountsReducer(state, { type: "remember", account: { ...first, name: "Updated" } });
    expect(state.accounts).toEqual([second, { ...first, name: "Updated" }]);
    expect(state.activeId).toBe("a");
    expect(accountsReducer(state, { type: "switch", id: "missing" })).toBe(state);
    expect(accountsReducer(state, { type: "switch", id: "b" }).activeId).toBe("b");
  });
  it("chooses the next account on active signout, keeps the active on other signout, and clears all", () => {
    const state = { accounts: [first, second], activeId: "a" };
    expect(accountsReducer(state, { type: "remove", id: "b" })).toEqual({
      accounts: [first],
      activeId: "a",
    });
    expect(accountsReducer(state, { type: "remove", id: "a" })).toEqual({
      accounts: [second],
      activeId: "b",
    });
    expect(
      accountsReducer({ accounts: [first], activeId: "a" }, { type: "remove", id: "a" }),
    ).toEqual(emptyAccounts);
    expect(accountsReducer(state, { type: "clear" })).toEqual(emptyAccounts);
  });
  it.each([
    null,
    "{",
    "null",
    "1",
    "[]",
    "{}",
    '{"accounts":{}}',
    '{"accounts":[null,{}, {"id":"x","kind":"alien"}]}',
  ])("tolerates corrupt storage %j", (value) =>
    expect(parseAccounts(value)).toEqual(emptyAccounts));
  it("filters invalid entries and duplicates, and validates the active pointer", () => {
    expect(
      parseAccounts(
        JSON.stringify({
          accounts: [first, null, first, { ...second, storageUrl: "file:///private" }, second],
          activeId: "b",
        }),
      ),
    ).toEqual({ accounts: [first, second], activeId: "b" });
    expect(
      parseAccounts(JSON.stringify({ accounts: [first], activeId: "unknown" })).activeId,
    ).toBeNull();
    expect(parseAccounts(JSON.stringify({ accounts: [first] })).activeId).toBeNull();
  });
  it("serializes only allowlisted public metadata, never credentials", () => {
    const serialized = serializeAccounts({
      accounts: [
        { ...first, accessToken: "SECRET", refreshToken: "SECRET", dpopKey: "SECRET" },
        second,
      ] as SuiteAccount[],
      activeId: "a",
    });
    expect(serialized).not.toContain("SECRET");
    expect(JSON.parse(serialized)).toEqual({ accounts: [first, second], activeId: "a" });
    expect(emptyAccounts).toEqual({ accounts: [], activeId: null });
  });
});
describe("account display changes (sst-6d96)", () => {
  it("renames an account in place and returns a new state", () => {
    const account = { ...first };
    const state = { accounts: [account, { ...second }], activeId: "a" };
    const next = applyAccountDisplay(state, "a", {
      name: "  Alex Renamed ",
      photoUrl: "https://example.org/photo-1.png",
    });
    expect(next).not.toBe(state);
    expect(next.accounts[0]).toBe(account);
    expect(account).toMatchObject({
      name: "Alex Renamed",
      photoUrl: "https://example.org/photo-1.png",
    });
    expect(next.activeId).toBe("a");
    expect(applyAccountDisplay(next, "a", { name: " " }).accounts[0]?.name).toBe("Alex Renamed");
    applyAccountDisplay(next, "a", { photoUrl: "https://example.org/photo-2.png" });
    expect(account).toMatchObject({
      name: "Alex Renamed",
      photoUrl: "https://example.org/photo-2.png",
    });
    applyAccountDisplay(next, "a", { name: "Alex" });
    expect(account).toMatchObject({ name: "Alex", photoUrl: "https://example.org/photo-2.png" });
  });
  it("ignores unknown accounts and values the store would refuse", () => {
    const state = { accounts: [{ ...first }], activeId: "a" };
    expect(applyAccountDisplay(state, "missing", { name: "X" })).toBe(state);
    expect(applyAccountDisplay(state, "a", { photoUrl: "javascript:alert(1)" })).toBe(state);
    expect(state.accounts[0]?.photoUrl).toBe(first.photoUrl);
  });
});
describe("sign-outs in progress", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("remembers each one until it ends, without credentials", () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    });
    markSignOut({ ...first, refreshToken: "SECRET" } as SuiteAccount, true);
    markSignOut(first, true);
    markSignOut(second, true);
    expect(pendingSignOuts()).toEqual([first, second]);
    expect([...items.values()].join()).not.toContain("SECRET");
    markSignOut(first, false);
    expect(pendingSignOuts()).toEqual([second]);
    markSignOut(second, false);
    expect(items.size).toBe(0);
  });
  it("carries on when browser storage is blocked", () => {
    const blocked = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(() => markSignOut(first, true)).not.toThrow();
    expect(pendingSignOuts()).toEqual([]);
  });
});
