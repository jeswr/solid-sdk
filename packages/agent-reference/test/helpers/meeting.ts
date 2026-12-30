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
import { schedulingMandate } from "../../src/mandates.js";
import { Cast } from "../../src/scenarios/common.js";
import type { TraceSink } from "../../src/trace/recorder.js";

/** Alice proposes a meeting, and Bob's agent asks Bob. `sink` receives what Bob's gate shows. */
export async function meetingQuestion(sink: TraceSink) {
  const at = "2026-11-13T09:00:00.000Z";
  const cast = new Cast(() => new Date(at));
  const alice = { name: "alice", party: "https://alice.example/#me", actor: "urn:alice:agent" };
  const bob = { name: "bob", party: "https://bob.example/#me", actor: "urn:bob:agent" };
  await cast.add(alice, schedulingMandate([bob.party]), [SCHEDULE_OP.id]);
  await cast.add(bob, schedulingMandate([]), [SCHEDULE_OP.id]);
  cast.introduce("alice", "bob");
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
    gates: { sink },
  });
  const start = await local.runtime.startNegotiation({
    peer: { actor: bob.actor, party: bob.party },
    operation: SCHEDULE_OP,
    terms: terms as unknown as JsonObject,
    models: [MEETING_MODEL],
  });
  await new DirectBus().register(local.runtime, runtime).send(local.runtime, start).run();
  return { runtime, slot: terms.candidates[0]!.start };
}
