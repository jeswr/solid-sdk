// AUTHORED-BY Claude Opus 5.6
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { FileImportContext } from "./file-import.js";
import { runFileImport } from "./file-import.js";
import type { StoredRecordOptions } from "./import-session.js";
import { Provenance } from "./provenance.js";
import type { ReplacementLoss } from "./stored-records.js";
import {
  createStorageMemoryPod,
  type MemoryPod,
  memoryFile,
  TEST_POD_ROOT,
  testPodWriter,
} from "./testing.js";
import type { NormalisedDoc } from "./types.js";
import { CLASSES, ExerciseAction, PodThing } from "./vocab.js";

const ROOT = `${TEST_POD_ROOT}integrations/netflix/`;
const SLUG = "fitness/one.ttl";
const FILE = `${ROOT}${SLUG}`;

type Item = { id: string; name?: string; day?: string; note?: string; type?: string };

function build(items: readonly Item[], file = FILE) {
  const dataset = new Store();
  for (const { id, name, day, note, type } of items) {
    const item = new ExerciseAction(id.includes(":") ? id : `${file}#${id}`, dataset, DataFactory);
    item.types.add(type ?? CLASSES.ExerciseAction);
    item.name = name;
    item.startTime = day ? new Date(day) : undefined;
    item.distance = note;
  }
  return dataset;
}
const doc = (items: readonly Item[], extra: Partial<NormalisedDoc> = {}): NormalisedDoc => ({
  slug: SLUG,
  category: "fitness",
  forClass: CLASSES.ExerciseAction,
  dataset: build(items),
  ...extra,
});

async function run(
  pod: MemoryPod,
  step: (ctx: FileImportContext) => Promise<unknown>,
  options: StoredRecordOptions & { signal?: AbortSignal } = {},
) {
  return runFileImport({
    ...options,
    adapter: {
      metadata: {
        ...{ id: "netflix", name: "Test", tier: "C", authKind: "export-file" },
        ...{ scopes: [], categories: [], whatYouGet: "", requirements: [] },
      },
      accept: "",
      fileHint: "",
      importFile: async (_file, ctx) => {
        await step(ctx);
        return { cursor: "done" };
      },
    },
    file: memoryFile("x", ""),
    podWriter: testPodWriter(pod, "netflix"),
  });
}
const ids = (pod: MemoryPod, url = FILE) =>
  [...new Set([...pod.dataset(url)].map(({ subject }) => subject.value))]
    .filter((subject) => subject !== url)
    .map((subject) => subject.replace(`${url}#`, ""))
    .sort();

const STORED: Item[] = [
  { id: "a", name: "Run", day: "2026-01-03T10:00:00Z" },
  { id: "b", name: "Swim", day: "2026-03-04T10:00:00Z", note: "Cold" },
  { id: "c", name: "Swim", day: "2026-02-04T10:00:00Z" },
  { id: "d", name: "Row" },
  { id: "e", name: "Ski" },
  { id: "f", name: "Hike" },
];
async function seeded(items: Item[] = STORED) {
  const pod = await createStorageMemoryPod();
  await run(pod, (ctx) => ctx.write(doc(items)));
  return pod;
}

