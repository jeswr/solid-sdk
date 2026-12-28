// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Search goes on when the code that reads bookings can't be loaded, as on a poor connection.
import { buildPhoto, serializePhotos } from "@jeswr/solid-photos";
import { expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { runSearch, type SearchOutcome } from "../src/shell/lib/search-run";
import { createPodSearchSource } from "../src/shell/search/pod-source";

const requested = vi.hoisted(() => vi.fn());
vi.mock("../src/shell/search/bookings", () => {
  requested();
  throw new Error("Loading chunk failed");
});

it("finds a photo without loading the airport directory first", async () => {
  requested.mockClear();
  const root = "https://pod.example/";
  const pod = createDemoPod({ root });
  const url = `${root}photos/items/a.ttl`;
  const photo = buildPhoto(url, {
    name: "Lighthouse",
    contentUrl: `${root}photos/originals/a.jpg`,
    keywords: [],
    exif: {},
  });
  const response = await pod.fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body: await serializePhotos(photo),
  });
  expect(response.ok).toBe(true);
  const source = createPodSearchSource(root, pod.fetch, `${root}profile/card#me`);
  const outcomes: SearchOutcome[] = [];
  await runSearch(source, "lighthouse", { signal: new AbortController().signal }, (outcome) =>
    outcomes.push(outcome),
  );
  expect(outcomes.at(-1)).toMatchObject({ kind: "results", results: [{ title: "Lighthouse" }] });
  expect(requested).not.toHaveBeenCalled();
  source.dispose();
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
  expect(requested).toHaveBeenCalledOnce();
  source.dispose();
});
