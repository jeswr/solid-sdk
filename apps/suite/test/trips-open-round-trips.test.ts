// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openTrips } from "../src/apps/trips/lib/data/open";
import { countedPod, repeatedReads } from "./open-round-trips";

it.each([
  ["demo", 5],
  // Discovery takes four; the folder and booking privacy checks finish at twelve.
  ["solid", 13],
] as const)("reopens %s trips in a few round trips, reading each file once", async (mode, most) => {
  const { counted, session } = await countedPod();
  const first = await openTrips(session());
  expect(first.snapshot.trips).toHaveLength(2);
  await first.store.registered;

  counted.reset();
  const { snapshot, store } = await openTrips(session(mode));
  expect(snapshot).toMatchObject({ notice: { skipped: 0, capped: false } });
  expect(snapshot.trips).toHaveLength(2);
  expect(snapshot.reservations).toHaveLength(6);
  // The last round trip may already belong to the registration that follows.
  const opened = counted.trips.length;
  // Registration in the Type Index finishes behind the content.
  expect(await store.registered).toEqual({ status: "registered" });
  expect(opened).toBeLessThanOrEqual(most);
  // Separate privacy checks each read the access documents they rest on.
  expect(repeatedReads(counted.trips).filter((read) => !read.endsWith(".acl"))).toEqual([]);
});
