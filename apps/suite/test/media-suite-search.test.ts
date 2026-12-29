// AUTHORED-BY Claude Opus 5.6
// The suite's search finds what is on the Media shelf by its title, with or without Media open.
import { serializeMediaLog } from "@jeswr/solid-media-log";
import { expect, it } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { createPodSearchSource } from "../src/shell/search/pod-source";

const ROOT = "https://alice.example/";

it("finds an item by a word of its title", async () => {
  const pod = createDemoPod({ root: ROOT, seed: [] });
  const url = `${ROOT}media/one.ttl`;
  const body = await serializeMediaLog(url, {
    kind: "book",
    title: "Letters from the Moon",
    status: "want",
  } as never);
  await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  const source = createPodSearchSource(ROOT, pod.fetch, `${ROOT}profile#me`);
  const signal = new AbortController().signal;
  await expect
    .poll(async () => (await source.search("moon", { scope: "media", signal })).results)
    .toMatchObject([{ title: "Letters from the Moon", app: "media" }]);
});
