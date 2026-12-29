// AUTHORED-BY Claude Opus 5.6
/** A person can name the wrong service for a file. What they added before must survive it. */
import { describe, expect, it } from "vitest";
import {
  AMAZON_CSV,
  CHATGPT_JSON,
  GOODREADS_CSV,
  NETFLIX_CSV,
  UBER_CSV,
} from "../test/export-samples.js";
import type { FileImportAdapter } from "./core/file-import.js";
import { createStorageMemoryPod, fileImport, memoryFile } from "./core/testing.js";
import { FILE_ADAPTERS, fileAdapterById } from "./file-adapters.js";

const WRONG = {
  text: "a shopping list\nbread\n",
  csv: "a,b\n1,2\n3,4\n",
  json: '{"hello":[1,2]}',
  list: '[{"a":1}]',
  html: "<html><body>hello</body></html>",
};
// The generic bank reader keeps its documented empty snapshot for hosts that rely on it.
const adapters = FILE_ADAPTERS.filter(({ metadata }) => metadata.id !== "bank-statements");

describe("a file from somewhere else", () => {
  it.each(
    adapters.map((adapter) => [adapter.metadata.id, adapter] as const),
  )("leaves nothing behind when added as %s", async (_id, adapter) => {
    for (const content of Object.values(WRONG)) {
      const pod = await createStorageMemoryPod();
      const outcome = await fileImport(adapter, memoryFile("export", content), { pod }).then(
        ({ report }) => report.written.length,
        () => 0,
      );
      expect(outcome).toBe(0);
    }
  });
  it.each([
    ["netflix", NETFLIX_CSV, WRONG.csv],
    ["goodreads", GOODREADS_CSV, WRONG.csv],
    ["amazon-orders", AMAZON_CSV, WRONG.csv],
    ["uber", UBER_CSV, WRONG.csv],
    ["chatgpt", CHATGPT_JSON, WRONG.list],
  ])("does not empty what %s saved before", async (id, right, wrong) => {
    const adapter = fileAdapterById(id) as FileImportAdapter;
    const { pod, report } = await fileImport(adapter, memoryFile("export", right));
    const url = report.written[0]?.url as string;
    const before = pod.dataset(url).size;
    expect(before).toBeGreaterThan(0);
    await expect(fileImport(adapter, memoryFile("export", wrong), { pod })).rejects.toThrow(
      "No importable records",
    );
    expect(pod.dataset(url).size).toBe(before);
  });
});
