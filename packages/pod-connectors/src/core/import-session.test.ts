// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createImportSession,
  type ImportSessionOptions,
  MAX_RUN_SOURCES,
} from "./import-session.js";
import { createFetchPodWriter } from "./pod-writer.js";
import { Provenance } from "./provenance.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_PROFILE_DOC, TEST_WEBID } from "./testing.js";
import type { NormalisedDoc, VocabMap } from "./types.js";
import * as vocab from "./vocab.js";
import { CLASSES, DataCollection, MusicRecording, VOCAB_PREFIXES } from "./vocab.js";

const sessions: ReturnType<typeof createImportSession>[] = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.finish();
});

function setup(vocabMap?: VocabMap, options: ImportSessionOptions = {}, pod = createMemoryPod()) {
  const writer = createFetchPodWriter({
    adapterId: "accounting",
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch: pod.fetch,
  });
  const session = createImportSession(
    writer,
    "accounting",
    "urn:synthetic:export",
    options,
    vocabMap,
  );
  sessions.push(session);
  function doc(slug: string, ids: string[], writeMode?: NormalisedDoc["writeMode"]): NormalisedDoc {
    const dataset = new Store();
    const url = writer.resolve(slug);
    new DataCollection(url, dataset, DataFactory).mark();
    for (const id of ids) {
      const item = new MusicRecording(`${url}#${id}`, dataset, DataFactory).mark();
      item.identifier = id;
      item.name = `Synthetic ${id}`;
    }
    return { slug, dataset, writeMode, category: "media", forClass: CLASSES.MusicRecording };
  }
  return { pod, writer, session, doc };
}

