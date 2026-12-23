// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  accountAccess,
  accountBinding,
  bindingLimits,
  foldBindingControls,
  latestBindingControls,
  STANDING_EXPIRY,
} from "./index.js";
import type { ControlStatement } from "./records.js";
import { exampleRecords } from "./testing.js";

const account = {
  ...exampleRecords.account,
  restrictions: { read: false, triage: false, draft: false, send: true },
};
const base = { ...exampleRecords["control-statement"], bindingState: undefined };
const change = (
  id: string,
  restrictions: ControlStatement["restrictions"],
  at = "2026-11-01T12:00:00Z",
): ControlStatement => ({
  ...base,
  id: `urn:statement:${id}`,
  target: account.id,
  createdAt: at,
  restrictions,
});

describe("verified per-field binding log", () => {
  it("reproduces two tabs reading the same snapshot before either writes without widening Send", () => {
    const left = change("read", { read: true }, "2026-11-01T12:00:00.001Z");
    const right = change("send", { send: false });
    const original = structuredClone(account);
    const statements = Object.freeze([left, right]);
    expect(foldBindingControls(account, statements)).toMatchObject({
      restrictions: { read: true, triage: false, draft: false, send: false },
    });
    expect(foldBindingControls(account, [right, left])).toEqual(
      foldBindingControls(account, statements),
    );
    expect(account).toEqual(original);
    expect(statements).toEqual([left, right]);
  });
  it("retains a disconnect alongside later independent toggles, resolving same-field owner intent newest first", () => {
    const earlier = change("read", { read: true });
    const disconnect: ControlStatement = {
      ...change("disconnect", undefined),
      bindingState: "disabled",
    };
    const newer = change("later", { read: false, draft: true }, "2026-11-01T12:00:01Z");
    expect(foldBindingControls(account, [newer, disconnect, earlier])).toMatchObject({
      bindingState: "disabled",
      restrictions: { read: false, triage: false, draft: true, send: true },
    });
  });
  it("orders fractional instants before IRIs and treats timezone-equivalent instants equally", () => {
    const earlier = change("z", { send: true }, "2026-11-01T12:00:00.000000001Z");
    const later = change("a", { send: false }, "2026-11-01T13:00:00.000000002+01:00");
    expect(foldBindingControls(account, [later, earlier]).restrictions.send).toBe(false);
    const equivalent = {
      ...later,
      id: "urn:statement:zz",
      restrictions: { send: true },
      createdAt: "2026-11-01T12:00:00.000000002Z",
    };
    expect(foldBindingControls(account, [equivalent, earlier, later]).restrictions.send).toBe(true);
  });
  it("uses statement IRI as the deterministic tiebreak and ignores other targets and kinds", () => {
    const first = change("a", { send: true });
    const last = change("z", { send: false });
    const unrelated = { ...change("zz", { read: true }), target: "urn:another:account" };
    const halt = { ...change("zzz", { draft: true }), kind: "Halt" as const };
    expect(foldBindingControls(account, [last, first, unrelated, halt]).restrictions.send).toBe(
      false,
    );
    expect(foldBindingControls(account, [first, last, unrelated, halt]).restrictions).toEqual({
      ...account.restrictions,
      send: false,
    });
    expect(foldBindingControls(account, [])).toEqual(account);
    expect(foldBindingControls(account, [first, first])).toEqual(account);
  });
});