describe("replacing a document that holds records", () => {
  it("asks first, saying how many would go, which ones and when they are from", async () => {
    const pod = await seeded();
    const before = pod.get(FILE);
    const onReplace = vi.fn(async (_loss: ReplacementLoss) => {
      expect(pod.get(FILE)).toBe(before);
      return "replace" as const;
    });
    await run(pod, (ctx) => ctx.write(doc([{ id: "a" }, { id: "new" }])), { onReplace });
    expect(onReplace).toHaveBeenCalledExactlyOnceWith({
      url: FILE,
      category: "fitness",
      items: 5,
      stored: 6,
      incoming: 2,
      names: ["Swim", "Row", "Ski"],
      from: new Date("2026-02-04T10:00:00Z"),
      to: new Date("2026-03-04T10:00:00Z"),
    });
    expect(ids(pod)).toEqual(["a", "new"]);
  });

  it("keeps the stored records beside the new ones, and does not ask again in that run", async () => {
    const pod = await seeded();
    const onReplace = vi.fn(async () => "keep" as const);
    await run(
      pod,
      async (ctx) => {
        await ctx.write(doc([{ id: "a", name: "Longer run" }]));
        await ctx.write(doc([{ id: "g" }]));
      },
      { onReplace },
    );
    expect(onReplace).toHaveBeenCalledOnce();
    expect(ids(pod)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("writes nothing when the person stops", async () => {
    const pod = await seeded();
    const before = pod.get(FILE);
    await expect(
      run(pod, (ctx) => ctx.write(doc([{ id: "z" }])), {
        onReplace: () => Promise.reject(new Error("stopped")),
      }),
    ).rejects.toThrow("stopped");
    expect(pod.get(FILE)).toBe(before);
    const abort = new AbortController();
    await expect(
      run(pod, (ctx) => ctx.write(doc([{ id: "z" }])), {
        signal: abort.signal,
        onReplace: async () => {
          abort.abort(new Error("closed"));
          return "replace";
        },
      }),
    ).rejects.toThrow("closed");
    expect(pod.get(FILE)).toBe(before);
  });

  it.each<[string, Item[], Partial<NormalisedDoc>, string[]]>([
    ["the new copy has everything", STORED, {}, ["a", "b", "c", "d", "e", "f"]],
    [
      "the new copy restates a record under another name",
      STORED.slice(1),
      { superseded: [`${FILE}#a`] },
      ["b", "c", "d", "e", "f"],
    ],
    ["the source recomputes the list", [{ id: "z" }], { recomputed: true }, ["z"]],
    ["it only adds", [{ id: "z" }], { writeMode: "merge" }, ["a", "b", "c", "d", "e", "f", "z"]],
  ])("does not ask when %s", async (_name, items, extra, left) => {
    const pod = await seeded();
    const onReplace = vi.fn();
    await run(pod, (ctx) => ctx.write(doc(items, extra)), { onReplace });
    expect(onReplace).not.toHaveBeenCalled();
    expect(ids(pod)).toEqual(left);
  });

  it("keeps parts of records and index entries for other documents without asking", async () => {
    const elsewhere = `${ROOT}people/ada.ttl#this`;
    const pod = await seeded([
      { id: "a" },
      { id: "a-part", type: CLASSES.Event },
      { id: elsewhere },
    ]);
    const onReplace = vi.fn();
    await run(pod, (ctx) => ctx.write(doc([{ id: "a" }])), { onReplace });
    expect(onReplace).not.toHaveBeenCalled();
    expect(ids(pod)).toEqual(["a", "a-part", elsewhere]);
  });

  it("keeps details that nothing in the new copy says anything about", async () => {
    const pod = await seeded();
    const next = STORED.map(({ id, day }) => ({ id, name: "Renamed", day }));
    await run(pod, (ctx) => ctx.write(doc(next)), { onReplace: vi.fn() });
    const swim = new ExerciseAction(`${FILE}#b`, pod.dataset(FILE), DataFactory);
    expect([swim.name, swim.distance]).toEqual(["Renamed", "Cold"]);
  });

  it("leaves dates it cannot read out of the question", async () => {
    const pod = await seeded([{ id: "a" }]);
    const writer = testPodWriter(pod, "netflix");
    const stored = await writer.read(SLUG);
    const dataset = new Store([...(stored?.dataset ?? [])]);
    dataset.addQuad(
      DataFactory.namedNode(`${FILE}#a`),
      DataFactory.namedNode("https://schema.org/startTime"),
      DataFactory.literal(
        "soon",
        DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#dateTime"),
      ),
    );
    await writer.write({ ...doc([]), dataset });
    const onReplace = vi.fn(async (_loss: ReplacementLoss) => "replace" as const);
    await run(pod, (ctx) => ctx.write(doc([{ id: "z" }])), { onReplace });
    expect(onReplace.mock.calls[0]?.[0]).not.toHaveProperty("from");
  });

  it("replaces as before for a host that did not ask to be asked", async () => {
    const pod = await seeded();
    await run(pod, (ctx) => ctx.write(doc([{ id: "z" }])));
    expect(ids(pod)).toEqual(["z"]);
  });
});

describe("deleting a document", () => {
  it("never deletes one that holds records, or a file, when the host asks about losses", async () => {
    const pod = await seeded();
    const file = { slug: "docs/a.bin", contentType: "application/octet-stream" };
    await run(pod, (ctx) => ctx.writeBinary({ ...file, body: new Uint8Array([1]) }));
    const remove = async (ctx: FileImportContext) => {
      await ctx.remove(SLUG);
      await ctx.read(SLUG);
      await ctx.remove(SLUG);
      await ctx.remove(file.slug);
      await ctx.remove("missing.ttl");
    };
    await run(pod, remove, { onReplace: vi.fn() });
    expect(pod.get(FILE)).toBeDefined();
    expect(pod.bytes(`${ROOT}${file.slug}`)).toBeDefined();
    await run(pod, (ctx) => ctx.remove(SLUG, { superseded: true }), { onReplace: vi.fn() });
    expect(pod.get(FILE)).toBeUndefined();
    await run(pod, (ctx) => ctx.write(doc(STORED)));
    await run(pod, remove);
    expect(pod.get(FILE)).toBeUndefined();
  });
});

describe("a real import over sample data", () => {
  async function sampled() {
    const pod = await createStorageMemoryPod();
    const dataset = build([{ id: "s", name: "Sample" }]);
    new Provenance(`${FILE}#s`, dataset, DataFactory).attributedTo.add(DEMO_CONNECTOR.iri);
    const writer = testPodWriter(pod, "netflix");
    await writer.write({ ...doc([]), dataset });
    return { pod, etag: (await writer.read(SLUG))?.etag };
  }
  it("replaces the sample the host knows to be untouched, even when merging", async () => {
    const { pod, etag } = await sampled();
    const onReplace = vi.fn();
    await run(pod, (ctx) => ctx.write(doc([{ id: "z" }], { writeMode: "merge" })), {
      onReplace,
      isUntouchedSample: (url, version) => url === FILE && version === etag,
    });
    expect(onReplace).not.toHaveBeenCalled();
    expect(ids(pod)).toEqual(["z"]);
  });
  const merge = (ctx: FileImportContext) =>
    ctx.write(doc([{ id: "z", name: "Mine" }], { writeMode: "merge" }));
  it("asks before it mixes with a version the host does not know", async () => {
    // A merge used to put real records among invented ones without a word.
    const { pod } = await sampled();
    const before = pod.get(FILE);
    const onReplace = vi.fn(async (_loss: ReplacementLoss) => {
      expect(pod.get(FILE)).toBe(before);
      return "replace" as const;
    });
    await run(pod, merge, { onReplace, isUntouchedSample: () => false });
    expect(onReplace).toHaveBeenCalledExactlyOnceWith({
      url: FILE,
      sample: true,
      items: 1,
      stored: 1,
      incoming: 0,
      names: ["Sample"],
    });
    expect(ids(pod)).toEqual(["z"]);
  });
  it("never drops the examples when the person keeps or cancels", async () => {
    // Somebody may have edited one: only they can say that it goes.
    for (const step of [merge, (ctx: FileImportContext) => ctx.write(doc([{ id: "z" }]))]) {
      const { pod } = await sampled();
      const before = pod.get(FILE);
      await expect(
        run(pod, step, { onReplace: () => Promise.reject(new Error("stopped")) }),
      ).rejects.toThrow("stopped");
      expect(pod.get(FILE)).toBe(before);
      await run(pod, step, { onReplace: async () => "keep" });
      expect(ids(pod)).toEqual(expect.arrayContaining(["s", "z"]));
    }
  });
  it("asks once in a run, and then not about a document that is mixed already", async () => {
    const { pod } = await sampled();
    const other = `${ROOT}fitness/two.ttl`;
    const dataset = build([{ id: "t", name: "Second sample" }], other);
    new Provenance(`${other}#t`, dataset, DataFactory).attributedTo.add(DEMO_CONNECTOR.iri);
    await testPodWriter(pod, "netflix").write({ ...doc([]), slug: "fitness/two.ttl", dataset });
    const onReplace = vi.fn(async () => "keep" as const);
    const both = async (ctx: FileImportContext) => {
      await Promise.all([ctx.read(SLUG), ctx.read("fitness/two.ttl")]);
      await merge(ctx);
      await ctx.write({
        ...doc([]),
        slug: "fitness/two.ttl",
        dataset: build([{ id: "y" }], other),
      });
    };
    await run(pod, both, { onReplace });
    expect(onReplace).toHaveBeenCalledOnce();
    expect(ids(pod, other)).toContain("t");
    onReplace.mockClear();
    await run(pod, both, { onReplace });
    expect(onReplace).not.toHaveBeenCalled();
  });
  it("does not count examples among the records that would go, nor lend their details", async () => {
    // The person used to be asked to keep invented records as if they were their own.
    const { pod } = await sampled();
    await run(pod, merge, { onReplace: async () => "keep" });
    const onReplace = vi.fn(async (_loss: ReplacementLoss) => "replace" as const);
    await run(pod, (ctx) => ctx.write(doc([{ id: "new" }])), { onReplace });
    expect(onReplace).toHaveBeenCalledOnce();
    expect(onReplace.mock.calls[0]?.[0]).toMatchObject({ items: 1, stored: 1, names: ["Mine"] });
    expect(ids(pod)).toEqual(expect.arrayContaining(["new", "s"]));
    // A real record with an example's id takes over from it, whole.
    await run(pod, (ctx) => ctx.write(doc([{ id: "s" }])), { onReplace });
    const real = new ExerciseAction(`${FILE}#s`, pod.dataset(FILE), DataFactory);
    expect(real.name).toBeUndefined();
    expect(new Provenance(`${FILE}#s`, pod.dataset(FILE), DataFactory).attributedTo.size).toBe(0);
  });
  it("keeps examples in a list that the source works out afresh", async () => {
    const { pod } = await sampled();
    await run(pod, (ctx) => ctx.write(doc([{ id: "z" }], { recomputed: true })), {
      onReplace: async () => "keep",
    });
    expect(ids(pod)).toEqual(expect.arrayContaining(["s", "z"]));
  });
  it("mixes as before for a host that did not ask to be asked", async () => {
    const { pod } = await sampled();
    await run(pod, merge);
    expect(ids(pod)).toEqual(expect.arrayContaining(["s", "z"]));
  });
  it("does not take the host's word for it when the document holds anything else", async () => {
    const pod = await seeded();
    const onReplace = vi.fn(async () => "keep" as const);
    await run(pod, (ctx) => ctx.write(doc([{ id: "z" }])), {
      onReplace,
      isUntouchedSample: () => true,
    });
    expect(onReplace).toHaveBeenCalledOnce();
    expect(ids(pod)).toContain("a");
  });
});

it("ignores what is not a named record", async () => {
  const pod = await seeded([{ id: "a" }]);
  const dataset = build([{ id: "a" }]);
  new PodThing(DataFactory.blankNode(), dataset, DataFactory).name = "loose";
  await run(pod, (ctx) => ctx.write({ ...doc([]), dataset }), { onReplace: vi.fn() });
  await run(pod, (ctx) => ctx.write(doc([{ id: "a" }])), { onReplace: vi.fn() });
  expect(ids(pod)).toEqual(["a"]);
});
