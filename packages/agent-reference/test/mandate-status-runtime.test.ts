// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { statusFixture } from "./helpers/mandate-status.js";
import { required } from "./helpers/runtime-controls.js";

const kinds = (r: { outbound: readonly { message: { kind: string } }[] }) =>
  r.outbound.map((o) => o.message.kind);

describe("signed status at the receiver", () => {
  it("accepts a proposal on a fresh answer and asks for each side's mandate", async () => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    expect(kinds(opened)).toEqual(["propose"]);
    const accepted = await bank.receive(f.first(opened).wire);
    expect(kinds(accepted)).toEqual(["accept"]);
    await sam.receive(f.first(accepted).wire);
    expect(f.verdicts("bank", "authority")).toEqual(["pass"]);
    expect(f.verdicts("sam", "authority")).toEqual(["pass"]);
    expect(f.verdicts("bank", "mandate")).toEqual(["pass"]);
    expect(f.asked.bank).toContain("https://sam.example/status");
    expect(f.asked.bank).toContain("https://bank.example/status");
  });

  it.each<[string, (f: Awaited<ReturnType<typeof statusFixture>>) => void]>([
    [
      "unreachable",
      (f) => {
        f.places.sam = async () => {
          throw new Error("unreachable");
        };
      },
    ],
    ["signed by another key", (f) => signedByBank(f)],
    [
      "for another mandate",
      (f) => {
        f.places.sam = () => f.answer("sam", { mandate: `sha-256:${"0".repeat(64)}` });
      },
    ],
    [
      "expired",
      (f) => {
        f.places.sam = (now) => f.answer("sam", { validUntil: now });
      },
    ],
    [
      "from the future",
      (f) => {
        f.places.sam = () => f.answer("sam", { madeAt: "2026-11-13T09:30:00.000Z" });
      },
    ],
  ])("cannot decide when the answer is %s", async (_, arrange) => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    arrange(f);
    const answered = await bank.receive(f.first(opened).wire);
    expect(kinds(answered)).toEqual(["indeterminate"]);
    expect(f.first(answered).message).toMatchObject({ body: { reason: "lookup-failed" } });
    expect(f.verdicts("bank", "authority")).toEqual(["indeterminate: lookup-failed"]);
    expect(f.seen).toEqual([]);
  });

  it("does not use an answer made before the message arrived", async () => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    const older = await f.answer("sam", { validUntil: "2026-11-13T10:00:00.000Z" });
    f.advance(1);
    f.places.sam = async () => older;
    expect(kinds(await bank.receive(f.first(opened).wire))).toEqual(["indeterminate"]);
    expect(f.seen).toEqual([]);
  });

  it("cannot decide on a mandate that names no place, and asks nobody", async () => {
    const f = await statusFixture({ withoutPlace: ["sam"] });
    // Sam's agent is not bound by 0.2 here, so the proposal reaches the bank.
    const sam = await f.make("sam", { gates: { mandateStatusAnswers: undefined } });
    const bank = await f.make("bank");
    const answered = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(kinds(answered)).toEqual(["indeterminate"]);
    expect(f.asked.bank).toEqual([]);
  });

  it("refuses a mandate that was not shown", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam", {
      representationJws: f.cast.get("sam").representationJws,
    });
    const bank = await f.make("bank");
    const answered = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(kinds(answered)).toEqual(["refuse"]);
    expect(f.verdicts("bank", "authority")).toEqual(["fail: representation-invalid"]);
  });

  it("refuses a withdrawn mandate, and keeps refusing when an active answer is replayed", async () => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const [first, second] = [await f.propose(sam), await f.propose(sam)];
    f.places.sam = () => f.answer("sam", { withdrawn: true });
    const answered = await bank.receive(f.first(first).wire);
    expect(kinds(answered)).toEqual(["refuse"]);
    expect(f.first(answered).message).toMatchObject({ body: { reason: "mandate-withdrawn" } });
    f.places.sam = () => f.answer("sam");
    // Also after a restart from the saved state.
    const restarted = await f.make("bank");
    expect(kinds(await restarted.receive(f.first(second).wire))).toEqual(["refuse"]);
    expect(f.verdicts("bank", "authority")).toEqual([
      "fail: mandate-withdrawn",
      "fail: mandate-withdrawn",
    ]);
    expect(f.seen).toEqual([]);
  });

  it("checks again when its own held action resumes", async () => {
    for (const [arrange, verdict, reply] of [
      [(f: F) => f.answer("sam", { withdrawn: true }), "fail: mandate-withdrawn", "refuse"],
      [async () => undefined, "indeterminate: lookup-failed", undefined],
    ] as const) {
      const f = await statusFixture({ held: true });
      const [sam, bank] = [await f.make("sam"), await f.make("bank")];
      const held = await bank.receive(f.first(await f.propose(sam)).wire);
      expect(held.disposition).toBe("pending-approval");
      f.advance(1000);
      f.places.sam = () => arrange(f);
      const pending = required(held.pendingApproval);
      const resumed = await bank.submitApproval(
        await f.cast.approval("bank", pending.actionDigest, required(held.conversation)),
      );
      expect(kinds(resumed)).toEqual(reply ? [reply] : []);
      expect(f.verdicts("bank", "mandate")).toContain(verdict);
      if (reply) continue;
      // The question stands, so the principal can say yes again once the status can be read.
      expect(resumed).toMatchObject({ disposition: "rejected", reason: "lookup-failed" });
      f.places.sam = () => f.answer("sam");
      const later = await f.cast.approval(
        "bank",
        pending.actionDigest,
        required(held.conversation),
      );
      expect((await bank.submitApproval(later)).disposition).toBe("accepted");
    }
  });

  it("does not resume on the answer fetched before the hold, though it has not expired", async () => {
    const f = await statusFixture({ held: true });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const opened = await f.propose(sam);
    const cached = {
      sam: await f.answer("sam", { validUntil: "2026-11-13T10:00:00.000Z" }),
      bank: await f.answer("bank", { validUntil: "2026-11-13T10:00:00.000Z" }),
    };
    f.places.sam = async () => cached.sam;
    f.places.bank = async () => cached.bank;
    const held = await bank.receive(f.first(opened).wire);
    expect(held.disposition).toBe("pending-approval");
    f.advance(1000);
    const approve = async () =>
      bank.submitApproval(
        await f.cast.approval(
          "bank",
          required(held.pendingApproval).actionDigest,
          required(held.conversation),
        ),
      );
    const resumed = await approve();
    expect(resumed).toMatchObject({ disposition: "rejected", reason: "lookup-failed" });
    expect(kinds(resumed)).toEqual([]);
    expect(f.verdicts("bank", "mandate")).toContain("indeterminate: lookup-failed");
  });

  it("resumes a held action on answers made after it resumed", async () => {
    const f = await statusFixture({ held: true });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const held = await bank.receive(f.first(await f.propose(sam)).wire);
    f.advance(1000);
    const before = f.asked.bank.length;
    const resumed = await bank.submitApproval(
      await f.cast.approval(
        "bank",
        required(held.pendingApproval).actionDigest,
        required(held.conversation),
      ),
    );
    expect(kinds(resumed)).toEqual(["accept"]);
    expect(f.asked.bank.slice(before)).toEqual(
      expect.arrayContaining(["https://sam.example/status", "https://bank.example/status"]),
    );
  });
});

