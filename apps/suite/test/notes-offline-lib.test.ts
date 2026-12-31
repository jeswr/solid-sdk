// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHECK_COPIES, NoteCaptureUncertainError } from "../src/apps/notes/lib/model/errors";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import {
  drainCaptureQueue,
  enqueueCapture,
  isQueuedNote,
  listQueuedCaptures,
  PICTURE_TRIES,
  type QueuedCapture,
  queuedCaptureNote,
  removeQueuedCapture,
} from "../src/apps/notes/lib/offline/capture-queue";
import {
  CAPTURE_QUEUE_PREFIX,
  countQueuedNotesFor,
  discardQueuedCapturesFor,
} from "../src/apps/notes/lib/offline/keys";
import {
  isNetworkFailure,
  markUnreachable,
  NOTES_SNAPSHOT_LIMIT,
  type NotesSnapshot,
  notesOnDevice,
  notesSnapshotKey,
  PodUnreachableError,
  purgeStaleNotesSnapshots,
  readNotesSnapshot,
  selectSnapshotNotes,
  writeNotesSnapshot,
} from "../src/apps/notes/lib/offline/snapshot";
import { clearCopiedKeys } from "../src/lib/session/device-storage";

const POD = "https://notes.example/";
const WEBID = `${POD}profile/card#me`;
const account = { webId: WEBID, podRoot: POD };
const note = (index: number, extra: Partial<StoredNote> = {}): StoredNote => ({
  url: `${POD}notes/n${index}.ttl`,
  title: `Note ${index}`,
  body: `<p>Body ${index}</p>`,
  labels: [],
  format: "text/html",
  location: "active",
  modified: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
  revisions: [
    { id: "r", body: "<p>old</p>", format: "text/html", generatedAt: "2026-01-01T00:00:00Z" },
  ],
  etag: `"e${index}"`,
  localGeneration: index,
  ...extra,
});

class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}
const localStorage = new MemoryStorage();
beforeEach(() => localStorage.clear());

