// AUTHORED-BY Claude Fable 5.2
import { expect, it } from "vitest";
import { createMemoryPod, fileImport, memoryFile } from "../core/testing.js";
import { storygraphFileAdapter } from "./file-adapter.js";

it("refuses an export that holds only its header row and writes no library", async () => {
  const header = "Title,Authors,Contributors,ISBN/UID,Format,Read Status,Date Added";
  const pod = createMemoryPod();
  await expect(
    fileImport(storygraphFileAdapter, memoryFile("storygraph.csv", `${header}\n`, "text/csv"), {
      pod,
    }),
  ).rejects.toThrow("No importable records were found in that file.");
  expect(pod.urls().filter((url) => /storygraph-library\.ttl$/.test(url))).toEqual([]);
});
