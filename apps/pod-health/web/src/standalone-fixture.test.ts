// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { listHealthEntries } from "../../src/entries";
import { readHealth } from "../../src/store";
import { healthDocuments } from "../tests/e2e/seed";

it("reads the synthetic health record and observation values through the host data layer", async () => {
  const { url, documents } = await healthDocuments("https://fixture.example/owner/");
  const { document } = await readHealth(url, {
    fetch: async () => new Response(documents[url], { headers: { "content-type": "text/turtle" } }),
  });
  const rows = listHealthEntries(document);
  expect(rows).toHaveLength(13);
  expect(
    rows
      .filter((row) => row.kind === "Observation")
      .map((row) => row.value)
      .sort(),
  ).toEqual([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71]);
});