describe("notes snapshot", () => {
  it("keeps the 500 most recent notes without history, newest first", () => {
    const notes = Array.from({ length: NOTES_SNAPSHOT_LIMIT + 5 }, (_, index) => note(index));
    const kept = selectSnapshotNotes(notes);
    expect(kept).toHaveLength(NOTES_SNAPSHOT_LIMIT);
    expect(kept[0]?.url).toBe(`${POD}notes/n504.ttl`);
    expect(kept.at(-1)?.url).toBe(`${POD}notes/n5.ttl`);
    expect(kept[0]?.revisions).toEqual([]);
    expect(kept[0]).not.toHaveProperty("localGeneration");
  });

  it("orders by modified, then created, and drops older notes past the byte budget", () => {
    const created = note(1, { modified: undefined, created: "2026-03-01T00:00:00Z" });
    const undated = note(2, { modified: undefined });
    const newest = note(3, { modified: "2026-04-01T00:00:00Z" });
    const kept = selectSnapshotNotes([undated, created, newest]);
    expect(kept.map((item) => item.url)).toEqual([newest.url, created.url, undated.url]);
    const size = JSON.stringify({ ...newest, localGeneration: undefined, revisions: [] }).length;
    expect(selectSnapshotNotes([undated, created, newest], size + 10)).toHaveLength(1);
  });

  it("writes and reads a copy for one account and pod only", () => {
    const now = new Date("2026-12-10T08:00:00Z");
    expect(writeNotesSnapshot(localStorage, account, [note(1)], now)).toBe(true);
    const read = readNotesSnapshot(localStorage, account);
    expect(read?.savedAt).toBe(now.toISOString());
    expect(read?.notes.map((item) => item.url)).toEqual([note(1).url]);
    expect(
      readNotesSnapshot(localStorage, { webId: WEBID, podRoot: "https://other.example/" }),
    ).toBeUndefined();
    expect(
      readNotesSnapshot(localStorage, { webId: "https://x.example/#me", podRoot: POD }),
    ).toBeUndefined();
    expect(readNotesSnapshot(undefined, account)).toBeUndefined();
  });

  it("adds the older notes this device read before, and counts those it has not", () => {
    const notes = Array.from({ length: NOTES_SNAPSHOT_LIMIT + 5 }, (_, index) => note(index));
    writeNotesSnapshot(localStorage, account, notes, new Date());
    const read = readNotesSnapshot(localStorage, account) as NotesSnapshot;
    expect(read.total).toBe(NOTES_SNAPSHOT_LIMIT + 5);
    expect(notesOnDevice(read, []).missing).toBe(5);
    // A note in both is shown as the newer copy has it.
    const shown = notesOnDevice(read, [
      { note: note(3) },
      { note: note(9, { title: "Older words" }) },
    ]);
    expect(shown.missing).toBe(4);
    expect(shown.notes).toHaveLength(NOTES_SNAPSHOT_LIMIT + 1);
    expect(shown.notes.map((item) => item.title)).not.toContain("Older words");
    // Written by a version that did not count.
    const key = notesSnapshotKey(WEBID, POD);
    const { total: _total, ...earlier } = JSON.parse(localStorage.getItem(key) as string);
    localStorage.setItem(key, JSON.stringify(earlier));
    expect(readNotesSnapshot(localStorage, account)?.total).toBe(NOTES_SNAPSHOT_LIMIT);
  });

  it("ignores missing, corrupt, mismatched and foreign stored copies", () => {
    const key = notesSnapshotKey(WEBID, POD);
    expect(readNotesSnapshot(localStorage, account)).toBeUndefined();
    localStorage.setItem(key, "{not json");
    expect(readNotesSnapshot(localStorage, account)).toBeUndefined();
    localStorage.setItem(key, JSON.stringify({ version: 2 }));
    expect(readNotesSnapshot(localStorage, account)).toBeUndefined();
    const envelope = { version: 1, webId: WEBID, podRoot: POD, savedAt: "x", notes: [] };
    localStorage.setItem(key, JSON.stringify({ ...envelope, webId: "https://x.example/#me" }));
    expect(readNotesSnapshot(localStorage, account)).toBeUndefined();
    localStorage.setItem(key, JSON.stringify({ ...envelope, podRoot: "https://x.example/" }));
    expect(readNotesSnapshot(localStorage, account)).toBeUndefined();
    const { localGeneration: _g, ...foreign } = note(1, { url: "https://evil.example/n.ttl" });
    const { localGeneration: _h, ...own } = note(2);
    localStorage.setItem(key, JSON.stringify({ ...envelope, notes: [foreign, own] }));
    expect(readNotesSnapshot(localStorage, account)?.notes.map((item) => item.url)).toEqual([
      own.url,
    ]);
  });

  it("removes a stale copy when storage is full and reports unavailable storage", () => {
    const key = notesSnapshotKey(WEBID, POD);
    localStorage.setItem(key, "old");
    const full = {
      setItem: vi.fn(() => {
        throw new DOMException("full", "QuotaExceededError");
      }),
      removeItem: vi.fn((name: string) => localStorage.removeItem(name)),
      getItem: vi.fn(),
    };
    expect(writeNotesSnapshot(full, account, [note(1)], new Date())).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
    const broken = {
      ...full,
      removeItem: vi.fn(() => {
        throw new Error("blocked");
      }),
    };
    expect(writeNotesSnapshot(broken, account, [note(1)], new Date())).toBe(false);
    expect(writeNotesSnapshot(undefined, account, [note(1)], new Date())).toBe(false);
  });

  it("purges copies of accounts that are no longer signed in", () => {
    const other = "https://other.example/profile/card#me";
    writeNotesSnapshot(localStorage, account, [note(1)], new Date());
    writeNotesSnapshot(localStorage, { webId: other, podRoot: POD }, [note(1)], new Date());
    localStorage.setItem("unrelated", "1");
    purgeStaleNotesSnapshots(localStorage, [WEBID]);
    expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).not.toBeNull();
    expect(localStorage.getItem(notesSnapshotKey(other, POD))).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("1");
    purgeStaleNotesSnapshots(undefined, []);
    const throwing = {
      length: 1,
      key: () => {
        throw new Error("blocked");
      },
      removeItem: vi.fn(),
    };
    expect(() => purgeStaleNotesSnapshots(throwing, [])).not.toThrow();
  });

  it("falls back only when the pod could not be reached", async () => {
    const lost = new PodUnreachableError(new TypeError("Failed to fetch"));
    const network = new RdfFetchError("Network error", { cause: lost });
    expect(isNetworkFailure(network)).toBe(true);
    expect(isNetworkFailure(lost)).toBe(true);
    // Shape only: a connection state never turns another failure into "unreachable".
    expect(isNetworkFailure(new Error("anything"))).toBe(false);
    expect(isNetworkFailure(new RdfFetchError("HTTP 403", { status: 403 }))).toBe(false);
    expect(isNetworkFailure(new RdfFetchError("limit", { code: "PARSE_LIMIT", cause: lost }))).toBe(
      false,
    );
    expect(isNetworkFailure(new RdfFetchError("session", { cause: new Error("x") }))).toBe(false);
    // A TypeError that fetch itself did not raise (a bug, a bad argument) is not a lost answer.
    expect(isNetworkFailure(new TypeError("Failed to fetch"))).toBe(false);
    expect(isNetworkFailure(new RdfFetchError("bug", { cause: new TypeError("undefined") }))).toBe(
      false,
    );
    expect(isNetworkFailure(new Error("Failed"))).toBe(false);
    expect(lost.cause).toBeInstanceOf(TypeError);
    expect(lost).toBeInstanceOf(TypeError);
  });

  it("marks only the TypeErrors fetch rejects with", async () => {
    const failing = markUnreachable(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(failing("https://x.example/")).rejects.toBeInstanceOf(PodUnreachableError);
    const marked = new PodUnreachableError(new TypeError("inner"));
    await expect(
      markUnreachable(async () => {
        throw marked;
      })("https://x.example/"),
    ).rejects.toBe(marked);
    const session = new Error("Account session is unavailable");
    await expect(
      markUnreachable(async () => {
        throw session;
      })("https://x.example/"),
    ).rejects.toBe(session);
    const ok = new Response("ok");
    await expect(markUnreachable(async () => ok)("https://x.example/")).resolves.toBe(ok);
  });
});

