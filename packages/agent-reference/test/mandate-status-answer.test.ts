// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
import { beforeEach, describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { SigningKey } from "../src/mechanisms/jws.js";
import { type OwnerMandate, signMandate } from "../src/mechanisms/mandate.js";
import {
  MANDATE_STATUS_TYP,
  type MandateStatusAnswer,
  MandateStatusAnswers,
  type ShownMandate,
  signMandateStatus,
} from "../src/mechanisms/mandate-status-answer.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";

const sam = "https://sam.example/#me";
const bank = "https://north-bank.example/#org";
const agent = "https://sam.example/#agent";
const place = "https://sam.example/mandate-status";
const start = Date.parse("2026-11-13T09:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

let clock: number;
let key: SigningKey;
let secondKey: SigningKey;
let bankKey: SigningKey;
let stranger: SigningKey;
let trust: TrustStore;
let mandate: OwnerMandate;
let published: (id: string) => Promise<string | undefined>;
let asked: string[];
let records: { type: string; [k: string]: unknown }[];
let withdrawn: Set<string>;

const answerOf = (
  over: Partial<MandateStatusAnswer> = {},
  of: OwnerMandate = mandate,
): MandateStatusAnswer => ({
  type: "MandateStatusAnswer",
  issuer: sam,
  mandate: digestOf(of),
  withdrawn: false,
  madeAt: iso(clock),
  validUntil: iso(clock + 60_000),
  ...over,
});
const publish = (over: Partial<MandateStatusAnswer> = {}, by = key) => {
  published = async () => signMandateStatus(by, answerOf(over));
};
const checker = (maxWaitPerPrincipalMs?: number, timeoutMs?: number) =>
  new MandateStatusAnswers({
    maxWaitPerPrincipalMs,
    timeoutMs,
    resolver: {
      resolve: (id) => {
        asked.push(id);
        return published(id);
      },
    },
    trust,
    limits: DEFAULT_LIMITS,
    verifier: bank,
    now: () => iso(clock),
    record: (r) => records.push(r as never),
    withdrawn: {
      has: (d) => withdrawn.has(d),
      full: () => false,
      add: (d) => void withdrawn.add(d),
    },
  });
const check = async (over: { since?: string; mandate?: OwnerMandate; jws?: string } = {}) =>
  checker().check(
    {
      mandate: over.jws ?? (await signMandate(key, over.mandate ?? mandate)),
      party: sam,
      actor: agent,
      kids: ["agent-key-thumbprint"],
    },
    over.since ?? iso(clock),
  );

beforeEach(async () => {
  clock = start;
  asked = [];
  records = [];
  withdrawn = new Set();
  [key, secondKey, bankKey, stranger] = (await Promise.all(
    ["status-sam", "status-sam-second", "status-bank", "status-stranger"].map((n) => testKey(n)),
  )) as [SigningKey, SigningKey, SigningKey, SigningKey];
  const pin = (k: SigningKey, subject: string) => ({
    kid: k.kid,
    publicJwk: k.publicJwk,
    alg: k.alg,
    subject,
    role: "party" as const,
  });
  trust = await TrustStore.load({
    version: 1,
    owner: bank,
    keys: [pin(key, sam), pin(secondKey, sam), pin(bankKey, bank)],
    sourceAuthority: [],
  });
  mandate = {
    type: "OwnerMandate",
    id: "urn:mandate:sam",
    version: 1,
    issuer: sam,
    subject: agent,
    actorKid: "agent-key-thumbprint",
    statusPlace: place,
    validFrom: iso(start - 60_000),
    validUntil: iso(start + 3600_000),
    autonomous: { id: "urn:policy:autonomous", permissions: [] },
    withApproval: { id: "urn:policy:with-approval", permissions: [] },
  };
  publish();
});

describe("a status answer of mandate-signed 0.2", () => {
  it("passes when the principal's own key says the mandate is in force, and keeps the answer", async () => {
    expect(await check()).toEqual({
      ok: true,
      mandate: digestOf(mandate),
      validUntil: iso(start + 60_000),
    });
    expect(asked).toEqual([place]);
    expect(records).toContainEqual(
      expect.objectContaining({
        type: "mandate-status-answer",
        mandate: digestOf(mandate),
        place,
        withdrawn: false,
        madeAt: iso(start),
        validUntil: iso(start + 60_000),
        at: iso(start),
      }),
    );
    expect(records.some((r) => r.type === "verification")).toBe(true);
  });

  it("is never valid beyond the end of the mandate", async () => {
    publish({ validUntil: iso(start + 7200_000) });
    expect(await check()).toEqual({
      ok: true,
      mandate: digestOf(mandate),
      validUntil: mandate.validUntil,
    });
  });

  it("fetches again for each check", async () => {
    await check();
    await check();
    expect(asked).toHaveLength(2);
  });

  it.each<[string, () => void]>([
    ["another party's pinned key", () => publish({}, bankKey)],
    ["an unknown key", () => publish({}, stranger)],
    // Verified with the key the mandate's own signature verifies with, not any key of Sam's.
    ["another pinned key of the same principal", () => publish({}, secondKey)],
    ["another issuer", () => publish({ issuer: bank })],
    ["another mandate's digest", () => publish({ mandate: digestOf({ other: true }) })],
    ["a passed expiry", () => publish({ madeAt: iso(start), validUntil: iso(start) })],
    [
      "an expiry before it was made",
      () => publish({ madeAt: iso(start), validUntil: iso(start - 1) }),
    ],
    ["a time in the future", () => publish({ madeAt: iso(start + 1) })],
    ["a time before the action", () => publish({ madeAt: iso(start - 1) })],
    [
      "an unreachable place",
      () => {
        published = async () => {
          throw new Error("unreachable");
        };
      },
    ],
    [
      "nothing at the place",
      () => {
        published = async () => undefined;
      },
    ],
    [
      "bytes that are not a statement",
      () => {
        published = async () => "active";
      },
    ],
  ])("does not decide on %s", async (_, arrange) => {
    arrange();
    expect(await check()).toMatchObject({ ok: false, reason: "lookup-failed" });
  });

  it.each(["validUntil", "madeAt", "withdrawn", "mandate"])("needs %s", async (field) => {
    const { [field as "madeAt"]: _, ...rest } = answerOf();
    published = async () => signStatement(key, MANDATE_STATUS_TYP, rest);
    expect(await check()).toMatchObject({ ok: false, reason: "lookup-failed" });
  });

  it("does not take another kind of statement as a status answer", async () => {
    published = async () => signStatement(key, TYP.statement, answerOf());
    expect(await check()).toMatchObject({ ok: false, reason: "lookup-failed" });
  });

  it("does not let an answer signed by another key withdraw the mandate", async () => {
    publish({ withdrawn: true }, secondKey);
    expect(await check()).toMatchObject({ ok: false, reason: "lookup-failed" });
    expect(withdrawn.size).toBe(0);
  });

  it("does not remember a withdrawal of another mandate, or one that has expired", async () => {
    publish({ withdrawn: true, mandate: digestOf({ other: true }) });
    expect(await check()).toMatchObject({ reason: "lookup-failed" });
    publish({ withdrawn: true, madeAt: iso(start - 2), validUntil: iso(start - 1) });
    expect(await check()).toMatchObject({ reason: "lookup-failed" });
    expect(withdrawn.size).toBe(0);
  });

  it("asks nobody and does not pass when the mandate names no place", async () => {
    const { statusPlace: _, ...rest } = mandate;
    expect(await check({ mandate: rest as OwnerMandate })).toMatchObject({
      ok: false,
      reason: "lookup-failed",
    });
    expect(asked).toEqual([]);
  });

  it("gives mandate-withdrawn for a withdrawal, also one published before the message", async () => {
    publish({ withdrawn: true, madeAt: iso(start - 5000) });
    expect(await check()).toMatchObject({ ok: false, reason: "mandate-withdrawn" });
  });

  it("keeps a withdrawal when an older or a newer active answer follows", async () => {
    const older = await signMandateStatus(key, answerOf());
    clock += 1000;
    publish({ withdrawn: true });
    expect(await check()).toMatchObject({ reason: "mandate-withdrawn" });
    published = async () => older;
    expect(await check({ since: iso(start) })).toMatchObject({ reason: "mandate-withdrawn" });
    clock += 1000;
    publish();
    expect(await check()).toMatchObject({ reason: "mandate-withdrawn" });
    // The principal signs a new mandate instead.
    const next = { ...mandate, version: 2 };
    published = async () => signMandateStatus(key, answerOf({}, next));
    expect(await check({ mandate: next })).toMatchObject({ ok: true });
  });

  it("reads the clock after the fetch, so a slow answer that expires on the way is not used", async () => {
    published = async () => {
      const jws = await signMandateStatus(key, answerOf());
      clock += 60_000;
      return jws;
    };
    expect(await check()).toMatchObject({ reason: "lookup-failed" });
  });

  it("checks the mandate itself before it asks", async () => {
    const wrong = await Promise.all([
      signMandate(stranger, mandate),
      signMandate(bankKey, mandate),
      signMandate(key, { ...mandate, issuer: bank }),
      signMandate(key, { ...mandate, subject: "https://sam.example/#other" }),
      signMandate(key, { ...mandate, actorKid: "another-agent-key" }),
      signMandate(key, { ...mandate, actorKid: undefined } as never),
      signMandate(key, { ...mandate, validUntil: iso(start) }),
    ]);
    for (const jws of wrong)
      expect(await check({ jws })).toMatchObject({ ok: false, reason: "representation-invalid" });
    expect(
      await checker().check({ mandate: undefined, party: sam, actor: agent, kids: [] }, iso(clock)),
    ).toMatchObject({ reason: "representation-invalid" });
    expect(asked).toEqual([]);
  });

  it("charges the full timeout when timers fire a fraction of a millisecond early", async () => {
    const answers = checker(300, 100);
    const jws = await signMandate(key, mandate);
    const shown = { mandate: jws, party: sam, actor: agent, kids: ["agent-key-thumbprint"] };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    published = async () => {
      // Let the abort listener attach before firing the timer.
      await Promise.resolve();
      now.mockReturnValue(asked.length === 1 ? 99.25 : 147.5);
      vi.advanceTimersToNextTimer();
      return undefined;
    };
    try {
      for (let i = 0; i < 3; i++) await answers.check(shown, iso(clock));
      expect(asked).toEqual([place, place]);
    } finally {
      now.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not hold it against a place that the agent's own principal ended the wait", async () => {
    const answers = checker(400);
    const jws = await signMandate(key, mandate);
    const shown = { mandate: jws, party: sam, actor: agent, kids: ["agent-key-thumbprint"] };
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    published = () => new Promise(() => {});
    const waiting = answers.check(shown, iso(clock));
    await pause(150);
    const done = answers.interrupt();
    expect(await waiting).toMatchObject({ reason: "lookup-failed" });
    done();
    // Otherwise this place would have had 50 ms left of its half.
    published = () => pause(100).then(() => signMandateStatus(key, answerOf()));
    expect(await answers.check(shown, iso(clock))).toMatchObject({ ok: true });
  });

  it("reads a withdrawal that is handed over directly, and only a withdrawal", async () => {
    const accept = async (shown: ShownMandate, answer: string) => {
      const withdrawal = await checker().withdrawal(shown, answer);
      if (withdrawal) checker().accept(withdrawal);
      return withdrawal !== undefined;
    };
    const jws = await signMandate(key, mandate);
    const subject = {
      mandate: jws,
      party: sam,
      actor: agent,
      kids: ["agent-key-thumbprint"],
    };
    expect(await accept(subject, await signMandateStatus(key, answerOf()))).toBe(false);
    expect(
      await accept(subject, await signMandateStatus(secondKey, answerOf({ withdrawn: true }))),
    ).toBe(false);
    expect(withdrawn.size).toBe(0);
    expect(await accept(subject, await signMandateStatus(key, answerOf({ withdrawn: true })))).toBe(
      true,
    );
    expect(withdrawn.has(digestOf(mandate))).toBe(true);
  });
});
