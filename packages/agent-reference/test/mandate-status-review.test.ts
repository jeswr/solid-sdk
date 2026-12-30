// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
/** Faults an independent review found in the status answer of `mandate-signed` 0.2. */
import { describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import { type OwnerMandate, signMandate } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction, signStatement, TYP } from "../src/mechanisms/statements.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { MandateStatusGate } from "../src/runtime/mandate-status-gate.js";
import { BASELINE } from "../src/suites/baseline.js";
import { APPLY, ASK, statusFixture, type Who } from "./helpers/mandate-status.js";
import { required } from "./helpers/runtime-controls.js";

type F = Awaited<ReturnType<typeof statusFixture>>;
type Sent = { outbound: readonly { wire: unknown; message: { kind: string } }[] };
const kinds = (r: Sent) => r.outbound.map((o) => o.message.kind);
const MINUTE = 60_000;

/** A record store that is slow, or that is down until it recovers. */
function store(f: F) {
  const kept = {
    slowMs: 0,
    down: false,
    during: () => {},
    onRecover: () => {},
    mirror: {
      maxWaitMs: 60_000,
      flush: async () => {
        kept.during();
        if (kept.slowMs) f.advance(kept.slowMs);
        return !kept.down;
      },
      recover: async () => {
        f.advance(30_000);
        kept.down = false;
        kept.onRecover();
      },
    },
  };
  return kept;
}
const withdraw = (f: F, who: Who) => {
  f.places[who] = () => f.answer(who, { withdrawn: true });
};
const stop = async (f: F, who: Who, key = f.cast.get(who).ownerKey) =>
  signPrincipalInstruction(key, {
    type: "PrincipalInstruction",
    action: "stop",
    sequence: 1,
    issuer: f.people[who].party,
    actor: f.people[who].actor,
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 60 * MINUTE).toISOString(),
  });
const never = () => new Promise<string | undefined>(() => {});
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(ready()).toBe(true);
};
/** Resolves to "late" when the promise has not settled within half a second. */
const soon = <T>(p: Promise<T>) =>
  Promise.race([p, new Promise<"late">((r) => setTimeout(() => r("late"), 500))]);

describe("while the record is written", () => {
  it("stops without recovery when the store is down and no wait is allowed", async () => {
    const f = await statusFixture();
    const record = store(f);
    const { flush, recover } = record.mirror;
    const sam = await f.make("sam", { gates: { recordMirror: { flush, recover } } });
    record.down = true;
    expect(await f.propose(sam)).toMatchObject({ reason: "record-unavailable", outbound: [] });
    expect(record.down).toBe(true);
  });

  it("sends nothing on an answer that expired during a slow write", async () => {
    const f = await statusFixture();
    const record = store(f);
    record.slowMs = 2 * MINUTE;
    const sam = await f.make("sam", { gates: { recordMirror: record.mirror } });
    const r = await f.propose(sam);
    expect(kinds(r)).toEqual([]);
    expect(r.reason).toBe("lookup-failed");
    expect(f.trace.events().at(-1)).toMatchObject({ outcome: "stop", reason: "lookup-failed" });
  });

  it("asks again after a write that failed first, and sends nothing once withdrawn", async () => {
    const f = await statusFixture();
    const record = store(f);
    record.down = true;
    record.onRecover = () => withdraw(f, "sam");
    const sam = await f.make("sam", { gates: { recordMirror: record.mirror } });
    const r = await f.propose(sam);
    expect(kinds(r)).toEqual([]);
    expect(r.reason).toBe("mandate-withdrawn");
    expect(sam.mandateStatus().revoked).toBe(true);
  });

  it("sends after such a wait on an answer made since it ended", async () => {
    const f = await statusFixture();
    const record = store(f);
    record.down = true;
    let before = 0;
    record.onRecover = () => {
      before = f.asked.sam.length;
    };
    const sam = await f.make("sam", { gates: { recordMirror: record.mirror } });
    expect(kinds(await f.propose(sam))).toEqual(["propose"]);
    expect(f.asked.sam.length).toBeGreaterThan(before);
    expect(before).toBeGreaterThan(0);
  });

  it("applies the mandate's rules again after such a wait, not its status alone", async () => {
    // The mandate stays in force, but the permission ends while the store is down.
    for (const [permittedUntil, sent] of [
      ["2026-11-13T09:00:20.000Z", []],
      ["2026-11-13T09:10:00.000Z", ["propose"]],
    ] as const) {
      const f = await statusFixture({ permittedUntil });
      const record = store(f);
      record.down = true;
      const sam = await f.make("sam", { gates: { recordMirror: record.mirror } });
      expect(kinds(await f.propose(sam))).toEqual(sent);
    }
  });

  it("asks again when the last write before release is the one that failed", async () => {
    // The number of writes differs between releases, so fail each one in turn.
    for (let failing = 1; failing <= 3; failing++) {
      const f = await statusFixture();
      const record = store(f);
      let write = 0;
      record.during = () => {
        if (++write === failing) record.down = true;
      };
      record.onRecover = () => withdraw(f, "sam");
      const sam = await f.make("sam", { gates: { recordMirror: record.mirror } });
      const r = await f.propose(sam);
      if (write < failing) break;
      expect(kinds(r), `write ${failing}`).toEqual([]);
      expect(r.reason).toBe("mandate-withdrawn");
    }
  });

  it("delivers nothing when the peer withdrew while the store was down", async () => {
    const f = await statusFixture();
    const record = store(f);
    const [sam, bank] = [
      await f.make("sam"),
      await f.make("bank", { gates: { recordMirror: record.mirror } }),
    ];
    const asked = await f.question(sam);
    record.down = true;
    record.onRecover = () => withdraw(f, "sam");
    const r = await bank.receive(f.first(asked).wire);
    expect(kinds(r)).not.toContain("deliver");
    expect(f.verdicts("bank", "mandate").at(-1)).toBe("fail: mandate-withdrawn");
  });

  it("runs no effect when the peer withdrew while the store was down", async () => {
    // Fail each write between the acceptance and the effect in turn.
    let failing = 0;
    for (let write = 0; write >= failing; ) {
      failing++;
      write = 0;
      let turn = () => {};
      const f = await statusFixture({ performs: () => turn() });
      const record = store(f);
      turn = () => {
        record.during = () => {
          if (f.executed.length === 0 && ++write === failing) record.down = true;
        };
        record.onRecover = () => withdraw(f, "sam");
      };
      const sam = await f.make("sam");
      const bank = await f.make("bank", { gates: { recordMirror: record.mirror } });
      const done = await bank.receive(f.first(await f.propose(sam)).wire);
      expect(kinds(done)).toContain("accept");
      if (write < failing) break;
      // The delivery is sent before the effect, so only an earlier failure holds it back too.
      if (failing === 1) expect(kinds(done)).not.toContain("deliver");
      expect(f.executed, `write ${failing}`).toEqual([]);
    }
    expect(failing).toBeGreaterThan(2);
  });

  it("runs no effect on an answer that expired during a slow write", async () => {
    let turn = () => {};
    const f = await statusFixture({ performs: () => turn() });
    const record = store(f);
    turn = () => {
      record.slowMs = 2 * MINUTE;
    };
    const sam = await f.make("sam");
    const bank = await f.make("bank", { gates: { recordMirror: record.mirror } });
    await bank.receive(f.first(await f.propose(sam)).wire);
    expect(f.executed).toEqual([]);
    // The trace says that the status stopped it, not only that something did.
    const stop = f.trace.events().findLast((e) => e.agent === "bank" && "rule" in e && e.rule);
    expect(stop).toMatchObject({ verdict: "indeterminate", rule: { id: "AU-7a" } });
  });

  it("obeys its own withdrawal, handed over while a message waits for the record", async () => {
    const f = await statusFixture();
    const record = store(f);
    const signed = await f.answer("sam", { withdrawn: true });
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const sam: AgentRuntime = await f.make("sam", {
      gates: {
        recordMirror: {
          flush: async () => {
            await held;
            return true;
          },
        },
      },
    });
    const sending = f.propose(sam);
    await until(() => f.asked.sam.length > 0);
    const handed = sam.submitMandateWithdrawal(signed);
    const { statusAnswers } = sam as unknown as { statusAnswers: { withdrawing: Set<string> } };
    await until(() => statusAnswers.withdrawing.size > 0);
    release();
    expect(kinds(await sending)).toEqual([]);
    expect(await handed).toBe(true);
    expect(sam.mandateStatus().revoked).toBe(true);
    expect(record.down).toBe(false);
  });
});