describe("bounded run provenance", () => {
  it("keeps counts stable across retries of an existing document", async () => {
    const { writer, session, doc } = setup(undefined, { trackChanges: true });
    const same = doc("a.ttl", ["first"]);
    await writer.write(same);
    await session.write(same);
    expect(session.counts()).toMatchObject({ unchanged: 1, updated: 0, created: 0 });
    const changed = doc("a.ttl", ["first", "second"]);
    await session.write(changed);
    await session.write(changed);
    expect(session.counts()).toMatchObject({ unchanged: 0, updated: 1, created: 0 });
  });

  it("retains previous history if an older activity's types cannot be read", async () => {
    const { writer, session, pod } = setup(undefined, { maxRunActivities: 1 });
    await session.finish();
    const runs = writer.resolve("_provenance.ttl");
    const previous = pod.get(runs);
    const next = createImportSession(writer, "accounting", "urn:synthetic:export", {
      maxRunActivities: 1,
    });
    const types = vi.spyOn(Provenance.prototype, "types", "get");
    types
      .mockImplementationOnce(function (this: Provenance) {
        return Reflect.get(vocab.PodThing.prototype, "types", this);
      })
      .mockImplementationOnce(() => {
        throw new Error("unreadable type");
      });
    try {
      await next.finish();
      expect(types).toHaveBeenCalledTimes(2);
      expect(pod.get(runs)).not.toBe(previous);
      expect(
        pod.dataset(runs).getSubjects("http://www.w3.org/ns/prov#wasAssociatedWith", null, null),
      ).toHaveLength(2);
    } finally {
      types.mockRestore();
      next.release();
    }
  });

  it("still refuses an unparsable agent if the IRI check admits it", () => {
    const { writer } = setup();
    const iri = "https://[x";
    const accepted = vi.spyOn(vocab, "safeIri").mockReturnValueOnce(iri);
    try {
      expect(() =>
        createImportSession(writer, "accounting", "urn:synthetic:export", {}, undefined, {
          iri,
          label: "Sample",
        }),
      ).toThrow("absolute HTTPS IRI");
    } finally {
      accepted.mockRestore();
    }
  });
  it.each([
    1, 3,
  ])("retains at most %i distinct sources while preserving every derivation", async (cap) => {
    const { pod, writer, session, doc } = setup(undefined, { maxRunSources: cap });
    const source = "urn:synthetic:export";
    const first = "https://source.example/first";
    const second = "https://source.example/second";
    const sources = [first, first, second, "https://source.example/omitted"];
    const expected = [source, first, second].slice(0, cap);
    for (const slug of ["a.ttl", "b.ttl"]) {
      const input = doc(
        slug,
        sources.map((_, i) => String(i)),
        "merge",
      );
      for (const [i, origin] of sources.entries())
        new MusicRecording(`${writer.resolve(slug)}#${i}`, input.dataset, DataFactory).sourceUrl =
          origin;
      await session.write(input);
      await session.write(input);
      expect([...session.used]).toEqual(expected);
      const dataset = pod.dataset(writer.resolve(slug));
      for (const [i, origin] of sources.entries()) {
        expect(
          new Provenance(`${writer.resolve(slug)}#${i}`, dataset, DataFactory).derivedFrom.has(
            origin,
          ),
        ).toBe(true);
        expect(
          new Provenance(writer.resolve(slug), dataset, DataFactory).derivedFrom.has(origin),
        ).toBe(true);
      }
    }
    expect(session.state({}).counts).toEqual({ documents: 2, items: 8, skipped: 0 });
    await session.finish();
    const dataset = pod.dataset(writer.resolve("_provenance.ttl"));
    const [activityUrl] = [
      ...new Provenance(writer.resolve("a.ttl"), pod.dataset(writer.resolve("a.ttl")), DataFactory)
        .generatedBy,
    ];
    if (!activityUrl) throw new Error("Expected the document's run provenance");
    expect([...new Provenance(activityUrl, dataset, DataFactory).used]).toEqual(expected);
  });

  it.each([
    undefined,
    2_000,
  ])("enforces the default ceiling even with option %s", async (maxRunSources) => {
    const { pod, writer, session, doc } = setup(undefined, { maxRunSources });
    const ids = Array.from({ length: MAX_RUN_SOURCES + 3 }, (_, i) => String(i));
    const input = doc("many.ttl", ids);
    for (const id of ids)
      new MusicRecording(
        `${writer.resolve(input.slug)}#${id}`,
        input.dataset,
        DataFactory,
      ).sourceUrl = `https://source.example/${id}`;
    await session.write(input);
    expect(session.used.size).toBe(MAX_RUN_SOURCES);
    expect(session.used.has("urn:synthetic:export")).toBe(true);
    expect(session.used.has(`https://source.example/${MAX_RUN_SOURCES - 2}`)).toBe(true);
    expect(session.used.has(`https://source.example/${MAX_RUN_SOURCES - 1}`)).toBe(false);
    expect(session.state({}).counts.items).toBe(ids.length);
    await session.finish();
    const dataset = pod.dataset(writer.resolve(input.slug));
    const [activityUrl] = [
      ...new Provenance(writer.resolve(input.slug), dataset, DataFactory).generatedBy,
    ];
    if (!activityUrl) throw new Error("Expected the document's run provenance");
    expect(
      new Provenance(activityUrl, pod.dataset(writer.resolve("_provenance.ttl")), DataFactory).used
        .size,
    ).toBe(MAX_RUN_SOURCES);
  });

  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])("rejects invalid limit %s", (maxRunSources) => {
    expect(() => setup(undefined, { maxRunSources })).toThrow(RangeError);
  });
});

