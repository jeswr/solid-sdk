// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect } from "vitest";
import { gateRunProblems } from "../../src/engine/gate-runs.js";
import type { TraceEventInput } from "../../src/trace/types.js";

/**
 * A trace sink for a service under test. After every test, each request the service judged must
 * have been one gate run with one decision, whatever the test did to it (CORE-C-1d).
 * Services that number their own runs get a sink each.
 */
export function serviceRuns() {
  let sinks: TraceEventInput[][] = [];
  afterEach(() => {
    const recorded = sinks;
    sinks = [];
    for (const events of recorded)
      expect(gateRunProblems(events.map((event) => ({ agent: "service", ...event })))).toEqual([]);
  });
  return {
    sink(onto?: unknown[]) {
      const events: TraceEventInput[] = [];
      sinks.push(events);
      return (event: TraceEventInput) => {
        events.push(event);
        onto?.push(event);
      };
    },
  };
}