describe("account settings at a point in time", () => {
  const now = Date.parse("2026-11-02T12:00:00Z");
  const open = {
    ...account,
    bindingState: "connected" as const,
    restrictions: { read: true, triage: true, draft: true, send: true },
  };
  const iso = (offset: number) => new Date(now + offset).toISOString();
  const signed = (
    id: string,
    offset: number,
    fields: Partial<ControlStatement>,
    life = 86_400_000,
  ): ControlStatement => ({
    ...base,
    id: `urn:statement:${id}`,
    target: open.id,
    binding: accountBinding(open),
    createdAt: iso(offset),
    expires: iso(offset + life),
    restrictions: undefined,
    ...fields,
  });
  const off = (offset: number, life?: number) =>
    signed(`off${offset}`, offset, { bindingState: "disabled" }, life);
  const on = (offset: number, life?: number) =>
    signed(`on${offset}`, offset, { bindingState: "connected" }, life);
  const state = (...statements: ControlStatement[]) =>
    foldBindingControls(open, statements, now).bindingState;

  it("keeps a disconnect and a switched-off action after they expire", () => {
    expect(state(off(-10 * 86_400_000))).toBe("disabled");
    const noSend = signed("send", -10 * 86_400_000, { restrictions: { send: false } });
    expect(foldBindingControls(open, [noSend], now).restrictions).toEqual({
      ...open.restrictions,
      send: false,
    });
  });
  it("lets only a later, current reconnect end a disconnect", () => {
    expect(state(off(-2000), on(-1000))).toBe("connected");
    expect(state(on(-1000), off(-2000))).toBe("connected");
    // Signed earlier, expired, not yet valid, or for another binding.
    expect(state(off(-2000), on(-3000))).toBe("disabled");
    expect(state(off(-2000), on(-1000, 500))).toBe("disabled");
    expect(state(off(-2000), on(1000))).toBe("disabled");
    expect(state(off(-2000), { ...on(-1000), binding: "other" })).toBe("disabled");
    // The same instant.
    expect(state(off(-1000), { ...on(-1000), id: "urn:statement:zz" })).toBe("disabled");
  });
  it("applies a limit from a device whose clock is ahead at once, and until that time passes", () => {
    expect(state(off(5000))).toBe("disabled");
    expect(state(off(5000), on(-1000))).toBe("disabled");
    expect(foldBindingControls(open, [off(5000), on(6000)], now + 7000).bindingState).toBe(
      "connected",
    );
  });
  it("splits a statement that both permits and limits", () => {
    const mixed = signed(
      "mixed",
      -1000,
      { bindingState: "connected", restrictions: { send: false, read: true } },
      500,
    );
    expect(bindingLimits(mixed)).toEqual({
      ...mixed,
      bindingState: undefined,
      restrictions: { send: false },
    });
    expect(bindingLimits(on(-1000))).toBeUndefined();
    expect(bindingLimits({ ...off(-1000), kind: "Halt" })).toBeUndefined();
    const result = foldBindingControls(open, [off(-2000), mixed], now);
    expect(result).toMatchObject({ bindingState: "disabled", restrictions: { send: false } });
    expect(Date.parse(STANDING_EXPIRY)).toBeGreaterThan(now);
  });
  it("gives a disconnected account no access, whatever its switches say", () => {
    const scope = { id: "work", binding: accountBinding(open), record: open };
    expect(accountAccess(scope, [], now)).toEqual(open.restrictions);
    expect(accountAccess(scope, [off(-1000)], now)).toEqual({
      read: false,
      triage: false,
      draft: false,
      send: false,
    });
    // "Not set up" is the inventory's observation; the owner's own statement is a decision.
    const unset = { ...scope, record: { ...open, bindingState: "none" as const } };
    expect(accountAccess(unset, [], now)).toEqual(open.restrictions);
    expect(accountAccess(unset, [signed("none", -1000, { bindingState: "none" })], now).send).toBe(
      false,
    );
    // Another account's statement doesn't touch a mapped one.
    expect(accountAccess(scope, [{ ...off(-1000), target: "urn:other" }], now)).toEqual(
      open.restrictions,
    );
  });
  it("applies a limit on any account of the binding when the account has no record", () => {
    const scope = { id: "work", binding: "gmail" };
    const other = { ...off(-1000), target: "urn:other", binding: "gmail" };
    expect(accountAccess(scope, [], now).send).toBe(true);
    expect(accountAccess(scope, [other], now).send).toBe(false);
    expect(accountAccess(scope, [{ ...other, binding: "matrix" }], now).send).toBe(true);
    expect(accountAccess(scope, [{ ...other, binding: "matrix", target: "work" }], now).send).toBe(
      false,
    );
    expect(
      accountAccess(scope, [other, { ...on(-500), target: "urn:third", binding: "gmail" }], now)
        .send,
    ).toBe(false);
  });
  it("names the newest statement for each account", () => {
    const other = { ...on(-9000), target: "urn:other" };
    const halt = { ...off(9000), kind: "Halt" as const };
    expect(latestBindingControls([off(-2000), on(-1000), other, halt])).toEqual([on(-1000), other]);
    const tie = { ...off(-1000), id: "urn:statement:zz" };
    expect(latestBindingControls([tie, on(-1000)])).toEqual([tie]);
    expect(latestBindingControls([on(-1000), tie])).toEqual([tie]);
  });
});
