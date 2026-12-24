// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { PLAIN_SAMPLES } from "../../test/export-samples.js";
import { fileAdapterById } from "../file-adapters.js";
import { DamagedExportError, IntegrationSyncError } from "./errors.js";
import { type FileImportAdapter, runFileImport } from "./file-import.js";
import { createFetchPodWriter } from "./pod-writer.js";
import { createSessionPrivateDestinationChecks } from "./private-destination.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_PROFILE_DOC, TEST_WEBID } from "./testing.js";

function add(adapter: FileImportAdapter, name: string, text: string) {
  const pod = createMemoryPod();
  return runFileImport({
    adapter,
    file: {
      name,
      type: "",
      size: text.length,
      text: async () => text,
      stream: () => new Blob([text]).stream(),
      slice: (from, to) => new Blob([text]).slice(from, to),
    },
    podWriter: {
      ...createFetchPodWriter({
        adapterId: adapter.metadata.id,
        fetch: pod.fetch,
        podRoot: TEST_POD_ROOT,
        profileDocumentUrl: TEST_PROFILE_DOC,
        webId: TEST_WEBID,
      }),
      ...createSessionPrivateDestinationChecks({
        fetch: pod.fetch,
        storageUrl: TEST_POD_ROOT,
        webId: TEST_WEBID,
      }),
    },
  });
}

describe("a file that stops part way", () => {
  // Each once ended in "Couldn't import your data. Please try again", which could never help.
  it.each([
    "ChatGPT",
    "Telegram chat",
    "Apple Health",
    "GPX",
  ])("%s says that the file is damaged, not to try again", async (label) => {
    const sample = PLAIN_SAMPLES.find((one) => one.label === label);
    const adapter = sample && fileAdapterById(sample.adapterId);
    if (!adapter) throw new Error(`Missing sample ${label}`);
    const text = String(sample.content);
    const error = await add(adapter, sample.name, text.slice(0, text.length * 0.7)).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(IntegrationSyncError);
    expect((error as Error).message).toBe(
      "This file is damaged, or it didn't finish downloading. Get it again, then add the new one.",
    );
    expect((error as Error).cause).toBeInstanceOf(DamagedExportError);
  });
});
