// AUTHORED-BY Claude Opus 5.6
import { DirectBus } from "../../src/bindings/direct.js";
import type { JsonObject } from "../../src/core/types.js";
import {
  buildMeetingTerms,
  MEETING_MODEL,
  SCHEDULE_OP,
  SchedulingHandler,
  SyntheticCalendar,
} from "../../src/domains/scheduling.js";
import { ORGANISATION_APPROVAL_TYP } from "../../src/gates/approvals.js";
import { schedulingMandate } from "../../src/mandates.js";
import { generateSigningKey } from "../../src/mechanisms/jws.js";
import { signStatement } from "../../src/mechanisms/statements.js";
import { Cast, signClaim } from "../../src/scenarios/common.js";
import type { TraceSink } from "../../src/trace/recorder.js";

/**
 * Alice proposes a meeting, and Bob's agent asks Bob, or a controller of his organisation when
 * `approvals` controllers must agree. `sink` receives what Bob's gate shows.
 */
export async function meetingQuestion(sink: TraceSink, approvals = 0) {
  const at = "2026-11-13T09:00:00.000Z";
  const until = "2026-11-13T09:30:00.000Z";
  const cast = new Cast(() => new Date(at));
  const alice = { name: "alice", party: "https://alice.example/#me", actor: "urn:alice:agent" };
  const bob = { name: "bob", party: "https://bob.example/#me", actor: "urn:bob:agent" };
  await cast.add(alice, schedulingMandate([bob.party]), [SCHEDULE_OP.id]);
  await cast.add(
    bob,
    (ids) => {
      const mandate = schedulingMandate([])(ids);
      const permissions = mandate.withApproval.permissions?.map((rule) =>
        approvals
          ? {
              ...rule,
              approvals: { count: approvals, roles: ["controller"], distinctFromRequester: true },
            }
          : rule,
      );
      return { ...mandate, withApproval: { ...mandate.withApproval, permissions } };
    },
    [SCHEDULE_OP.id],
  );
  cast.introduce("alice", "bob");
  const directory = "urn:directory";
  const controller = "urn:controller";
  const { key: directoryKey } = await generateSigningKey();
  const { key: controllerKey } = await generateSigningKey();
  cast.pinIssuer("bob", directory, directoryKey);
  cast.pinIssuer("bob", controller, controllerKey);
  cast.rule("bob", {
    id: "urn:directory:rule",
    version: "1",
    source: directory,
    claimTypes: ["organization.role"],
    subjects: "any",
  });
  const calendar = new SyntheticCalendar({
    timeZone: "UTC",
    workingHours: { start: "09:00", end: "17:00", days: [5] },
    busy: [],
    holds: {},
  });
  const terms = buildMeetingTerms({
    title: "meeting",
    calendar,
    durationMinutes: 30,
    window: { start: "2026-11-13T10:00:00.000Z", end: "2026-11-13T12:00:00.000Z" },
    now: at,
  });
  const local = await cast.runtime("alice", [new SchedulingHandler(calendar)]);
  const { runtime } = await cast.runtime("bob", [new SchedulingHandler(calendar)], [], undefined, {
    retainApprovalPrompts: true,
    gates: {
      sink,
      ...(approvals && {
        reliance: {
          id: "urn:profile:roles",
          rules: [
            {
              id: "urn:profile:roles:role",
              claimType: "organization.role",
              methods: ["recorded-by-authority"],
              maxAgeDays: 1,
              text: "Use current directory role statements.",
            },
          ],
        },
      }),
    },
  });
  const start = await local.runtime.startNegotiation({
    peer: { actor: bob.actor, party: bob.party },
    operation: SCHEDULE_OP,
    terms: terms as unknown as JsonObject,
    models: [MEETING_MODEL],
  });
  await new DirectBus().register(local.runtime, runtime).send(local.runtime, start).run();
  const approve = async () => {
    const pending = runtime.pendingApprovals()[0]!;
    const { conversation, actionDigest } = pending;
    const role = await signClaim(directoryKey, {
      id: "urn:directory:role",
      issuer: directory,
      subject: controller,
      claimType: "organization.role",
      method: "recorded-by-authority",
      asOf: at,
      organization: bob.party,
      role: "controller",
      subjectKey: controllerKey.kid,
      status: "active",
      validFrom: at,
      validUntil: until,
    });
    await runtime.admitStatements([{ jws: role }], {
      task: conversation,
      taskId: conversation,
      operation: SCHEDULE_OP.id,
    });
    return runtime.submitOrganisationApproval(
      await signStatement(controllerKey, ORGANISATION_APPROVAL_TYP, {
        type: "OrganisationApproval",
        id: "urn:approval:controller",
        signer: controller,
        actor: bob.actor,
        actionDigest,
        conversation,
        issuedAt: at,
        validUntil: until,
      }),
    );
  };
  return { runtime, approve, slot: terms.candidates[0]!.start };
}
