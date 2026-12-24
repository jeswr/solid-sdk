// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryPodPort, exampleBuildOptions } from "../src/demo.js";
import * as ids from "../src/ids.js";
import { buildNanopublications, createFactAssertion, NanopubStore } from "../src/index.js";
import * as rdf from "../src/rdf.js";

vi.mock("../src/ids.js", async (original) => {
  const actual = await original<typeof ids>();
  return { ...actual, graphIdentity: vi.fn(actual.graphIdentity) };
});
vi.mock("../src/rdf.js", async (original) => {
  const actual = await original<typeof rdf>();
  return { ...actual, parseReferenceRdf: vi.fn(actual.parseReferenceRdf) };
});

const options = exampleBuildOptions();
const root = "https://example.org/pod/";

function setup() {
  const memory = createMemoryPodPort({ root, webId: options.owner });
  const pod = { ...memory, head: async (target: string) => ({ acl: `${target}.acl` }) };
  return { pod, store: new NanopubStore(pod) };
}
const batch = (name: string, claims: number) =>
  buildNanopublications(
    {
      batch_id: name,
      worker: { agent_id: "https://example.org/client", agent_label: "Test" },
      claims: Array.from({ length: claims }, (_, i) => ({
        id: `${i}`,
        epistemic: "SelfReportedExplicit" as const,
        categories: ["pd:EmailAddress"],
        assertion: createFactAssertion(options.owner, {
          template: "email",
          value: `${name}-${i}@example.org`,
        }),
      })),
    },
    options,
  );
/** Graphs worked out, and resources parsed, to save one more fact beside `stored` others. */
async function work(stored: number) {
  const { store } = setup();
  await store.put(await batch("stored", stored));
  const next = await batch("next", 1);
  vi.mocked(ids.graphIdentity).mockClear();
  vi.mocked(rdf.parseReferenceRdf).mockClear();
  await store.put(next);
  return {
    graphs: vi.mocked(ids.graphIdentity).mock.calls.length,
    parsed: vi.mocked(rdf.parseReferenceRdf).mock.calls.length,
  };
}

describe("saving one fact beside many", () => {
  beforeEach(() => vi.clearAllMocks());

  it("parses each stored resource once and works out each of its graphs once", async () => {
    const [few, many] = [await work(5), await work(15)];
    expect(many.parsed - few.parsed).toBe(10);
    // An assertion and the batch's sources and entities, at most, for each resource.
    expect(many.graphs - few.graphs).toBeLessThanOrEqual(3 * 10);
  });

  it("reads again under the lock, and refuses what changed since the first check", async () => {
    const { pod, store } = setup();
    const [first] = await store.put(await batch("stored", 2));
    const next = await batch("next", 1);
    const write = pod.write;
    pod.write = async (url, ...rest) => {
      if (url.endsWith(".write-lock")) {
        const { etag } = await pod.read(first as string);
        await write(first as string, new TextEncoder().encode(""), "application/trig", {
          ifMatch: etag as string,
        });
      }
      return write(url, ...rest);
    };
    await expect(store.put(next)).rejects.toThrow("No nanopublications");
    expect((await pod.list(store.container)).filter((e) => e.url.endsWith(".trig"))).toHaveLength(
      2,
    );
  });

  it("isn't misled by a port that hands out the same buffer again", async () => {
    const { pod, store } = setup();
    const [first] = await store.put(await batch("stored", 1));
    const { body: original, ...head } = await pod.read(first as string);
    const buffer = original.slice();
    const read = pod.read;
    pod.read = async (url) => (url === first ? { ...head, body: buffer } : read(url));
    const write = pod.write;
    pod.write = async (url, ...rest) => {
      if (url.endsWith(".write-lock")) buffer.fill(32);
      return write(url, ...rest);
    };
    await expect(store.put(await batch("next", 1))).rejects.toThrow("No nanopublications");
  });
});