describe("document-level import item accounting", () => {
  it("replaces the count with the latest source subjects, including empty replacements", async () => {
    const { writer, session, doc } = setup();
    await session.write(doc("a.ttl", ["one", "two", "three"]));
    expect(session.state({}).counts.items).toBe(3);
    await session.write(doc("b.ttl", ["one"]));
    await session.write(doc("a.ttl", ["two"], "replace"));
    expect(session.state({}).counts).toEqual({ documents: 2, items: 2, skipped: 0 });
    expect([...session.itemCounts]).toEqual([
      [writer.resolve("a.ttl"), 1],
      [writer.resolve("b.ttl"), 1],
    ]);
    await session.write(doc("a.ttl", []));
    expect(session.state({}).counts.items).toBe(1);
    expect(session.itemCounts.get(writer.resolve("a.ttl"))).toBe(0);
  });

  it("deduplicates merges using this run's stored provenance and counts prior-run subjects anew", async () => {
    const { pod, writer, session, doc } = setup();
    const previous = doc("a.ttl", ["old", "untouched"]);
    new Provenance(`${writer.resolve("a.ttl")}#old`, previous.dataset, DataFactory).generatedBy.add(
      "urn:synthetic:previous-run",
    );
    await writer.write(previous);
    await session.write(doc("a.ttl", ["old", "one"], "merge"));
    expect(session.state({}).counts.items).toBe(2);
    await session.write(doc("a.ttl", ["one", "two"], "merge"));
    await session.write(doc("a.ttl", ["old", "two"], "merge"));
    await session.write(doc("a.ttl", [], "merge"));
    expect(session.state({}).counts).toEqual({ documents: 1, items: 3, skipped: 0 });
    expect(session.itemCounts.size).toBe(1);
    expect(
      new MusicRecording(
        `${writer.resolve("a.ttl")}#untouched`,
        pod.dataset(writer.resolve("a.ttl")),
        DataFactory,
      ).name,
    ).toBe("Synthetic untouched");
    await session.finish();
    const nextRun = createImportSession(writer, "accounting", "urn:synthetic:export", {});
    sessions.push(nextRun);
    await nextRun.write(doc("a.ttl", ["old", "one"], "merge"));
    expect(nextRun.state({}).counts.items).toBe(2);
  });

  it("counts the same subject separately in each document", async () => {
    const { writer, session, doc } = setup();
    for (const slug of ["a.ttl", "b.ttl"]) {
      const input = doc(slug, [], "merge");
      new MusicRecording(`${writer.resolve("shared.ttl")}#item`, input.dataset, DataFactory).mark();
      await session.write(input);
      await session.write(input);
    }
    expect(session.state({}).counts.items).toBe(2);
    expect([...session.itemCounts.values()]).toEqual([1, 1]);
  });

  it("excludes external source subjects from counts and generation provenance", async () => {
    const { pod, writer, session, doc } = setup();
    const external = "urn:synthetic:external";
    const input = doc("a.ttl", ["local"], "merge");
    new MusicRecording(external, input.dataset, DataFactory).mark();
    await session.write(input);
    await session.write(input);
    expect(session.state({}).counts.items).toBe(1);
    const provenance = new Provenance(external, pod.dataset(writer.resolve("a.ttl")), DataFactory);
    expect(provenance.generatedBy.size).toBe(0);
    expect(provenance.derivedFrom.size).toBe(0);
  });

  it("resets merge accounting on replacement and removal before accepting later subjects", async () => {
    const { writer, session, doc } = setup();
    await session.write(doc("a.ttl", ["one", "two"], "merge"));
    await session.write(doc("a.ttl", ["two"], "replace"));
    await session.write(doc("a.ttl", ["one", "three"], "merge"));
    await session.write(doc("b.ttl", ["one"]));
    expect(session.state({}).counts.items).toBe(4);
    await session.read("a.ttl");
    await session.remove("a.ttl");
    await session.remove("missing.ttl");
    expect([...session.itemCounts]).toEqual([[writer.resolve("b.ttl"), 1]]);
    expect(session.state({}).counts).toEqual({ documents: 1, items: 1, skipped: 0 });
    await session.write(doc("a.ttl", ["one"], "merge"));
    expect(session.state({}).counts.items).toBe(2);
  });

  it("excludes sector-map-added subjects while recording their provenance", async () => {
    const { pod, writer, session, doc } = setup((input) => {
      new MusicRecording(`${writer.resolve(input.slug)}#mapped`, input.dataset, DataFactory).mark();
      return input;
    });
    const input = doc("a.ttl", ["one", "two"], "merge");
    const size = input.dataset.size;
    await session.write(input);
    await session.write(input);
    expect(input.dataset.size).toBe(size);
    expect(session.state({}).counts.items).toBe(2);
    const dataset = pod.dataset(writer.resolve("a.ttl"));
    expect(
      new Provenance(`${writer.resolve("a.ttl")}#mapped`, dataset, DataFactory).generatedBy.size,
    ).toBe(1);
  });

  it("updates accounting only after successful writes and removals", async () => {
    const { writer, session, doc } = setup();
    const write = vi.spyOn(writer, "write");
    write.mockRejectedValueOnce(new Error("synthetic write failure"));
    await expect(session.write(doc("a.ttl", ["one"]))).rejects.toThrow("write failure");
    expect(session.itemCounts.size).toBe(0);
    await session.write(doc("a.ttl", ["one", "two"]));
    write.mockRejectedValueOnce(new Error("synthetic write failure"));
    await expect(session.write(doc("a.ttl", ["three"]))).rejects.toThrow("write failure");
    expect(session.state({}).counts.items).toBe(2);
    vi.spyOn(writer, "remove").mockRejectedValueOnce(new Error("synthetic remove failure"));
    await expect(session.remove("a.ttl")).rejects.toThrow("remove failure");
    expect(session.state({}).counts).toEqual({ documents: 1, items: 2, skipped: 0 });
    await session.remove("a.ttl");
    expect(session.itemCounts.size).toBe(0);
    expect(session.state({}).counts.items).toBe(0);
  });
});