describe("an effect retried after a restart", () => {
  const crashed = async (arrange: (f: F, record: ReturnType<typeof store>) => void) => {
    const f = await statusFixture({
      performs: () => {},
      firstEffect: () => ({ conclusion: "uncertain", reason: "no answer" }),
    });
    const sam = await f.make("sam");
    const bank = await f.make("bank");
    await bank.receive(f.first(await f.propose(sam)).wire);
    expect(f.executed).toHaveLength(1);
    // The attempt never settled: the saved state is what a crash leaves behind.
    const state = (bank as unknown as { state: { effects: Record<string, object> } }).state;
    const effect = required(state.effects["urn:effect:1"]);
    state.effects["urn:effect:1"] = { ...effect, status: "attempting", conclusion: undefined };
    await bank.checkpoint();
    f.advance(1000);
    const record = store(f);
    arrange(f, record);
    const restarted = await f.make("bank", { gates: { recordMirror: record.mirror } });
    const asked = f.asked.bank.length;
    await restarted.recover();
    return { f, asked: f.asked.bank.slice(asked) };
  };

  it("runs again on fresh answers", async () => {
    const { f, asked } = await crashed(() => {});
    expect(f.executed).toHaveLength(2);
    expect(asked).toEqual(
      expect.arrayContaining(["https://sam.example/status", "https://bank.example/status"]),
    );
  });

  it.each<[string, (f: F, record: ReturnType<typeof store>) => void]>([
    ["the peer withdrew", (f) => withdraw(f, "sam")],
    ["the principal withdrew", (f) => withdraw(f, "bank")],
    [
      "nobody answers",
      (f) => {
        f.places.sam = async () => undefined;
      },
    ],
    [
      "the peer withdraws while the store is down",
      (f, record) => {
        record.down = true;
        record.onRecover = () => withdraw(f, "sam");
      },
    ],
    [
      "the answer expires during a slow write",
      (_, record) => {
        record.slowMs = 2 * MINUTE;
      },
    ],
  ])("does not run again when %s", async (_, arrange) => {
    const { f } = await crashed(arrange);
    expect(f.executed).toHaveLength(1);
  });
});

/** Another mandate from Sam for the same agent, and a representation that shows it. */
async function another(f: F, n: number, over: Partial<OwnerMandate> = {}) {
  const { ownerKey } = f.cast.get("sam");
  const mandate: OwnerMandate = {
    ...f.mandates.sam.mandate,
    id: `urn:mandate:other-${n}`,
    version: f.mandates.sam.mandate.version + n,
    statusPlace: `https://sam.example/status/${n}`,
    ...over,
  };
  const shown = JSON.parse(
    Buffer.from(required(f.mandates.sam.rep.split(".")[1]), "base64url").toString(),
  );
  const jws = await signMandate(ownerKey, mandate);
  return {
    mandate,
    jws,
    rep: await signStatement(ownerKey, TYP.representation, {
      ...shown,
      id: `urn:representation:other-${n}`,
      mandate: jws,
    }),
  };
}

