// AUTHORED-BY Claude Opus 5.6
// Search goes on when the code that reads bookings can't be loaded, as on a poor connection.
import { expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { runSearch, type SearchOutcome } from "../src/shell/lib/search-run";
import { createPodSearchSource } from "../src/shell/search/pod-source";

vi.mock("../src/shell/search/bookings", () => {
  throw new Error("Loading chunk failed");
});

it("still finds everything that has a name", async () => {
  const root = "https://pod.example/";
  const pod = createDemoPod({ root });
  const response = await pod.fetch(`${root}trips/reservations/a.ttl`, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body: '<#it> a <http://schema.org/LodgingReservation>; <http://schema.org/name> "Hudson".',
  });
  expect(response.ok).toBe(true);
  const source = createPodSearchSource(root, pod.fetch, `${root}profile/card#me`);
  const outcomes: SearchOutcome[] = [];
  await runSearch(source, "hudson", { signal: new AbortController().signal }, (outcome) =>
    outcomes.push(outcome),
  );
  expect(outcomes.at(-1)).toMatchObject({ kind: "results", results: [{ title: "Hudson" }] });
  source.dispose();
});