it("reports a document once however often the run writes it", async () => {
  const { session, doc } = setup();
  await session.write(doc("media/songs.ttl", ["a"], "merge"));
  await session.write(doc("media/other.ttl", ["c"], "merge"));
  await session.write(doc("media/songs.ttl", ["b"], "merge"));
  expect(session.written.map(({ url }) => url.split("/").at(-1))).toEqual([
    "songs.ttl",
    "other.ttl",
  ]);
});

it("tells the host the stored version, whichever name its writer gives it", async () => {
  const { writer, session: first, doc } = setup();
  await first.finish();
  const accepted: unknown[] = [];
  const host = {
    ...writer,
    write: async (...args: Parameters<typeof writer.write>) => {
      const { writeEtag, ...result } = await writer.write(...args);
      return { ...result, etag: writeEtag ?? '"host"' };
    },
    onWriteAccepted: (_url: string, _doc: NormalisedDoc, etag?: string | null) =>
      accepted.push(etag),
  };
  const session = createImportSession(host, "accounting", "urn:synthetic:export", {});
  sessions.push(session);
  await session.write(doc("media/songs.ttl", ["a"]));
  expect(accepted).toEqual([expect.stringMatching(/^"/)]);
});

it("releases read-only datasets and re-reads before the next conditional write", async () => {
  const { writer, session, doc } = setup();
  await writer.write(doc("source.ttl", ["original"]));
  const read = vi.spyOn(writer, "read");
  await session.read("source.ttl");
  session.releaseRead("source.ttl");
  await writer.write(doc("source.ttl", ["external-update"]));
  await session.write(doc("source.ttl", ["replacement"]));
  expect(read).toHaveBeenCalledTimes(2);
});

it("enforces the serialized cap after adding provenance, before any resource PUT", async () => {
  const { serialize } = await import("@jeswr/rdf-serialize");
  const { writer, session, doc, pod } = setup();
  const input = doc("capped.ttl", ["one"]);
  const bytes = new TextEncoder().encode(await serialize([...input.dataset])).length;
  await expect(session.write({ ...input, maxSerializedBytes: bytes + 1 })).rejects.toMatchObject({
    name: "DocumentTooLargeError",
  });
  expect(pod.urls()).not.toContain(writer.resolve(input.slug));
  expect(session.written).toEqual([]);
});

it("includes the Pod writer's Turtle prefix overhead in the serialized cap", async () => {
  const { serialize } = await import("@jeswr/rdf-serialize");
  const { writer, session, doc, pod } = setup();
  const input = doc("prefix-cap.ttl", ["one"]);
  await session.write(input);
  const stored = [...pod.dataset(writer.resolve(input.slug))];
  const plainBytes = new TextEncoder().encode(await serialize(stored)).length;
  const wireBytes = new TextEncoder().encode(
    await serialize(stored, { prefixes: { ...VOCAB_PREFIXES } }),
  ).length;
  expect(wireBytes).toBeGreaterThan(plainBytes);
  const write = vi.spyOn(writer, "write");
  await expect(session.write({ ...input, maxSerializedBytes: plainBytes })).rejects.toMatchObject({
    name: "DocumentTooLargeError",
  });
  expect(write).not.toHaveBeenCalled();
});

it("retains the requested serialized cap when vocabulary mapping rebuilds the document", async () => {
  const { session, doc, writer } = setup((input) => ({
    slug: input.slug,
    category: input.category,
    forClass: input.forClass,
    dataset: input.dataset,
  }));
  const write = vi.spyOn(writer, "write");
  await expect(
    session.write({ ...doc("mapped-cap.ttl", ["one"]), maxSerializedBytes: 1 }),
  ).rejects.toMatchObject({ name: "DocumentTooLargeError" });
  expect(write).not.toHaveBeenCalled();
});

// "Added 5 items" used to greet one played song: every artist, album and date was counted too, and
// a file whose records were all there already was "added" again.
describe("what a person would count", () => {
  const again = (first: ReturnType<typeof setup>) => {
    const session = createImportSession(first.writer, "accounting", "urn:synthetic:export", {});
    sessions.push(session);
    return session;
  };
  /** A document of songs, whose first one can have another name. */
  const songs = ({ doc, writer }: ReturnType<typeof setup>, ids: string[], renamed?: string) => {
    const input = doc("songs.ttl", ids);
    // Something the songs refer to, which nobody added on purpose.
    new DataCollection(`${writer.resolve("songs.ttl")}#album`, input.dataset, DataFactory).mark();
    if (renamed)
      new MusicRecording(
        `${writer.resolve("songs.ttl")}#${ids[0]}`,
        input.dataset,
        DataFactory,
      ).name = renamed;
    return input;
  };

  it("is what is new, changed or known, not what they refer to", async () => {
    const first = setup();
    await first.session.write(songs(first, ["a", "b"]));
    expect(first.session.records()).toEqual({ added: 2, updated: 0, unchanged: 0 });
    expect(first.session.state({}).counts.items).toBe(3);
    await first.session.finish();
    const second = again(first);
    await second.write(songs(first, ["a", "b", "c"], "Another name"));
    expect(second.records()).toEqual({ added: 1, updated: 1, unchanged: 1 });
  });

  it("counts a record once however often a run writes it, and never one it deleted", async () => {
    const first = setup();
    await first.session.write(first.doc("songs.ttl", ["a"], "merge"));
    await first.session.write(first.doc("songs.ttl", ["a", "b"], "merge"));
    await first.session.write(first.doc("songs.ttl", ["a", "b"]));
    await first.session.write(first.doc("gone.ttl", ["c"]));
    expect(first.session.records().added).toBe(3);
    await first.session.remove("gone.ttl");
    expect(first.session.records()).toEqual({ added: 2, updated: 0, unchanged: 0 });
  });

  // An archive with a GPX and a FIT of one run changes the run and changes it back.
  it("compares what was stored before the run with what is there after it", async () => {
    const first = setup();
    await first.session.write(songs(first, ["a", "b"]));
    await first.session.finish();
    const second = again(first);
    await second.write(songs(first, ["a", "b"], "Another name"));
    expect(second.records()).toEqual({ added: 0, updated: 1, unchanged: 1 });
    await second.write(songs(first, ["a", "b", "c"]));
    expect(second.records()).toEqual({ added: 1, updated: 0, unchanged: 2 });
    await second.write(songs(first, ["b", "a", "c"], "Another name"));
    expect(second.records()).toEqual({ added: 1, updated: 1, unchanged: 1 });
  });

  it("is untouched by links to nameless things, which every read names afresh", async () => {
    const first = setup();
    const { namedNode, quad, blankNode } = DataFactory;
    const linked = (count: number) => {
      const input = songs(first, ["a"]);
      const song = namedNode(`${first.writer.resolve("songs.ttl")}#a`);
      for (let i = 0; i < count; i++)
        input.dataset.add(quad(song, namedNode("https://schema.org/about"), blankNode()));
      return input;
    };
    await first.session.write(linked(1));
    await first.session.finish();
    const second = again(first);
    await second.write(linked(1));
    expect(second.records().unchanged).toBe(1);
    await second.finish();
    const third = again(first);
    await third.write(linked(2));
    expect(third.records().updated).toBe(1);
  });
});

it("takes superseded records out of the document that a merge adds to", async () => {
  const { session, doc, pod, writer } = setup();
  await session.write(doc("songs.ttl", ["a", "b"]));
  const url = writer.resolve("songs.ttl");
  await session.write({ ...doc("songs.ttl", ["c"], "merge"), superseded: [`${url}#a`] });
  const stored = new Set([...pod.dataset(url)].map(({ subject }) => subject.value));
  expect(["a", "b", "c"].map((id) => stored.has(`${url}#${id}`))).toEqual([false, true, true]);
});

it("asks about a list in several documents once, and only where records would go", async () => {
  const onReplace = vi.fn(async () => "replace" as const);
  const { session, doc } = setup(undefined, { onReplace });
  const stored = doc("songs.ttl", ["a", "b"]).dataset;
  await session.pages.settle(doc("songs.ttl", ["a", "b", "c"]), stored, ["songs.ttl"]);
  expect(onReplace).not.toHaveBeenCalled();
  await session.pages.settle(doc("songs.ttl", ["c"]), stored, ["songs.ttl"]);
  expect(onReplace).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ items: 2, stored: 2, incoming: 1 }),
  );
  await session.finish();
  // A host that does not want to be asked is not.
  const silent = setup();
  await silent.session.pages.settle(silent.doc("songs.ttl", []), stored, ["songs.ttl"]);
});