describe("a peer that delays its answers", () => {
  it("causes one fetch, whatever the number of representations in the message", async () => {
    for (const answers of [true, false]) {
      const f = await statusFixture();
      const evidence = await Promise.all(
        [1, 2, 3, 4, 5, 6].map(async (n) => ({
          role: "representation" as const,
          format: "jws-compact",
          value: (await another(f, n)).rep,
        })),
      );
      const [sam, bank] = [await f.make("sam"), await f.make("bank")];
      const opened = await sam.startNegotiation({
        peer: { actor: f.people.bank.actor, party: f.people.bank.party },
        operation: APPLY,
        terms: { purpose: "urn:purpose:application" },
        models: [],
        discover: false,
        configuration: f.configuration,
        evidence,
      });
      f.places.sam = async (_, place) =>
        answers && place === "https://sam.example/status" ? f.answer("sam") : undefined;
      const r = await bank.receive(f.first(opened).wire);
      const about = f.asked.bank.filter((place) => place.startsWith("https://sam.example/"));
      // The first is checked for the message, and once more for the bank's own acceptance.
      expect(about).toEqual(
        answers
          ? ["https://sam.example/status", "https://sam.example/status"]
          : ["https://sam.example/status"],
      );
      expect(kinds(r)).toEqual([answers ? "accept" : "indeterminate"]);
    }
  });

  it("is given its own short time, not the time an effect may take", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const opened = await f.propose(sam);
    f.places.sam = never;
    const bank = await f.make("bank", {
      effectTimeoutMs: 30_000,
      gates: { mandateStatusAnswers: { resolver: f.resolver("bank"), timeoutMs: 20 } },
    });
    const r = await soon(bank.receive(f.first(opened).wire));
    expect(r === "late" ? r : kinds(r)).toEqual(["indeterminate"]);
    expect(f.verdicts("bank", "authority")).toEqual(["indeterminate: lookup-failed"]);
  });

  it("does not delay the principal's stop, or a withdrawal", async () => {
    const acts: ((f: F, bank: AgentRuntime) => Promise<unknown>)[] = [
      async (f, bank) => bank.stop(await stop(f, "bank")),
      async (f, bank) => bank.submitMandateWithdrawal(await f.answer("bank", { withdrawn: true })),
      async (_, bank) => bank.revokeMandate(),
    ];
    for (const act of acts) {
      const f = await statusFixture();
      const [sam, bank] = [await f.make("sam"), await f.make("bank")];
      const [one, two] = [await f.propose(sam), await f.propose(sam)];
      const signals: (AbortSignal | undefined)[] = [];
      const place = f.resolver("bank");
      const slow = await f.make("bank", {
        gates: {
          mandateStatusAnswers: {
            resolver: {
              resolve: (id, options) => {
                signals.push(options?.signal);
                return place.resolve(id);
              },
            },
            timeoutMs: 60_000,
          },
        },
      });
      f.places.sam = never;
      const first = slow.receive(f.first(one).wire);
      const second = slow.receive(f.first(two).wire);
      await until(() => signals.length === 1);
      const done = act(f, slow);
      expect(await soon(done)).not.toBe("late");
      // Neither message got an answer, so nothing was accepted for them.
      for (const r of [await first, await second]) expect(kinds(r)).not.toContain("accept");
      expect(required(signals[0]).aborted).toBe(true);
      expect(f.seen).toEqual([]);
      expect(bank.mandateStatus().loaded).toBe(true);
    }
  });

  it("is not cut short by a stop that somebody else signed", async () => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    const forged = await stop(f, "bank", f.cast.get("sam").ownerKey);
    let reply = () => {};
    f.places.sam = () =>
      new Promise((resolve) => {
        reply = () => resolve(f.answer("sam"));
      });
    const receiving = bank.receive(f.first(opened).wire);
    await until(() => f.asked.bank.length === 1);
    const stopping = bank.stop(forged);
    await new Promise((r) => setTimeout(r, 30));
    f.places.sam = () => f.answer("sam");
    reply();
    expect(kinds(await receiving)).toEqual(["accept"]);
    expect((await stopping).disposition).toBe("rejected");
  });

  it("fetches again once the stop that cut a fetch short has been dealt with", async () => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    await sam.stop(await stop(f, "sam"));
    await sam.resume(
      await signPrincipalInstruction(f.cast.get("sam").ownerKey, {
        type: "PrincipalInstruction",
        action: "resume",
        sequence: 2,
        issuer: f.people.sam.party,
        actor: f.people.sam.actor,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + MINUTE).toISOString(),
      }),
    );
    expect(kinds(await bank.receive(f.first(await f.propose(sam)).wire))).toEqual(["accept"]);
  });

  it.each([
    ["principal", { maxPerPrincipal: 2 }],
    ["host", { maxPerHost: 2 }],
  ])("is asked no more than the limit for one %s", async (_, limit) => {
    const f = await statusFixture();
    const [sam] = [await f.make("sam")];
    const bank = await f.make("bank", {
      gates: { mandateStatusAnswers: { resolver: f.resolver("bank"), ...limit } },
    });
    const sent = [await f.propose(sam), await f.propose(sam), await f.propose(sam)];
    const got = [];
    for (const s of sent) got.push(kinds(await bank.receive(f.first(s).wire)));
    // Each acceptance asks twice about Sam: for the message and for the bank's own action.
    expect(got).toEqual([["accept"], ["indeterminate"], ["indeterminate"]]);
    expect(f.asked.bank.filter((p) => p.startsWith("https://sam.example/"))).toHaveLength(2);
    f.advance(2 * MINUTE);
    expect(kinds(await bank.receive(f.first(await f.propose(sam)).wire))).toEqual(["accept"]);
  });
});

describe("a delivery to someone who asked", () => {
  it("shows the mandate it is made under, and is taken on a fresh answer", async () => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const answered = await bank.receive(f.first(await f.question(sam)).wire);
    expect(kinds(answered)).toEqual(["deliver"]);
    await sam.receive(f.first(answered).wire);
    expect(f.seen).toEqual(["question", "answer"]);
    expect(f.asked.sam).toContain("https://bank.example/status");
    expect(f.verdicts("sam", "authority")).toEqual(["pass"]);
  });

  it.each<[string, (f: F) => void, string, string]>([
    ["withdrawn", (f) => withdraw(f, "bank"), "mandate-withdrawn", "fail"],
    [
      "unreachable",
      (f) => {
        f.places.bank = async () => undefined;
      },
      "lookup-failed",
      "indeterminate",
    ],
  ])("is not taken when that mandate is %s", async (_, arrange, reason, verdict) => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const answered = await bank.receive(f.first(await f.question(sam)).wire);
    arrange(f);
    f.advance(1000);
    expect((await sam.receive(f.first(answered).wire)).reason).toBe(reason);
    expect(f.verdicts("sam", "authority")).toEqual([`${verdict}: ${reason}`]);
    expect(f.seen).toEqual(["question"]);
  });

  it("is not taken when no mandate was ever shown", async () => {
    const f = await statusFixture({ withoutPlace: ["bank"] });
    const sam = await f.make("sam");
    const bank = await f.make("bank", { gates: { mandateStatusAnswers: undefined } });
    const answered = await bank.receive(f.first(await f.question(sam)).wire);
    expect(kinds(answered)).toEqual(["deliver"]);
    expect((await sam.receive(f.first(answered).wire)).reason).toBe("lookup-failed");
    expect(f.verdicts("sam", "authority")).toEqual(["indeterminate: lookup-failed"]);
    expect(f.seen).toEqual(["question"]);
    const said = f.trace.events().map((e) => e.caption);
    expect(said.some((text) => text?.includes("asks for nothing"))).toBe(false);
  });

  it("carries no representation and is taken without one under version 0.1", async () => {
    const f = await statusFixture({ withoutPlace: ["sam", "bank"], optIn: false });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const answered = await bank.receive(f.first(await f.question(sam)).wire);
    expect(required(answered.outbound[0]).message.evidence ?? []).toEqual([]);
    await sam.receive(f.first(answered).wire);
    expect(f.seen).toEqual(["question", "answer"]);
  });
});