describe("signed status after an agreement", () => {
  it("performs and is accepted on fresh answers", async () => {
    const f = await statusFixture({ performs: () => {} });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const done = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(kinds(done)).toEqual(["accept", "deliver"]);
    expect(f.executed).toEqual(["urn:effect:1"]);
    for (const { wire } of done.outbound) await sam.receive(wire);
    expect(f.verdicts("sam", "authority")).toEqual(["pass", "pass"]);
    expect(f.seen).toEqual(["proposal", "delivery"]);
  });

  it.each<[string, (f: F) => Promise<string | undefined>, string, string]>([
    ["withdrawn", (f) => f.answer("bank", { withdrawn: true }), "refuse", "mandate-withdrawn"],
    ["unknown", async () => undefined, "indeterminate", "lookup-failed"],
  ])("does not take a delivery under a mandate that is now %s", async (_, publish, reply, why) => {
    const f = await statusFixture({ performs: () => {} });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const done = await bank.receive(f.first(await f.propose(sam)).wire);
    await sam.receive(f.first(done).wire);
    f.advance(1000);
    f.places.bank = () => publish(f);
    const answered = await sam.receive(required(done.outbound[1]).wire);
    expect(answered.reason).toBe(why);
    expect(f.verdicts("sam", "authority").at(-1)).toContain(why);
    expect(kinds(answered).every((kind) => kind === reply)).toBe(true);
    expect(f.seen).toEqual(["proposal"]);
  });

  it("runs no effect and delivers nothing when a status changes after the acceptance", async () => {
    let turn = () => {};
    const f = await statusFixture({ performs: () => turn() });
    turn = () => {
      f.places.sam = () => f.answer("sam", { withdrawn: true });
    };
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const done = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(kinds(done)).toEqual(["accept"]);
    expect(f.executed).toEqual([]);
    expect(f.verdicts("bank", "mandate")).toContain("fail: mandate-withdrawn");
  });
});