describe("documents written side by side", () => {
  /** A pod that holds two lists, and a second run that brings each with fewer records. */
  async function shorter(answer: "keep" | "replace") {
    const first = setup();
    for (const slug of ["a.ttl", "b.ttl"]) await first.session.write(first.doc(slug, ["1", "2"]));
    await first.session.finish();
    let open = 0;
    const onReplace = vi.fn(async () => {
      expect(++open).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open--;
      return answer;
    });
    const second = setup(undefined, { onReplace }, first.pod);
    await Promise.all(
      ["a.ttl", "b.ttl"].map((slug) => second.session.write(second.doc(slug, ["1"]))),
    );
    return { onReplace, second };
  }

  it("ask about lost records one at a time", async () => {
    const { onReplace } = await shorter("replace");
    expect(onReplace).toHaveBeenCalledTimes(2);
  });

  it("do not ask again once the answer was to keep everything", async () => {
    const { onReplace, second } = await shorter("keep");
    expect(onReplace).toHaveBeenCalledTimes(1);
    for (const slug of ["a.ttl", "b.ttl"]) {
      const url = second.writer.resolve(slug);
      const stored = new Set([...second.pod.dataset(url)].map(({ subject }) => subject.value));
      expect(stored.has(`${url}#2`)).toBe(true);
    }
  });
});