describe("a delivery that carries out no stated action", () => {
  it.each<[string, (f: F) => void, string]>([
    ["withdrawn", (f) => withdraw(f, "bank"), "fail: mandate-withdrawn"],
    [
      "of unknown status",
      (f) => {
        f.places.bank = async () => undefined;
      },
      "indeterminate: lookup-failed",
    ],
  ])("is stopped by the gate's mandate check when the mandate is %s", async (_, arrange, why) => {
    const f = await statusFixture({ unstated: true });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const [first, second] = [await f.question(sam), await f.question(sam)];
    expect(kinds(await bank.receive(f.first(first).wire))).toEqual(["deliver"]);
    arrange(f);
    f.advance(1);
    const before = f.trace.events().length;
    expect(kinds(await bank.receive(f.first(second).wire))).not.toContain("deliver");
    const after = f.trace.events().slice(before);
    const at = after.findIndex((e) => e.agent === "bank" && e.check === "mandate");
    expect(`${after[at]?.verdict}: ${after[at]?.reason}`).toBe(why);
    // Never a "go" that something later has to take back.
    expect(after.slice(at).find((e) => e.outcome)?.outcome).toBe("stop");
  });
});

/** An agreement between Sam and the bank, with both agents still running. */
async function agreed(f: F, extra: Parameters<F["make"]>[1] = {}) {
  const [sam, bank] = [await f.make("sam", extra), await f.make("bank", extra)];
  const accepted = await bank.receive(f.first(await f.propose(sam)).wire);
  await sam.receive(f.first(accepted).wire);
  return { sam, bank, accepted, conversation: required(accepted.conversation) };
}
const askUnder = (runtime: AgentRuntime, conversation: string) =>
  runtime.invokeUnderAgreement({
    conversation,
    operation: ASK,
    input: {},
    purpose: "urn:purpose:application",
  });

describe("a mandate shown earlier", () => {
  it.each([
    ["with", {}],
    ["without", { representationJws: undefined }],
  ])("is checked for a later request that comes %s it", async (_, extra) => {
    const f = await statusFixture();
    const { bank, conversation } = await agreed(f);
    const sam = await f.make("sam", extra);
    const asked = f.asked.bank.length;
    const [one, two] = [await askUnder(sam, conversation), await askUnder(sam, conversation)];
    expect(kinds(await bank.receive(f.first(one).wire))).toEqual(["deliver"]);
    expect(f.asked.bank.slice(asked)[0]).toBe("https://sam.example/status");
    withdraw(f, "sam");
    f.advance(1);
    const late = await bank.receive(f.first(two).wire);
    expect(kinds(late)).not.toContain("deliver");
    expect(f.verdicts("bank", "authority").at(-1)).toBe("fail: mandate-withdrawn");
    expect(f.seen).toEqual(["proposal", "question"]);
  });

  it("must have been kept: an agreement made under version 0.1 is not enough", async () => {
    const f = await statusFixture({ withoutPlace: ["sam", "bank"], performs: () => {} });
    const old = { gates: { mandateStatusAnswers: undefined } };
    const sam = await f.make("sam", old);
    const bank = await f.make("bank", old);
    const done = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(kinds(done)).toEqual(["accept", "deliver"]);
    await sam.receive(f.first(done).wire);
    const upgraded = await f.make("sam");
    expect((await upgraded.receive(required(done.outbound[1]).wire)).reason).toBe("lookup-failed");
    expect(f.seen).toEqual(["proposal"]);
  });

  it("must have been kept for the agent's own later action too", async () => {
    const f = await statusFixture();
    const { sam, conversation } = await agreed(f);
    expect(kinds(await askUnder(sam, conversation))).toEqual(["invoke"]);
    const domain = (sam as unknown as { state: { domain: Record<string, unknown> } }).state.domain;
    delete domain[`_peerMandate:${conversation}`];
    expect(kinds(await askUnder(sam, conversation))).toEqual([]);
    expect(f.trace.events().at(-1)).toMatchObject({ outcome: "stop", reason: "lookup-failed" });
  });

  it("uses the recorded mandate even when the saved copy names another party", async () => {
    const f = await statusFixture();
    const { bank, conversation } = await agreed(f);
    const sam = await f.make("sam", { representationJws: undefined });
    const asked = await askUnder(sam, conversation);
    const { domain } = (bank as unknown as { state: { domain: Record<string, unknown> } }).state;
    const { party, actor } = f.people.bank;
    domain[`_peerMandate:${conversation}`] = {
      mandate: f.mandates.bank.jws,
      party,
      actor,
      kids: [f.cast.get("bank").actorKey.kid],
    };
    const before = f.asked.bank.length;
    expect(kinds(await bank.receive(f.first(asked).wire))).toEqual(["deliver"]);
    expect(f.asked.bank[before]).toBe("https://sam.example/status");
    expect(f.seen).toEqual(["proposal", "question"]);
  });

  it("and a withdrawal survive the erasure of an item they mention", async () => {
    const f = await statusFixture();
    const { sam, bank, conversation } = await agreed(f);
    const proposed = f.first(await f.propose(sam));
    withdraw(f, "sam");
    await bank.receive(proposed.wire);
    const inside = bank as unknown as {
      state: { domain: Record<string, unknown> };
      erasePayloads(ids: ReadonlySet<string>): void;
    };
    const kept = () =>
      Object.keys(inside.state.domain).filter((k) => /^_(peer|withdrawn)Mandate:/.test(k));
    const before = kept();
    expect(before).toContain(`_peerMandate:${conversation}`);
    expect(before.some((k) => k.startsWith("_withdrawnMandate:"))).toBe(true);
    inside.erasePayloads(
      new Set([f.people.sam.party, f.people.sam.actor, f.mandates.sam.mandate.validUntil]),
    );
    expect(kept()).toEqual(before);
  });
});

