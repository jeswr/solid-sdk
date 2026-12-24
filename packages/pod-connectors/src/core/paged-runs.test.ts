// AUTHORED-BY Claude Opus 5.6
/** Long lists in a pod, through the real runner: nothing twice, nothing lost, one question. */
import { describe, expect, it, vi } from "vitest";
import { ARCHIVE_SAMPLES, zipOf } from "../../test/export-samples.js";
import { fileAdapterById } from "../file-adapters.js";
import { type FileImportAdapter, runFileImport } from "./file-import.js";
import type { ReplacementLoss } from "./stored-records.js";
import {
  createMemoryPod,
  type MemoryPod,
  memoryFile,
  streamedBytesFile,
  TEST_POD_ROOT,
  testPodWriter,
} from "./testing.js";
import { SCHEMA } from "./vocab.js";

// Lists of several megabytes, on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type Ask = (loss: ReplacementLoss) => Promise<"keep" | "replace">;
const never: Ask = async () => {
  throw new Error("Nothing should be asked here.");
};
/** One import, with the requests it made for the connector's own documents. */
async function add(
  id: string,
  pod: MemoryPod,
  content: string | Uint8Array,
  { onReplace = never, fetch = pod.fetch }: { onReplace?: Ask; fetch?: typeof pod.fetch } = {},
) {
  const requests: string[] = [];
  const root = `${TEST_POD_ROOT}integrations/${id}/`;
  const report = await runFileImport({
    adapter: fileAdapterById(id) as FileImportAdapter,
    file:
      typeof content === "string"
        ? memoryFile("export", content)
        : streamedBytesFile("t.zip", content, 65536),
    podWriter: testPodWriter(
      {
        ...pod,
        fetch: (input, init) => {
          const url = String(input instanceof Request ? input.url : input);
          if (url.startsWith(root) && !url.endsWith("_provenance.ttl"))
            requests.push(`${init?.method ?? "GET"} ${url.slice(root.length)}`);
          return fetch(input, init);
        },
      },
      id,
    ),
    onReplace,
  });
  return { report, requests };
}
/** Names of the records on each page of a list. Read in one pass, because they are many. */
function pages(pod: MemoryPod, list: string) {
  const found: Record<string, string[]> = {};
  for (const url of pod.urls())
    if (url.startsWith(`${TEST_POD_ROOT}integrations/${list}`))
      found[url.slice(url.lastIndexOf("/") + 1)] = [...pod.dataset(url)]
        .filter(
          ({ subject, predicate }) =>
            subject.value.startsWith(`${url}#`) && predicate.value === `${SCHEMA}name`,
        )
        .map(({ object }) => object.value);
  return found;
}