describe("a second pass over a document", () => {
  it("sends nothing when this run has already stored exactly that", async () => {
    const first = setup();
    await first.session.write(first.doc("songs.ttl", ["a", "b"], "merge"));
    const sent = first.pod.putCount;
    const result = await first.session.write(first.doc("songs.ttl", ["a", "b"]));
    expect(first.pod.putCount).toBe(sent);
    expect(result).toMatchObject({ url: first.writer.resolve("songs.ttl"), category: "media" });
    expect(first.session.written).toHaveLength(1);
    // Anything less, more or different is sent.
    await first.session.write(first.doc("songs.ttl", ["a"]));
    expect(first.pod.putCount).toBe(sent + 1);
    await first.session.write(first.doc("songs.ttl", ["b"]));
    expect(first.pod.putCount).toBe(sent + 2);
  });

  it("is sent by a later run, and over somebody else's change", async () => {
    const first = setup();
    await first.session.write(first.doc("songs.ttl", ["a"]));
    const url = first.writer.resolve("songs.ttl");
    const stored = first.pod.get(url) as string;
    await first.pod.fetch(url, { method: "PUT", body: stored.replace("Synthetic a", "Edited") });
    const sent = first.pod.putCount;
    await first.session.write(first.doc("songs.ttl", ["a"]));
    expect(first.pod.putCount).toBe(sent + 1);
    await first.session.finish();
    const second = createImportSession(first.writer, "accounting", "urn:synthetic:export", {});
    sessions.push(second);
    const before = first.pod.putCount;
    await second.write(first.doc("songs.ttl", ["a"]));
    expect(first.pod.putCount).toBe(before + 1);
  });
});