describe("two reads in one turn", () => {
  it("make a withdrawal that the later one finds count for what the earlier one allowed", async () => {
    for (const who of ["sam", "bank"] as const) {
      const f = await statusFixture();
      const { bank, conversation } = await agreed(f);
      const { statusAnswers } = bank as unknown as { statusAnswers: MandateStatusGate };
      await statusAnswers.read("first", conversation);
      expect(statusAnswers.refusal("first")).toBeUndefined();
      withdraw(f, who);
      await statusAnswers.read("second", conversation);
      for (const action of ["first", "second"])
        expect(statusAnswers.refusal(action)).toEqual({
          reason: "mandate-withdrawn",
          party: f.people[who].party,
        });
    }
  });
});

describe("a held action released by someone else's approval", () => {
  const cases = [
    ["are still in force", () => {}, ["accept"]],
    ["include one the peer's principal withdrew", (f: F) => withdraw(f, "sam"), []],
    ["include one its own principal withdrew", (f: F) => withdraw(f, "bank"), []],
  ] as const;
  it.each(cases)("asks again whether the mandates %s", async (_, arrange, sent) => {
    const f = await statusFixture({ held: true, countersigned: true });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const held = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(held.disposition).toBe("pending-approval");
    f.advance(1000);
    arrange(f);
    const asked = f.asked.bank.length;
    const approval = {
      type: "OrganisationApproval",
      id: "urn:approval:harbour",
      signer: "urn:party:harbour-bank",
      actor: f.people.bank.actor,
      actionDigest: required(held.pendingApproval).actionDigest,
      conversation: required(held.conversation),
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + MINUTE).toISOString(),
    };
    const resumed = await bank.submitOrganisationApproval(
      await signStatement(f.cast.get("harbour").actorKey, ORGANISATION_APPROVAL_TYP, approval),
    );
    expect(kinds(resumed)).toEqual(sent);
    expect(f.agents.bank.store.load().usedApprovals[approval.id]).toBe(
      sent.length ? true : undefined,
    );
    expect(f.asked.bank.length).toBeGreaterThan(asked);
  });
});

/** Sam's agent holds its next message for Sam, as when no rule decides what it uses. */
async function undecided(f: F) {
  const sam = await f.make("sam");
  const { outbound } = sam as unknown as {
    outbound: { checkMessage(...args: unknown[]): { outcome: string } };
  };
  const check = outbound.checkMessage.bind(outbound);
  outbound.checkMessage = (...args) => {
    outbound.checkMessage = check;
    return {
      ...check(...args),
      outcome: "ask-principal",
      reason: "approval-required",
      undecidedUse: true,
    };
  };
  const held = await f.propose(sam);
  expect(kinds(held)).toEqual([]);
  f.advance(1000);
  return {
    release: async () =>
      sam.submitApproval(
        await f.cast.approval(
          "sam",
          required(held.pendingApproval).actionDigest,
          required(held.conversation),
        ),
      ),
  };
}

describe("a message held because no rule decides what it uses", () => {
  it("leaves on an answer made after the principal approved it", async () => {
    const f = await statusFixture();
    const { release } = await undecided(f);
    expect(kinds(await release())).toEqual(["propose"]);
  });

  it("stays when the mandate was withdrawn meanwhile, or nobody can say", async () => {
    for (const arrange of [
      (f: F) => withdraw(f, "sam"),
      (f: F) => {
        f.places.sam = async () => undefined;
      },
    ]) {
      const f = await statusFixture();
      const { release } = await undecided(f);
      arrange(f);
      expect(await release()).toMatchObject({ disposition: "rejected", outbound: [] });
    }
  });
});

/** Sam's agent not bound by 0.2, so that a message under a withdrawn mandate still leaves it. */
const other01 = { gates: { mandateStatusAnswers: undefined } };