describe("ChatGPT", () => {
  const inPod = "chatgpt/documents/chatgpt-conversations";
  const conversation = (id: string, ...parts: string[]) => ({
    id,
    title: id,
    create_time: 1_780_000_000,
    mapping: { a: { message: { author: { role: "user" }, content: { parts } } } },
  });
  const first = [
    conversation("small", "Hello"),
    conversation("long", ...Array(3).fill("日".repeat(200_000))),
  ];
  const later = [...first, conversation("new", "Hi"), conversation("newer", "Hi again")];
  const expected = {
    "chatgpt-conversations.ttl": ["small"],
    "chatgpt-conversations-page-2.ttl": ["long"],
    "chatgpt-conversations-page-3.ttl": ["new", "newer"],
  };

  // The next export stored "long", "new" and "newer" again on page one, and again after that.
  it("stores a long conversation once, however little is on the page before it", async () => {
    const pod = createMemoryPod();
    const { requests } = await add("chatgpt", pod, JSON.stringify(first));
    // The look at the folder is the only request that a list in pages adds.
    expect(requests).toEqual([
      "GET documents/",
      "GET documents/chatgpt-conversations.ttl",
      "PUT documents/chatgpt-conversations.ttl",
      "GET documents/chatgpt-conversations-page-2.ttl",
      "PUT documents/chatgpt-conversations-page-2.ttl",
    ]);
    await add("chatgpt", pod, JSON.stringify(later));
    expect(pages(pod, inPod)).toEqual(expected);
    const { report } = await add("chatgpt", pod, JSON.stringify(later));
    expect(report.records).toEqual({ added: 0, updated: 0, unchanged: 4 });
    expect(pages(pod, inPod)).toEqual(expected);
  });

  it("stores nothing twice when the answer to a write is lost and the person tries again", async () => {
    const pod = createMemoryPod();
    const lost: typeof pod.fetch = async (input, init) => {
      const response = await pod.fetch(input, init);
      if (init?.method === "PUT" && String(input).includes("-page-2")) throw new Error("offline");
      return response;
    };
    await expect(add("chatgpt", pod, JSON.stringify(first), { fetch: lost })).rejects.toThrow();
    const { report } = await add("chatgpt", pod, JSON.stringify(later));
    expect(report.records).toEqual({ added: 2, updated: 0, unchanged: 2 });
    expect(pages(pod, inPod)).toEqual(expected);
  });

  it("refuses to write over a page that another device has just added", async () => {
    const pod = createMemoryPod();
    await add("chatgpt", pod, JSON.stringify(first.slice(0, 1)));
    // The other device adds its page between this one's look at the folder and its write.
    const slow: typeof pod.fetch = async (input, init) => {
      if (init?.method === "PUT" && String(input).includes("-page-2")) {
        const copy = pod.get(`${TEST_POD_ROOT}integrations/${inPod}.ttl`) as string;
        await pod.fetch(String(input), { method: "PUT", body: copy });
      }
      return pod.fetch(input, init);
    };
    await expect(add("chatgpt", pod, JSON.stringify(later), { fetch: slow })).rejects.toThrow(
      "412",
    );
    const { report } = await add("chatgpt", pod, JSON.stringify(later));
    expect(report.records).toMatchObject({ added: 3 });
    expect(Object.values(pages(pod, inPod)).flat().sort()).toEqual([
      "long",
      "new",
      "newer",
      "small",
    ]);
  });

  /** Page two again as an earlier version left it: "long" is on both pages, with a note on one. */
  async function doubled() {
    const pod = createMemoryPod();
    await add("chatgpt", pod, JSON.stringify(first));
    const [one, two] = ["", "-page-2"].map(
      (page) => `${TEST_POD_ROOT}integrations/${inPod}${page}.ttl`,
    ) as [string, string];
    const body = (pod.get(two) as string).replaceAll("-page-2.ttl", ".ttl");
    const note = `${[...pod.dataset(two)].find(({ subject }) => subject.value.includes("#"))?.subject.value}`;
    await pod.fetch(one, { method: "PUT", body: `${pod.get(one)}\n${body}` });
    await pod.fetch(two, {
      method: "PUT",
      body: `${pod.get(two)}\n<${note}> <http://schema.org/comment> "Mine" .`,
    });
    return { pod, one, two };
  }

  it("heals a list that already has a conversation twice, and keeps the note on it", async () => {
    const { pod, one } = await doubled();
    const { report } = await add("chatgpt", pod, JSON.stringify(first));
    expect(report.records).toMatchObject({ added: 0 });
    expect(pages(pod, inPod)).toEqual({
      "chatgpt-conversations.ttl": ["small", "long"],
      "chatgpt-conversations-page-2.ttl": [],
    });
    expect(pod.get(one)).toContain('"Mine"');
    const again = await add("chatgpt", pod, JSON.stringify(first));
    expect(again.report.records).toEqual({ added: 0, updated: 0, unchanged: 2 });
    expect(pod.get(one)).toContain('"Mine"');
  });

  it("removes no copy where the pod sends no ETag", async () => {
    const { pod } = await doubled();
    const bare: typeof pod.fetch = async (input, init) => {
      const response = await pod.fetch(input, init);
      const headers = new Headers(response.headers);
      headers.delete("etag");
      return new Response(response.body, { status: response.status, headers });
    };
    const before = pages(pod, inPod);
    const { requests } = await add("chatgpt", pod, JSON.stringify(first), { fetch: bare });
    expect(requests).not.toContain("PUT documents/chatgpt-conversations-page-2.ttl");
    expect(pages(pod, inPod)).toEqual(before);
  });
});