type F = Awaited<ReturnType<typeof statusFixture>>;
function signedByBank(f: F) {
  f.places.sam = () => f.answer("sam", {}, f.cast.get("bank").ownerKey);
}

describe("signed status at the agent's own gate", () => {
  it.each<[string, (f: F) => Promise<string | undefined>, string]>([
    ["withdrawn", (f) => f.answer("sam", { withdrawn: true }), "fail: mandate-withdrawn"],
    ["unreachable", async () => undefined, "indeterminate: lookup-failed"],
    [
      "older than the action",
      (f) => f.answer("sam", { madeAt: "2026-11-13T08:59:59.999Z" }),
      "indeterminate: lookup-failed",
    ],
  ])("sends nothing when its own mandate's status is %s", async (_, publish, verdict) => {
    const f = await statusFixture();
    f.places.sam = () => publish(f);
    const sam = await f.make("sam");
    expect((await f.propose(sam)).outbound).toEqual([]);
    expect(f.verdicts("sam", "mandate")).toEqual([verdict]);
  });

  it("obeys a signed withdrawal at once, before any place says so", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    expect(
      await sam.submitMandateWithdrawal(
        await f.answer("sam", { withdrawn: true }, f.cast.get("bank").ownerKey),
      ),
    ).toBe(false);
    expect(await sam.submitMandateWithdrawal(await f.answer("sam"))).toBe(false);
    expect(sam.mandateStatus().revoked).toBe(false);
    expect(await sam.submitMandateWithdrawal(await f.answer("sam", { withdrawn: true }))).toBe(
      true,
    );
    expect(sam.mandateStatus().revoked).toBe(true);
    // The place still says active; the withdrawal stands, also after a restart.
    const restarted = await f.make("sam");
    for (const runtime of [sam, restarted]) expect((await f.propose(runtime)).outbound).toEqual([]);
    expect(f.verdicts("sam", "mandate").at(-1)).toBe("fail: mandate-withdrawn");
  });

  it("rechecks a queued message before it is transmitted", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const opened = required((await f.propose(sam)).outbound[0]);
    const { wireDigest } = await import("../src/runtime/transmission.js");
    const request = {
      messageId: opened.message.id,
      binding: "test",
      externalId: "urn:test:1",
      wireDigest: wireDigest(opened.wire as never),
    };
    expect(await sam.checkTransmission(request)).toEqual({ ok: true });
    f.advance(1000);
    f.places.sam = () => f.answer("sam", { withdrawn: true });
    expect(await sam.checkTransmission(request)).not.toEqual({ ok: true });
  });

  it("does not combine with another form of authority", async () => {
    const f = await statusFixture();
    await expect(
      f.make("sam", {
        gates: {
          mandateStatusAnswers: { resolver: { resolve: async () => undefined } },
          mandateCredential: { outbound: () => undefined, check: async () => undefined },
        },
      }),
    ).rejects.toThrow("cannot be combined");
  });

  it("asks nobody and needs no place under version 0.1", async () => {
    const f = await statusFixture({ withoutPlace: ["sam", "bank"], optIn: false });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    expect(kinds(await bank.receive(f.first(await f.propose(sam)).wire))).toEqual(["accept"]);
    expect(await sam.submitMandateWithdrawal(await f.answer("sam", { withdrawn: true }))).toBe(
      false,
    );
    expect(f.asked).toEqual({ sam: [], bank: [] });
  });
});