describe("capture queue", () => {
  const capture = (id: string, queuedAt: string, title = "Idea") => ({
    id,
    webId: WEBID,
    input: { title, body: "<p>Text</p>", labels: ["Ideas"] },
    pinned: false,
    colour: "default" as const,
    queuedAt,
    podRoot: POD,
  });

  it("keeps captures per account in the order they were made", () => {
    enqueueCapture(localStorage, capture("bbbbbbbb-2", "2026-12-10T08:00:01Z"));
    enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:01Z"));
    enqueueCapture(localStorage, capture("cccccccc-0", "2026-12-10T08:00:00Z"));
    enqueueCapture(localStorage, { ...capture("dddddddd-0", "2026-12-10T07:00:00Z"), webId: "x" });
    expect(listQueuedCaptures(localStorage, WEBID).map((entry) => entry.id)).toEqual([
      "cccccccc-0",
      "aaaaaaaa-1",
      "bbbbbbbb-2",
    ]);
    expect(() => enqueueCapture(localStorage, capture("bad id!", "2026"))).toThrow();
  });

  it("never sends corrupt, mismatched or misfiled entries", () => {
    const prefix = `suite.notes.capture-queue.v1\u0000${WEBID}\u0000`;
    localStorage.setItem(`${prefix}corrupt`, "{");
    localStorage.setItem(`${prefix}invalid`, JSON.stringify({ version: 1 }));
    const entry = { ...capture("eeeeeeee-1", "2026"), version: 1 };
    localStorage.setItem(`${prefix}misfiled`, JSON.stringify(entry));
    localStorage.setItem(
      `${prefix}ffffffff-1`,
      JSON.stringify({ ...entry, id: "ffffffff-1", webId: "x" }),
    );
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
    const blocked = {
      length: 1,
      key: () => {
        throw new Error("blocked");
      },
      getItem: vi.fn(),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    expect(listQueuedCaptures(blocked, WEBID)).toEqual([]);
  });

  // An account keeps its id when its storage changes: its notes were sent to whichever was open.
  it("sends a note to the storage it was written for and to no other", async () => {
    const { podRoot: _here, ...unknown } = capture("cccccccc-3", "2026-12-10T08:00:02Z", "Unknown");
    enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Here"));
    enqueueCapture(localStorage, {
      ...capture("bbbbbbbb-2", "2026-12-10T08:00:01Z", "There"),
      podRoot: "https://elsewhere.example/",
    });
    // Queued by a release that did not record the storage.
    enqueueCapture(localStorage, unknown);
    const sent: string[] = [];
    const drain = (podRoot: string) =>
      drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot,
        create: async (entry) => sent.push(entry.input.title),
        unreachable: () => false,
        retryFailed: true,
      });
    await drain(POD);
    expect(sent).toEqual(["Here"]);
    expect(listQueuedCaptures(localStorage, WEBID).map((entry) => entry.input.title)).toEqual([
      "There",
      "Unknown",
    ]);
    // Signing out still counts all of them.
    expect(countQueuedNotesFor(WEBID, localStorage)).toEqual({ notes: 2, changes: 0 });
    await drain("https://elsewhere.example/");
    expect(sent).toEqual(["Here", "There"]);
  });

  it("keeps the queued words for review when two copies changed", async () => {
    const entry = enqueueCapture(
      localStorage,
      capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Plan"),
    );
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create: async () => {
          throw new NoteCaptureUncertainError();
        },
        unreachable: isNetworkFailure,
      }),
    ).toEqual({ created: 0, failed: 1, stopped: false });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([{ ...entry, error: CHECK_COPIES }]);
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        retryFailed: true,
        create: async () => {
          throw new NoteCaptureUncertainError({ cause: { status: 403 } });
        },
        unreachable: isNetworkFailure,
      }),
    ).toEqual({ created: 0, failed: 1, stopped: false });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([
      { ...entry, error: `You don't have access. ${CHECK_COPIES}` },
    ]);
  });

  it("keeps a refused capture and says why until it can be saved", async () => {
    const entry = enqueueCapture(
      localStorage,
      capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Plan"),
    );
    const create = vi.fn().mockRejectedValueOnce(new RdfFetchError("Refused", { status: 403 }));
    const options = {
      storage: localStorage,
      webId: WEBID,
      podRoot: POD,
      create,
      unreachable: isNetworkFailure,
    };
    expect(await drainCaptureQueue(options)).toEqual({ created: 0, failed: 1, stopped: false });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([
      { ...entry, error: "You don't have access." },
    ]);
    expect(await drainCaptureQueue({ ...options, retryFailed: true })).toEqual({
      created: 1,
      failed: 0,
      stopped: false,
    });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
  });

  it("drains in order, stops when unreachable and marks other failures", async () => {
    const first = enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "A"));
    enqueueCapture(localStorage, capture("bbbbbbbb-2", "2026-12-10T08:00:01Z", "B"));
    enqueueCapture(localStorage, capture("cccccccc-3", "2026-12-10T08:00:02Z", "C"));
    const unreachable = (error: unknown) => error === "offline";
    const created: string[] = [];
    const create = vi.fn(async (entry: QueuedCapture) => {
      if (entry.input.title === "B") throw new Error("refused");
      if (entry.input.title === "C" && created.length < 2) {
        created.push("C?");
        throw "offline";
      }
      created.push(entry.input.title);
    });
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable,
      }),
    ).toEqual({ created: 1, failed: 1, stopped: true });
    const left = listQueuedCaptures(localStorage, WEBID);
    expect(left.map((entry) => [entry.input.title, entry.error])).toEqual([
      ["B", "This note couldn't be added to your pod."],
      ["C", undefined],
    ]);
    expect(left).not.toContainEqual(first);
    // A failed capture waits for the person, unless they ask to retry it.
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable,
      }),
    ).toEqual({ created: 1, failed: 0, stopped: false });
    create.mockImplementation(async () => {});
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable,
        retryFailed: true,
      }),
    ).toEqual({ created: 1, failed: 0, stopped: false });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
  });

  it("keeps a capture waiting however long the pod gives no answer, and sends it on recovery", async () => {
    enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Stuck"));
    enqueueCapture(localStorage, capture("bbbbbbbb-2", "2026-12-10T08:00:01Z", "Next"));
    let reachable = false;
    const create = vi.fn(async () => {
      if (!reachable) throw "offline";
    });
    const drain = (retryFailed = false) =>
      drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable: (error) => error === "offline",
        retryFailed,
      });
    // An outage stops every capture alike: none is ever marked failed for it.
    for (let attempt = 0; attempt < 20; attempt++)
      expect(await drain()).toEqual({ created: 0, failed: 0, stopped: true });
    expect(listQueuedCaptures(localStorage, WEBID).map((entry) => entry.error)).toEqual([
      undefined,
      undefined,
    ]);
    // An automatic drain (no retry asked for) sends both once the pod answers.
    reachable = true;
    expect(await drain()).toEqual({ created: 2, failed: 0, stopped: false });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
  });

  // A proxy that cuts off a picture it finds too large looks just like a pod that is gone.
  it("goes past a note whose picture never arrives, and in the end leaves it to the person", async () => {
    const picture = { id: "p", alt: "" };
    enqueueCapture(localStorage, {
      ...capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Photo"),
      pictures: [picture],
    });
    let answers = false;
    const create = vi.fn(async (entry: QueuedCapture) => {
      if (entry.pictures || !answers) throw "offline";
    });
    const drain = (retryFailed = false) =>
      drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable: (error) => error === "offline",
        answers: async () => answers,
        retryFailed,
      });
    const add = (id: string, title: string) =>
      enqueueCapture(localStorage, capture(id, "2026-12-10T08:00:01Z", title));
    const left = () =>
      listQueuedCaptures(localStorage, WEBID).map((entry) => [
        entry.input.title,
        entry.error !== undefined,
      ]);
    add("bbbbbbbb-2", "Next");
    // While the pod answers nothing at all, it is not the picture's fault.
    for (let attempt = 0; attempt < 20; attempt++)
      expect(await drain()).toEqual({ created: 0, failed: 0, stopped: true });
    expect(create).toHaveBeenCalledTimes(20);
    answers = true;
    expect(await drain()).toEqual({ created: 1, failed: 0, stopped: true });
    expect(left()).toEqual([["Photo", false]]);
    for (let attempt = 2; attempt < PICTURE_TRIES; attempt++)
      expect(await drain()).toEqual({ created: 0, failed: 0, stopped: true });
    expect(await drain()).toEqual({ created: 0, failed: 1, stopped: false });
    expect(left()).toEqual([["Photo", true]]);
    // It is not sent again by itself, and a Retry says at once that it didn't work.
    expect(await drain()).toEqual({ created: 0, failed: 0, stopped: false });
    expect(await drain(true)).toEqual({ created: 0, failed: 1, stopped: false });
    expect(left()).toEqual([["Photo", true]]);
    // A note whose pictures the pod has waits like any other.
    localStorage.clear();
    enqueueCapture(localStorage, {
      ...capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Sent"),
      pictures: [{ ...picture, src: `${POD}notes/media/p.png` }],
    });
    add("bbbbbbbb-2", "Next");
    expect(await drain()).toEqual({ created: 0, failed: 0, stopped: true });
    expect(left()).toEqual([
      ["Sent", false],
      ["Next", false],
    ]);
  });

  it("puts a failed capture back to waiting when a retry finds the pod unreachable", async () => {
    enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "Once"));
    const create = vi.fn(async () => {
      throw new Error("refused");
    });
    const unreachable = (error: unknown) => error === "offline";
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable,
      }),
    ).toEqual({ created: 0, failed: 1, stopped: false });
    create.mockRejectedValue("offline");
    expect(
      await drainCaptureQueue({
        storage: localStorage,
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable,
        retryFailed: true,
      }),
    ).toEqual({ created: 0, failed: 0, stopped: true });
    expect(listQueuedCaptures(localStorage, WEBID)[0]?.error).toBeUndefined();
  });

  it.each([
    "saved",
    "failed",
  ])("respects a later choice of storage while earlier captures are being sent (%s)", async (outcome) => {
    const first = enqueueCapture(localStorage, capture("aaaaaaaa-1", "1", "First"));
    const second = enqueueCapture(localStorage, capture("bbbbbbbb-2", "2", "Second"));
    const other = "https://elsewhere.example/";
    const create = vi.fn(async () => {
      // A browser without tab locks can change both destinations during the first PUT.
      enqueueCapture(localStorage, { ...first, podRoot: other });
      enqueueCapture(localStorage, { ...second, podRoot: other });
      if (outcome === "failed") throw new Error("Refused");
    });
    await drainCaptureQueue({
      storage: localStorage,
      webId: WEBID,
      podRoot: POD,
      create,
      unreachable: () => false,
    });
    expect(create).toHaveBeenCalledOnce();
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([
      { ...first, podRoot: other },
      { ...second, podRoot: other },
    ]);
  });

  it("never creates a capture discarded while the drain runs", async () => {
    const first = enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:00Z", "A"));
    const second = enqueueCapture(localStorage, capture("bbbbbbbb-2", "2026-12-10T08:00:01Z", "B"));
    const created: string[] = [];
    const result = await drainCaptureQueue({
      storage: localStorage,
      webId: WEBID,
      podRoot: POD,
      create: async (entry) => {
        created.push(entry.input.title);
        // The person discards the next capture while this one is being sent.
        removeQueuedCapture(localStorage, second);
      },
      unreachable: () => false,
    });
    expect(result).toEqual({ created: 1, failed: 0, stopped: false });
    expect(created).toEqual(["A"]);
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
    // A failure for a capture discarded mid-request does not bring it back.
    enqueueCapture(localStorage, first);
    await drainCaptureQueue({
      storage: localStorage,
      webId: WEBID,
      podRoot: POD,
      create: async (entry) => {
        removeQueuedCapture(localStorage, entry);
        throw new Error("refused");
      },
      unreachable: () => false,
    });
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
    // Storage that can no longer be read never sends a capture it can't confirm is queued.
    enqueueCapture(localStorage, first);
    let reads = 0;
    const create = vi.fn();
    expect(
      await drainCaptureQueue({
        storage: {
          length: localStorage.length,
          key: (index: number) => localStorage.key(index),
          getItem: (key: string) => {
            if (++reads > 1) throw new Error("blocked");
            return localStorage.getItem(key);
          },
          setItem: vi.fn(),
          removeItem: vi.fn(),
        },
        webId: WEBID,
        podRoot: POD,
        create,
        unreachable: () => false,
      }),
    ).toEqual({ created: 0, failed: 0, stopped: false });
    expect(create).not.toHaveBeenCalled();
  });

  it("survives storage that refuses to mark or remove an entry", async () => {
    const entry = enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026"));
    const stubborn = {
      length: localStorage.length,
      key: (index: number) => localStorage.key(index),
      getItem: (key: string) => localStorage.getItem(key),
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => removeQueuedCapture(stubborn, entry)).not.toThrow();
    const result = await drainCaptureQueue({
      storage: stubborn,
      webId: WEBID,
      podRoot: POD,
      create: async () => {
        throw new Error("refused");
      },
      unreachable: () => false,
    });
    expect(result).toEqual({ created: 0, failed: 1, stopped: false });
    expect(listQueuedCaptures(localStorage, WEBID)[0]?.error).toBeUndefined();
  });

  it("shows a queued capture as a disabled card in the notes container", () => {
    const entry = enqueueCapture(localStorage, capture("aaaaaaaa-1", "2026-12-10T08:00:00Z"));
    const card = queuedCaptureNote(entry, `${POD}notes/`);
    expect(card).toMatchObject({
      url: `${POD}notes/pending-offline-aaaaaaaa-1.ttl`,
      title: "Idea",
      labels: ["Ideas"],
      location: "active",
      etag: null,
      modified: "2026-12-10T08:00:00Z",
    });
    expect(isQueuedNote(card)).toBe(true);
    expect(isQueuedNote({ ...card, etag: '"1"' })).toBe(false);
    expect(isQueuedNote(note(1))).toBe(false);
  });
});