describe("Netflix", () => {
  const inPod = "netflix/media/viewing-history";
  const rows = (from: number, to: number) =>
    `Title,Date\n${Array.from({ length: to - from }, (_, i) => `"Film ${from + i} ${"x".repeat(3000)}",13/02/2021`).join("\n")}\n`;
  /** Every title once. */
  const expectOnce = (pod: MemoryPod, count: number) => {
    const names = Object.values(pages(pod, inPod)).flat();
    expect(names).toHaveLength(count);
    expect(new Set(names).size).toBe(count);
  };

  it("adds to a longer history that the version before pages stored in one document", async () => {
    const pod = createMemoryPod();
    const { importFile, ...rest } = fileAdapterById("netflix") as FileImportAdapter;
    await runFileImport({
      adapter: { ...rest, paged: false, importFile },
      file: memoryFile("export", rows(0, 600)),
      podWriter: testPodWriter(pod, "netflix"),
    });
    expect(Object.keys(pages(pod, inPod))).toEqual(["viewing-history.ttl"]);
    const { requests } = await add("netflix", pod, rows(0, 610));
    expect(requests.slice(0, 2)).toEqual(["GET media/", "GET media/viewing-history.ttl"]);
    expect(pages(pod, inPod)["viewing-history-page-2.ttl"]).toHaveLength(10);
    expectOnce(pod, 610);
  });

  it("stores nothing twice after most of page one has gone", async () => {
    const pod = createMemoryPod();
    await add("netflix", pod, rows(0, 1200));
    const before = pages(pod, inPod);
    const first = before["viewing-history.ttl"] as string[];
    const url = `${TEST_POD_ROOT}integrations/${inPod}.ttl`;
    await pod.fetch(url, { method: "PUT", body: "" });
    await add("netflix", pod, rows(1100, 1200));
    expectOnce(pod, 1200 - first.length);
  });

  it("stores nothing twice when a page is missing", async () => {
    const pod = createMemoryPod();
    await add("netflix", pod, rows(0, 1200));
    expect(Object.keys(pages(pod, inPod)).length).toBeGreaterThan(2);
    const url = `${TEST_POD_ROOT}integrations/${inPod}-page-2.ttl`;
    await pod.fetch(url, { method: "DELETE" });
    await add("netflix", pod, rows(0, 1200));
    expectOnce(pod, 1200);
  });
});

describe("Google Takeout", () => {
  const watched = (from: number, to: number) =>
    zipOf({
      "Takeout/YouTube and YouTube Music/history/watch-history.json": JSON.stringify(
        Array.from({ length: to - from }, (_, i) => ({
          header: "YouTube",
          title: `Watched ${from + i} ${"x".repeat(3000)}`,
          titleUrl: `https://www.youtube.com/watch?v=${from + i}`,
          time: new Date(Date.UTC(2026, 0, 1) + (from + i) * 60_000).toISOString(),
        })),
      ),
    });
  const count = (pod: MemoryPod) =>
    Object.entries(pages(pod, "google-takeout/media/")).map(([, { length }]) => length);

  // It asked about each page, with the numbers of that page alone.
  it("asks once about a list, with all it would lose, and does what the answer says", {
    timeout: 30_000,
  }, async () => {
    const pod = createMemoryPod();
    await add("google-takeout", pod, watched(0, 1200));
    const stored = count(pod);
    expect(stored.length).toBeGreaterThan(2);
    const keep = vi.fn<Ask>(async () => "keep");
    await add("google-takeout", pod, watched(2, 3), { onReplace: keep });
    expect(keep).toHaveBeenCalledOnce();
    expect(keep.mock.calls[0]?.[0]).toMatchObject({ items: 1199, stored: 1200, incoming: 1 });
    expect(keep.mock.calls[0]?.[0].names).toHaveLength(3);
    expect(count(pod)).toEqual(stored);

    const replace = vi.fn<Ask>(async () => "replace");
    await add("google-takeout", pod, watched(2, 3), { onReplace: replace });
    expect(replace).toHaveBeenCalledOnce();
    expect(count(pod).reduce((sum, one) => sum + one)).toBe(1);
  });
});

// The first file of the archive changes the activity and the second changes it back.
it("says that nothing changed when an archive with two files of one run is added again", async () => {
  const pod = createMemoryPod();
  const { content } = ARCHIVE_SAMPLES.at(-1) as (typeof ARCHIVE_SAMPLES)[number];
  const archive = content as Uint8Array;
  await add("activity-files", pod, archive);
  const { report } = await add("activity-files", pod, archive);
  expect(report.records).toEqual({ added: 0, updated: 0, unchanged: 1 });
});