describe("a message handed over again", () => {
  it("checks the end of the status answer at the write of a repeated reply", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const bank = await f.make("bank");
    const wire = f.first(await f.propose(sam)).wire;
    expect(kinds(await bank.receive(wire))).toEqual(["accept"]);
    const ledger = f.agents.bank.ledger;
    const append = ledger.append.bind(ledger);
    ledger.append = (record, ...rest) => {
      if (
        record.type === "gate-check" &&
        "gate" in record &&
        record.gate === "outbound-gate" &&
        "check" in record &&
        record.check === "evidence"
      )
        f.advance(60_000);
      return append(record, ...rest);
    };
    expect(kinds(await bank.receive(wire))).toEqual([]);
  });

  it("checks status again after saving an autonomous attempt", async () => {
    const f = await statusFixture({ performs: () => {} });
    const sam = await f.make("sam");
    const bank = await f.make("bank");
    const store = f.agents.bank.store;
    const save = store.save.bind(store);
    store.save = (state) => {
      save(state);
      if (Object.values(state.effects).some((effect) => effect.status === "attempting"))
        f.advance(60_000);
    };
    await bank.receive(f.first(await f.propose(sam)).wire);
    expect(f.executed).toHaveLength(0);
  });

  it("is not sent again in reply to a redelivery once the mandate is withdrawn", async () => {
    for (const who of ["bank", "sam"] as const) {
      const f = await statusFixture();
      const [sam, bank] = [await f.make("sam"), await f.make("bank")];
      const opened = await f.propose(sam);
      expect(kinds(await bank.receive(f.first(opened).wire))).toEqual(["accept"]);
      expect(kinds(await bank.receive(f.first(opened).wire))).toEqual(["accept"]);
      withdraw(f, who);
      f.advance(1);
      const again = await bank.receive(f.first(opened).wire);
      expect(kinds(again)).toEqual([]);
      expect(again.reason).toBe("mandate-withdrawn");
    }
  });

  it("asks once for all the messages it repeats", async () => {
    const f = await statusFixture({ performs: () => {} });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    await bank.receive(f.first(opened).wire);
    const before = f.asked.bank.length;
    expect(kinds(await bank.receive(f.first(opened).wire))).toEqual(["accept", "deliver"]);
    expect(f.asked.bank.slice(before)).toEqual([
      "https://bank.example/status",
      "https://sam.example/status",
    ]);
  });

  it("is listed for a binding only after a fresh check", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam", { trackHandOff: true });
    const opened = await f.propose(sam);
    // A list made without asking cannot say that the mandate is in force.
    expect(sam.undeliveredOutbound()).toEqual([]);
    expect(kinds({ outbound: await sam.checkedOutbound() })).toEqual(["propose"]);
    f.places.sam = async () => undefined;
    expect(await sam.checkedOutbound()).toEqual([]);
    withdraw(f, "sam");
    expect(await sam.checkedOutbound()).toEqual([]);
    expect(kinds(opened)).toEqual(["propose"]);
  });

  it("lists what it always did under version 0.1", async () => {
    const f = await statusFixture({ withoutPlace: ["sam", "bank"], optIn: false });
    const sam = await f.make("sam", { trackHandOff: true });
    await f.propose(sam);
    expect(kinds({ outbound: sam.undeliveredOutbound() })).toEqual(["propose"]);
    expect(kinds({ outbound: await sam.checkedOutbound() })).toEqual(["propose"]);
  });

  it("is not repeated for a duty once the mandate is withdrawn", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const work = (
      sam as unknown as { dutyExecutor(): import("../src/runtime/duties.js").DutyExecutor }
    )
      .dutyExecutor()
      .add({
        kind: "notify",
        source: "urn:agreement:1",
        items: [],
        event: "urn:event:1",
        recipient: { actor: f.people.bank.actor, party: f.people.bank.party },
        due: new Date(f.now().getTime() + MINUTE).toISOString(),
      });
    expect(kinds(await sam.dischargeDuties())).toEqual(["invoke"]);
    // The message exists, but the duty was not yet marked as sent: it is offered again.
    delete work.message;
    expect(kinds(await sam.dischargeDuties())).toEqual(["invoke"]);
    delete work.message;
    withdraw(f, "sam");
    f.advance(1);
    expect(kinds(await sam.dischargeDuties())).toEqual([]);
  });

  it("is not transmitted when the answer expires before the provider is called", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const opened = f.first(await f.propose(sam)) as never as {
      wire: never;
      message: { id: string };
    };
    const { wireDigest } = await import("../src/runtime/transmission.js");
    const sends: unknown[] = [];
    const request = {
      messageId: opened.message.id,
      binding: "test",
      externalId: "urn:test:1",
      wireDigest: wireDigest(opened.wire),
    };
    const io = {
      send: async (m: unknown) => {
        sends.push(m);
        return { outcome: "accepted" as const, providerRef: "p" };
      },
    };
    const inside = sam as unknown as { transmitStart(...a: unknown[]): Promise<unknown> };
    const start = inside.transmitStart.bind(sam);
    inside.transmitStart = async (...args) => {
      const step = await start(...args);
      f.advance(2 * MINUTE);
      return step;
    };
    expect((await sam.transmit(request, io)).status).toBe("refused");
    expect(sends).toEqual([]);
    inside.transmitStart = start;
    expect((await sam.transmit(request, io)).status).toBe("sent");
  });

  it("is checked before it is transmitted, also when it carries out no stated action", async () => {
    for (const stated of [true, false]) {
      const f = await statusFixture();
      const sam = await f.make("sam");
      const opened = f.first(await f.propose(sam)) as never as {
        wire: never;
        message: { id: string };
      };
      const { outbox } = (sam as unknown as { state: { outbox: Record<string, object> } }).state;
      const entry = required(outbox[opened.message.id]) as { intent?: unknown };
      if (!stated) delete entry.intent;
      const { wireDigest } = await import("../src/runtime/transmission.js");
      const request = {
        messageId: opened.message.id,
        binding: "test",
        externalId: "urn:test:1",
        wireDigest: wireDigest(opened.wire),
      };
      expect(await sam.checkTransmission(request)).toEqual({ ok: true });
      withdraw(f, "sam");
      f.advance(1);
      expect(await sam.checkTransmission(request)).toMatchObject({
        status: "refused",
        detail: expect.stringContaining("mandate-withdrawn"),
      });
    }
  });
});

describe("the place a mandate names", () => {
  it.each([
    "http://sam.example/status",
    "http://169.254.169.254/latest/meta-data",
    "file:///etc/passwd",
    "ftp://sam.example/status",
    "urn:status:sam",
    "https://sam:secret@sam.example/status",
    "https://sam@sam.example/status",
  ])("is not asked when it is %s", async (statusPlace) => {
    const f = await statusFixture();
    const { rep, jws } = await another(f, 1, { statusPlace });
    const sam = await f.make("sam", { ...other01, mandateJws: f.v01.sam, representationJws: rep });
    const bank = await f.make("bank");
    expect(kinds(await bank.receive(f.first(await f.propose(sam)).wire))).toEqual([
      "indeterminate",
    ]);
    expect(f.asked.bank).toEqual([]);
    const own = await f.make("sam", { mandateJws: jws });
    expect(kinds(await f.propose(own))).toEqual([]);
    expect(f.asked.sam).toEqual([]);
  });

  it("is an unknown member to version 0.1, which refuses the mandate as before", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam", { gates: { mandateStatusAnswers: undefined } });
    expect(sam.mandateStatus()).toMatchObject({
      loaded: false,
      failure: expect.stringContaining("mandate not verified"),
    });
    expect(kinds(await f.propose(sam))).toEqual([]);
    expect(await sam.reloadMandate(f.mandates.sam.jws)).toMatchObject({ ok: false });
  });

  it.each([
    42,
    { withdrawn: false },
    Buffer.from("x"),
    true,
  ])("decides nothing when it gives %j", async (given) => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    f.places.sam = async () => given as never;
    expect(kinds(await bank.receive(f.first(opened).wire))).toEqual(["indeterminate"]);
  });
});