describe("sign-out clean-up", () => {
  const queueKey = (webId: string, id: string) => `${CAPTURE_QUEUE_PREFIX}${webId}\u0000${id}`;
  const other = "https://other.example/profile/card#me";

  it("removes one account's device copies on every pod and counts or discards its captures", () => {
    localStorage.setItem(notesSnapshotKey(WEBID, POD), "{}");
    localStorage.setItem(notesSnapshotKey(WEBID, "https://second.example/"), "{}");
    localStorage.setItem(notesSnapshotKey(other, POD), "{}");
    // A WebID that merely starts with this one is another account.
    localStorage.setItem(notesSnapshotKey(`${WEBID}x`, POD), "{}");
    localStorage.setItem(queueKey(WEBID, "a"), "{}");
    localStorage.setItem(queueKey(WEBID, "b"), "{}");
    localStorage.setItem(queueKey(other, "c"), "{}");
    // The shell passes no storage: the browser's own is used.
    vi.stubGlobal("localStorage", localStorage);
    clearCopiedKeys([WEBID]);
    expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).toBeNull();
    expect(localStorage.getItem(notesSnapshotKey(WEBID, "https://second.example/"))).toBeNull();
    expect(localStorage.getItem(notesSnapshotKey(other, POD))).toBe("{}");
    expect(localStorage.getItem(notesSnapshotKey(`${WEBID}x`, POD))).toBe("{}");
    expect(countQueuedNotesFor(WEBID)).toEqual({ notes: 2, changes: 0 });
    expect(countQueuedNotesFor(other, localStorage)).toEqual({ notes: 1, changes: 0 });
    discardQueuedCapturesFor(WEBID);
    expect(countQueuedNotesFor(WEBID)).toEqual({ notes: 0, changes: 0 });
    expect(localStorage.getItem(queueKey(other, "c"))).toBe("{}");
    vi.unstubAllGlobals();
  });

  it("never throws when storage is blocked or missing", () => {
    const blocked = {
      length: 1,
      key: () => {
        throw new Error("blocked");
      },
      removeItem: vi.fn(),
    };
    expect(() => clearCopiedKeys([WEBID], blocked as unknown as Storage)).not.toThrow();
    expect(countQueuedNotesFor(WEBID, blocked)).toEqual({ notes: 0, changes: 0 });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError");
      },
    });
    try {
      expect(() => discardQueuedCapturesFor(WEBID)).not.toThrow();
      expect(countQueuedNotesFor(WEBID)).toEqual({ notes: 0, changes: 0 });
    } finally {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("makes room for a capture once, and only when asked to", () => {
    const entry = {
      id: "aaaaaaaa-1",
      webId: WEBID,
      input: { title: "Keep", body: "", labels: [] },
      pinned: false,
      colour: "default" as const,
      queuedAt: "2026",
    };
    let full = true;
    const storage = {
      length: 0,
      key: () => null,
      getItem: () => null,
      removeItem: vi.fn(),
      setItem: vi.fn(() => {
        if (full) throw new Error("QuotaExceededError");
      }),
    };
    expect(() => enqueueCapture(storage, entry)).toThrow("QuotaExceededError");
    const makeRoom = vi.fn(() => {
      full = false;
    });
    expect(enqueueCapture(storage, entry, makeRoom).id).toBe(entry.id);
    expect(makeRoom).toHaveBeenCalledOnce();
    full = true;
    expect(() => enqueueCapture(storage, entry, () => {})).toThrow("QuotaExceededError");
  });
});