describe("withdrawals that were seen", () => {
  it("are each kept when another is added", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const shown = await Promise.all([1, 2].map((n) => another(f, n)));
    const from = (i: number) =>
      f.make("sam", {
        ...other01,
        mandateJws: f.v01.sam,
        representationJws: required(shown[i]).rep,
      });
    const says = (withdrawn: boolean) => {
      f.places.sam = async (_, place) => {
        const of = shown.find(({ mandate }) => mandate.statusPlace === place);
        return f.answer("sam", { mandate: digestOf(required(of).mandate), withdrawn });
      };
    };
    says(true);
    for (const i of [0, 1])
      expect(kinds(await bank.receive(f.first(await f.propose(await from(i))).wire))).toEqual([
        "refuse",
      ]);
    says(false);
    for (const i of [0, 1])
      expect(kinds(await bank.receive(f.first(await f.propose(await from(i))).wire))).toEqual([
        "refuse",
      ]);
  });

  it("are bounded for each agent of a principal, and past the bound nothing of theirs is taken", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const inside = bank as unknown as {
      state: { domain: Record<string, unknown> };
      statusAnswers: { remember(digest: string, mandate: OwnerMandate): void };
    };
    const kept = () =>
      Object.keys(inside.state.domain).filter((k) => k.startsWith("_withdrawnMandate")).length;
    for (let n = 0; n < 100; n++)
      inside.statusAnswers.remember(digestOf(n), { ...f.mandates.sam.mandate, id: `urn:m:${n}` });
    const full = kept();
    expect(full).toBeLessThanOrEqual(65);
    // Sam's present mandate is in force, but one of the forgotten ones might be shown as well.
    const sam = await f.make("sam");
    const opened = await f.propose(sam);
    expect(kinds(await bank.receive(f.first(opened).wire))).toEqual(["indeterminate"]);
    expect(kept()).toBe(full);
    // Another principal is not affected.
    inside.statusAnswers.remember(digestOf("other"), {
      ...f.mandates.sam.mandate,
      issuer: "urn:party:harbour-bank",
    });
    expect(kept()).toBe(full + 1);
  });
});

describe("an approval signed for another agent", () => {
  it("needs the approver's own mandate to be in force", async () => {
    for (const [arrange, given] of [
      [() => {}, true],
      [(f: F) => withdraw(f, "bank"), false],
      [
        (f: F) => {
          f.places.bank = async () => undefined;
        },
        false,
      ],
      [
        // The answer expires while the approval is signed.
        (f: F, bank: AgentRuntime) => {
          (bank as unknown as { newId(): string }).newId = () => {
            f.advance(2 * MINUTE);
            return "urn:approval:slow";
          };
        },
        false,
      ],
    ] as const) {
      const f = await statusFixture();
      const bank = await f.make("bank");
      const id = "urn:message:approval-1";
      const state = (bank as unknown as { state: { namedApprovalInbox?: object } }).state;
      state.namedApprovalInbox = {
        [id]: {
          requestId: id,
          requester: f.people.sam.actor,
          conversation: "urn:conversation:elsewhere",
          expiresAt: new Date(f.now().getTime() + 60 * MINUTE).toISOString(),
          action: "use",
          actionDigest: digestOf("action"),
          count: 1,
          configuration: f.configuration,
        },
      };
      arrange(f, bank);
      expect(typeof (await bank.approveNamedApproval(id)) === "string").toBe(given);
      // A proof already signed is not handed over again after a withdrawal either.
      if (given) {
        withdraw(f, "bank");
        f.advance(1);
        expect(await bank.approveNamedApproval(id)).toBeUndefined();
      }
    }
  });
});

it.each([
  "record-unavailable",
  "lookup-failed",
])("does not spend a countersignature when a resumed release ends in %s", async (failure) => {
  const f = await statusFixture({ held: true, countersigned: true });
  const sam = await f.make("sam");
  let armed = false;
  const bank = await f.make("bank", {
    gates: {
      recordMirror: {
        flush: async () => {
          if (!armed) return true;
          if (failure === "lookup-failed") f.advance(61_000);
          return failure === "lookup-failed";
        },
      },
    },
  });
  const held = await bank.receive(f.first(await f.propose(sam)).wire);
  f.advance(1000);
  const approval = {
    type: "OrganisationApproval",
    id: "urn:approval:harbour",
    signer: "urn:party:harbour-bank",
    actor: f.people.bank.actor,
    actionDigest: required(held.pendingApproval).actionDigest,
    conversation: required(held.conversation),
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 2 * MINUTE).toISOString(),
  };
  const signed = await signStatement(
    f.cast.get("harbour").actorKey,
    ORGANISATION_APPROVAL_TYP,
    approval,
  );
  armed = true;
  const result = await bank.submitOrganisationApproval(signed);
  expect(result).toMatchObject({
    reason: failure,
    outbound: [],
  });
  // Nothing left the agent, so the approval is not recorded as used.
  expect(f.agents.bank.store.load().usedApprovals[approval.id]).toBeUndefined();
  armed = false;
  if (failure === "lookup-failed") {
    // An unreadable status says nothing about the answer, so it can be given again.
    expect(f.agents.bank.store.load().pending[approval.actionDigest]).toBeDefined();
    const reopened = await f.make("bank");
    expect(kinds(await reopened.submitOrganisationApproval(signed))).toEqual(["accept"]);
    expect(f.agents.bank.store.load().usedApprovals[approval.id]).toBe(true);
    expect(f.agents.bank.store.load().pending[approval.actionDigest]).toBeUndefined();
    expect(await reopened.submitOrganisationApproval(signed)).toMatchObject({ outbound: [] });
    return;
  }
  expect(f.agents.bank.store.load().pending[approval.actionDigest]).toBeUndefined();
  expect(await bank.submitOrganisationApproval(signed)).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
  const reopened = await f.make("bank");
  expect(await reopened.submitOrganisationApproval(signed)).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
});

it.each([
  { by: "the principal", version: "0.1" },
  { by: "the principal", version: "0.2" },
  { by: "a named approver", version: "0.1" },
  { by: "a named approver", version: "0.2" },
])("keeps the question when the status can't be read for an approved answer (by $by, commitments $version)", async ({
  by,
  version,
}) => {
  const named = by === "a named approver";
  const f = await statusFixture({ held: true, countersigned: named });
  const options =
    version === "0.2"
      ? { gates: { configuration: { ...BASELINE, versions: { commitments: "0.2" } } } }
      : {};
  const sam = await f.make("sam", options);
  const bank = await f.make("bank", options);
  const held = await bank.receive(f.first(await f.propose(sam)).wire);
  const conversation = required(held.conversation);
  const { actionDigest } = required(held.pendingApproval);
  const { store, ledger } = f.agents.bank;
  const before = store.load();
  f.advance(1000);
  const id = "urn:approval:harbour";
  const signed = named
    ? await signStatement(f.cast.get("harbour").actorKey, ORGANISATION_APPROVAL_TYP, {
        type: "OrganisationApproval",
        id,
        signer: "urn:party:harbour-bank",
        actor: f.people.bank.actor,
        actionDigest,
        conversation,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 10 * MINUTE).toISOString(),
      })
    : await f.cast.approval("bank", actionDigest, conversation);
  const submit = (runtime: AgentRuntime) =>
    named ? runtime.submitOrganisationApproval(signed) : runtime.submitApproval(signed);

  // The status is gone when the answer is made. The question stands in what is saved meanwhile.
  const publish = f.places.bank;
  const reader = required(bank["statusAnswers"]);
  const read = reader.readAction.bind(reader);
  let reads = 0;
  vi.spyOn(reader, "readAction").mockImplementation(async (...args) => {
    reads += 1;
    f.advance(61_000);
    f.places.bank = async () => undefined;
    bank["persist"]();
    const saved = store.load();
    expect(saved.pending).toEqual(before.pending);
    expect(saved.conversations[conversation]).toEqual(before.conversations[conversation]);
    return read(...args);
  });
  expect(await submit(bank)).toMatchObject({
    disposition: "rejected",
    reason: "lookup-failed",
    outbound: [],
  });
  expect(reads).toBe(1);
  const after = store.load();
  expect(after.pending).toEqual(before.pending);
  expect(after.conversations[conversation]).toEqual(before.conversations[conversation]);
  expect(after.usedApprovals).toEqual(before.usedApprovals);
  expect(after.outbox).toEqual(before.outbox);
  expect(ledger.entries().map(({ record }) => record.type)).not.toContain("closed");

  f.places.bank = publish;
  const reopened = await f.make("bank", options);
  const result = await submit(reopened);
  expect(kinds(result)).toEqual(["accept"]);
  expect(await sam.receive(f.first(result).wire)).toMatchObject({ disposition: "accepted" });
  expect(await submit(reopened)).toMatchObject({ outbound: [] });
  const uses = ledger.entries().filter(({ record }) => record.type === "approval-consumed");
  expect(uses).toHaveLength(1);
});

describe("a yes that was saved before its answer was made", () => {
  /** The agent stops right after it saved the approval of a named approver. */
  async function interrupted() {
    const f = await statusFixture({ held: true, countersigned: true });
    const sam = await f.make("sam");
    const bank = await f.make("bank");
    const held = await bank.receive(f.first(await f.propose(sam)).wire);
    const conversation = required(held.conversation);
    const { actionDigest } = required(held.pendingApproval);
    f.advance(1000);
    const sign = (more: object = {}) =>
      signStatement(f.cast.get("harbour").actorKey, ORGANISATION_APPROVAL_TYP, {
        type: "OrganisationApproval",
        id: "urn:approval:harbour",
        signer: "urn:party:harbour-bank",
        actor: f.people.bank.actor,
        actionDigest,
        conversation,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 10 * MINUTE).toISOString(),
        ...more,
      });
    const signed = await sign();
    vi.spyOn(
      bank as unknown as { resumeApproved(): Promise<never> },
      "resumeApproved",
    ).mockRejectedValue(new Error("stopped"));
    await expect(bank.submitOrganisationApproval(signed)).rejects.toThrow("stopped");
    const { store } = f.agents.bank;
    expect(store.load().pending[actionDigest]).toBeDefined();
    expect(store.load().organisationApprovals[actionDigest]).toHaveLength(1);
    return { f, sign, signed, store, actionDigest };
  }

  it("goes on when the same yes comes again", async () => {
    const { f, signed, store, actionDigest } = await interrupted();
    const reopened = await f.make("bank");
    expect(kinds(await reopened.submitOrganisationApproval(signed))).toEqual(["accept"]);
    expect(store.load().organisationApprovals[actionDigest]).toHaveLength(1);
    const entries = f.agents.bank.ledger.entries().map(({ record }) => record.type);
    expect(entries.filter((type) => type === "organisation-approval")).toHaveLength(1);
    expect(entries.filter((type) => type === "approval-consumed")).toHaveLength(1);
    expect(await reopened.submitOrganisationApproval(signed)).toMatchObject({ outbound: [] });
  });

  it("refuses another proof with the same identifier", async () => {
    const { f, sign } = await interrupted();
    f.advance(1000);
    const reopened = await f.make("bank");
    expect(await reopened.submitOrganisationApproval(await sign())).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });
  });

  it("needs a new yes for other evidence", async () => {
    const { f, signed, store, actionDigest } = await interrupted();
    const state = store.load();
    const pending = required(state.pending[actionDigest]);
    const evidence = [{ role: "credential", format: "jwt", valueDigest: digestOf("other") }];
    store.save({
      ...state,
      pending: {
        [actionDigest]: {
          ...pending,
          releaseBinding: { ...required(pending.releaseBinding), evidence },
        },
      },
    } as never);
    const reopened = await f.make("bank");
    expect(await reopened.submitOrganisationApproval(signed)).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });
  });
});

it.each([
  "the principal",
  "a named approver",
])("uses no yes for a question that ends while the status is read (by %s)", async (by) => {
  const named = by === "a named approver";
  const f = await statusFixture({ held: true, countersigned: named });
  const sam = await f.make("sam");
  const bank = await f.make("bank");
  const held = await bank.receive(f.first(await f.propose(sam)).wire);
  const conversation = required(held.conversation);
  const { actionDigest } = required(held.pendingApproval);
  f.advance(1000);
  const reader = required(bank["statusAnswers"]);
  const read = reader.readAction.bind(reader);
  vi.spyOn(reader, "readAction").mockImplementation(async (...args) => {
    bank["cancelQuestion"](required(bank["state"].pending[actionDigest]), f.now().toISOString());
    return read(...args);
  });
  const result = named
    ? await bank.submitOrganisationApproval(
        await signStatement(f.cast.get("harbour").actorKey, ORGANISATION_APPROVAL_TYP, {
          type: "OrganisationApproval",
          id: "urn:approval:harbour",
          signer: "urn:party:harbour-bank",
          actor: f.people.bank.actor,
          actionDigest,
          conversation,
          issuedAt: f.now().toISOString(),
          validUntil: new Date(f.now().getTime() + 10 * MINUTE).toISOString(),
        }),
      )
    : await bank.submitApproval(await f.cast.approval("bank", actionDigest, conversation));
  expect(result).toMatchObject({ disposition: "rejected", outbound: [] });
  const { pending, usedApprovals } = f.agents.bank.store.load();
  expect(pending[actionDigest]).toBeUndefined();
  expect(usedApprovals).toEqual({});
});
