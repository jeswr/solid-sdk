// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { beforeEach, expect, it, vi } from "vitest";
import { NoteConflictError, NoteMoveBlockedError } from "../src/apps/notes/lib/model/errors";
import { NOTE_REVISION_BYTES, NOTE_REVISION_LIMIT } from "../src/apps/notes/lib/model/note";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import {
  CHANGE_QUEUE_PREFIX,
  coalesceNoteChanges,
  drainNoteChanges,
  hasQueuedChange,
  listNoteChanges,
  MAX_QUEUED_CHANGES,
  type NoteChange,
  projectNoteChanges,
  QUEUEABLE_CHANGES,
  type QueuedNoteChange,
  queueErrorMessage,
  queueNoteChange,
  rebaseNoteChanges,
  removeNoteChange,
  restoreNoteChange,
  skippedChangesMessage,
  TooManyQueuedChangesError,
} from "../src/apps/notes/lib/offline/change-queue";
import { countQueuedNotesFor, discardQueuedCapturesFor } from "../src/apps/notes/lib/offline/keys";
import { PodUnreachableError } from "../src/apps/notes/lib/offline/snapshot";
import "./drive-ui-dom";

const WEBID = "https://pod.example/profile/card#me";
const URL1 = "https://pod.example/notes/one.ttl";
const note = (rest: Partial<StoredNote> = {}): StoredNote => ({
  url: URL1,
  title: "One",
  body: "<p>Body</p>",
  labels: ["Work"],
  format: "text/html",
  location: "active",
  revisions: [],
  etag: '"v1"',
  ...rest,
});
/** jsdom's Storage prototype, installed by the DOM harness. */
const proto = (): Storage => Object.getPrototypeOf(localStorage);
let ids = 0;
const queue = (
  change: NoteChange | readonly NoteChange[],
  rest: Partial<StoredNote> = {},
  at = "2026-12-10T01:00:00Z",
) =>
  queueNoteChange(localStorage, {
    webId: WEBID,
    note: note(rest),
    change,
    now: new Date(at),
    id: `change-${(++ids).toString().padStart(4, "0")}`,
  }) as QueuedNoteChange; // Undefined only when changes cancel out, as tests below check.

beforeEach(() => {
  localStorage.clear();
  ids = 0;
});

it("keeps one entry per note version, in the order the person made the changes", () => {
  expect(QUEUEABLE_CHANGES).toContain("archive");
  queue({ type: "addLabel", label: "Trip" });
  queue({ type: "archive" });
  queue(
    { type: "trash" },
    { url: "https://pod.example/notes/two.ttl", title: "Two" },
    "2026-12-10T00:00:00Z",
  );
  const entries = listNoteChanges(localStorage, WEBID);
  expect(entries.map((entry) => entry.title)).toEqual(["Two", "One"]);
  expect(entries[1]?.changes).toEqual([{ type: "addLabel", label: "Trip" }, { type: "archive" }]);
  // Another account never lists them.
  expect(listNoteChanges(localStorage, `${WEBID}x`)).toEqual([]);
  // A newer version of the note starts its own entry.
  queue({ type: "trash" }, { etag: '"v2"' });
  expect(listNoteChanges(localStorage, WEBID)).toHaveLength(3);
});

it("sorts entries made at the same time by id and ignores corrupt or misfiled ones", () => {
  queue({ type: "archive" }, { url: "https://pod.example/notes/b.ttl" });
  queue({ type: "archive" }, { url: "https://pod.example/notes/a.ttl" });
  localStorage.setItem(`${CHANGE_QUEUE_PREFIX}${WEBID}\u0000bad`, "{nope");
  const [first] = listNoteChanges(localStorage, WEBID);
  localStorage.setItem(
    `${CHANGE_QUEUE_PREFIX}${WEBID}\u0000misfiled`,
    JSON.stringify({ ...first, id: "other-id-1" }),
  );
  localStorage.setItem("unrelated", "1");
  expect(listNoteChanges(localStorage, WEBID).map((entry) => entry.id)).toEqual([
    "change-0001",
    "change-0002",
  ]);
  const blocked = {
    length: 1,
    key: () => {
      throw new Error("blocked");
    },
  } as unknown as Storage;
  expect(listNoteChanges(blocked, WEBID)).toEqual([]);
});

it("refuses notes that are not in the pod and frees room when storage is full", () => {
  expect(() => queue({ type: "archive" }, { etag: null })).toThrow(/in your pod/);
  const setItem = vi.spyOn(proto(), "setItem").mockImplementationOnce(() => {
    throw new Error("full");
  });
  expect(() => queue({ type: "archive" })).toThrow("full");
  setItem.mockImplementationOnce(() => {
    throw new Error("full");
  });
  const makeRoom = vi.fn();
  queueNoteChange(localStorage, {
    webId: WEBID,
    note: note(),
    change: { type: "archive" },
    now: new Date(),
    id: "change-room",
    makeRoom,
  });
  expect(makeRoom).toHaveBeenCalledOnce();
  expect(listNoteChanges(localStorage, WEBID)).toHaveLength(1);
  setItem.mockRestore();
});

it("keeps several label changes as one write, so a refused write keeps none of them", () => {
  const setItem = vi.spyOn(proto(), "setItem");
  const added = [
    { type: "addLabel", label: "Trip" },
    { type: "removeLabel", label: "Work" },
  ] as const;
  const entry = queue(added);
  expect(entry.changes).toEqual(added);
  expect(setItem).toHaveBeenCalledOnce();
  setItem.mockImplementationOnce(() => {
    throw new Error("full");
  });
  expect(() =>
    queue([
      { type: "addLabel", label: "Home" },
      { type: "addLabel", label: "Later" },
    ]),
  ).toThrow("full");
  expect(listNoteChanges(localStorage, WEBID).map((item) => item.changes)).toEqual([added]);
  queue([{ type: "archive" }]);
  expect(listNoteChanges(localStorage, WEBID)[0]?.changes).toEqual([...added, { type: "archive" }]);
  setItem.mockRestore();
});

it("removes and restores entries, and never throws when removal fails", () => {
  const entry = queue({ type: "archive" });
  removeNoteChange(localStorage, entry);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  restoreNoteChange(localStorage, entry);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([entry]);
  const removeItem = vi.spyOn(proto(), "removeItem").mockImplementationOnce(() => {
    throw new Error("blocked");
  });
  expect(() => removeNoteChange(localStorage, entry)).not.toThrow();
  removeItem.mockImplementationOnce(() => {
    throw new Error("blocked");
  });
  expect(() => queue({ type: "unarchive" })).toThrow("Couldn't cancel");
  expect(listNoteChanges(localStorage, WEBID)).toEqual([entry]);
  removeItem.mockRestore();
});

it("shows notes as they will be once their changes are made, and marks them", () => {
  const notes = [
    note(),
    note({ url: "https://pod.example/notes/two.ttl", location: "trashed", previous: "archived" }),
    note({ url: "https://pod.example/notes/three.ttl", location: "trashed" }),
    note({ url: "https://pod.example/notes/four.ttl" }),
    note({ url: "https://pod.example/notes/five.ttl" }),
  ];
  expect(projectNoteChanges(notes, [])).toEqual(notes);
  queue({ type: "addLabel", label: "Trip" });
  queue({ type: "addLabel", label: "Work" });
  queue({ type: "removeLabel", label: "Work" });
  queue({ type: "trash" });
  queue({ type: "restore" }, { url: "https://pod.example/notes/two.ttl" });
  queue({ type: "restore" }, { url: "https://pod.example/notes/three.ttl" });
  // Changes made on another version are not shown, and nor is a change that no longer fits.
  queue({ type: "archive" }, { url: "https://pod.example/notes/four.ttl", etag: '"old"' });
  queue({ type: "restore" }, { url: "https://pod.example/notes/five.ttl" });
  const projected = projectNoteChanges(notes, listNoteChanges(localStorage, WEBID));
  expect(projected[0]).toMatchObject({ location: "trashed", previous: "active", labels: ["Trip"] });
  expect(projected[1]).toMatchObject({ location: "archived", previous: undefined });
  expect(projected[2]).toMatchObject({ location: "active" });
  expect(projected[3]).toBe(notes[3]);
  expect(projected[4]).toMatchObject({ location: "active" });
  expect(projected.map(hasQueuedChange)).toEqual([true, true, true, false, true]);
  expect(hasQueuedChange(note())).toBe(false);
});

const unreachable = (error: unknown) => error instanceof PodUnreachableError;
function drain(
  read: (url: string) => Promise<StoredNote | undefined>,
  apply: (note: StoredNote, change: NoteChange) => Promise<StoredNote>,
  retryFailed?: boolean,
) {
  return drainNoteChanges({
    storage: localStorage,
    webId: WEBID,
    here: () => true,
    read,
    apply,
    unreachable,
    ...(retryFailed === undefined ? {} : { retryFailed }),
  });
}

it("makes each note's changes in order on the version the person saw", async () => {
  queue({ type: "addLabel", label: "Trip" });
  queue({ type: "archive" });
  const applied: string[] = [];
  const result = await drain(
    async () => note(),
    async (current, change) => {
      applied.push(`${change.type}:${current.etag}`);
      return change.type === "archive"
        ? { ...current, url: "https://pod.example/notes/archive/one.ttl", etag: '"v3"' }
        : { ...current, etag: '"v2"' };
    },
  );
  expect(applied).toEqual(['addLabel:"v1"', 'archive:"v2"']);
  expect(result).toEqual({ applied: 1, failed: 0, skipped: [], stopped: false });
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("leaves notes changed, moved or deleted since alone and says so", async () => {
  queue({ type: "archive" }, { title: "Changed" });
  queue({ type: "archive" }, { url: "https://pod.example/notes/gone.ttl", title: "Gone" });
  queue({ type: "archive" }, { url: "https://pod.example/notes/missing.ttl", title: "Missing" });
  queue({ type: "archive" }, { url: "https://pod.example/notes/lost.ttl", title: "Lost" });
  const apply = vi.fn();
  const result = await drain(async (url) => {
    if (url === URL1) return note({ etag: '"v9"' });
    if (url.endsWith("gone.ttl")) return undefined;
    if (url.endsWith("missing.ttl")) throw new RdfFetchError("Gone", { status: 410, url });
    return Promise.reject(new RdfFetchError("Not found", { status: 404, url }));
  }, apply);
  expect(apply).not.toHaveBeenCalled();
  expect(result.skipped).toEqual([
    { title: "Changed", reason: "changed" },
    { title: "Gone", reason: "gone" },
    { title: "Missing", reason: "gone" },
    { title: "Lost", reason: "gone" },
  ]);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("keeps a refused offline change and says why until a retry succeeds", async () => {
  queue({ type: "archive" });
  const apply = vi
    .fn()
    .mockRejectedValueOnce(new RdfFetchError("Refused", { status: 403 }))
    .mockResolvedValue(note({ location: "archived" }));
  const read = async () => note();
  expect(await drain(read, apply)).toMatchObject({ failed: 1, stopped: false });
  expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
    changes: [{ type: "archive" }],
    error: "You don't have access.",
  });
  expect(await drain(read, apply, true)).toMatchObject({ applied: 1 });
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("skips conflicts and shared notes, marks other failures and retries them only on request", async () => {
  queue({ type: "archive" }, { title: "Conflict" });
  queue({ type: "trash" }, { url: "https://pod.example/notes/shared.ttl", title: "Shared" });
  queue({ type: "trash" }, { url: "https://pod.example/notes/broken.ttl", title: "Broken" });
  const apply = vi.fn(async (current: StoredNote): Promise<StoredNote> => {
    if (current.url === URL1) throw new NoteConflictError(URL1);
    if (current.url.endsWith("shared.ttl")) throw new NoteMoveBlockedError(current.url);
    throw new Error("server error");
  });
  let serverDown = true;
  const read = async (url: string) => {
    if (serverDown && url.endsWith("down.ttl"))
      throw new RdfFetchError("Down", { status: 500, url });
    return note({ url });
  };
  queue({ type: "trash" }, { url: "https://pod.example/notes/down.ttl", title: "Down" });
  const result = await drain(read, apply);
  serverDown = false;
  expect(result.skipped.map((item) => item.reason)).toEqual(["changed", "shared"]);
  expect(result.failed).toBe(2);
  const failed = listNoteChanges(localStorage, WEBID)[0] as QueuedNoteChange;
  expect(failed.error).toMatch(/couldn't be made/);
  // A failed change is not shown.
  expect(projectNoteChanges([note({ url: failed.url })], [failed])[0]).toEqual(
    note({ url: failed.url }),
  );
  apply.mockClear();
  await drain(read, apply);
  expect(apply).not.toHaveBeenCalled();
  apply.mockImplementation(async (current) => current);
  expect((await drain(read, apply, true)).applied).toBe(2);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("stops when the pod gives no answer and resumes after the last change made", async () => {
  queue({ type: "addLabel", label: "Trip" });
  queue({ type: "archive" });
  queue({ type: "trash" }, { url: "https://pod.example/notes/later.ttl" }, "2026-12-10T02:00:00Z");
  const moved = { url: "https://pod.example/notes/one-v2.ttl", etag: '"v2"' };
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    if (change.type === "archive") throw new PodUnreachableError(new TypeError("offline"));
    return { ...current, ...moved };
  });
  const result = await drain(async (url) => note({ url }), apply);
  expect(result.stopped).toBe(true);
  expect(apply).toHaveBeenCalledTimes(2);
  const [kept] = listNoteChanges(localStorage, WEBID);
  expect(kept).toMatchObject({ ...moved, changes: [{ type: "archive" }] });
  const stopped = await drain(async () => {
    throw new PodUnreachableError(new TypeError("offline"));
  }, apply);
  expect(stopped.stopped).toBe(true);
  expect(listNoteChanges(localStorage, WEBID)).toHaveLength(2);
});

it("does not record progress for a change whose new version is unknown", async () => {
  queue({ type: "addLabel", label: "Trip" });
  queue({ type: "archive" });
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    if (change.type === "archive") throw new Error("refused");
    return { ...current, etag: null };
  });
  await drain(async () => note(), apply);
  expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
    etag: '"v1"',
    changes: [{ type: "archive" }],
    error: expect.any(String),
  });
});

it("never makes a change discarded before or while its note is being changed", async () => {
  const first = queue({ type: "addLabel", label: "Trip" });
  queue({ type: "archive" });
  queue({ type: "trash" }, { url: "https://pod.example/notes/later.ttl" });
  const apply = vi.fn(async (current: StoredNote) => {
    // Discarded in another tab while the first change is made.
    removeNoteChange(localStorage, first);
    return { ...current, etag: '"v2"' };
  });
  const read = vi.fn(async (url: string) => {
    // The later note is discarded before it is read.
    if (url === URL1) removeNoteChange(localStorage, { ...first, id: "change-0003" });
    return note({ url });
  });
  const result = await drain(read, apply);
  expect(apply).toHaveBeenCalledOnce();
  expect(result.applied).toBe(0);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  // An entry whose presence can't be checked is not sent.
  restoreNoteChange(localStorage, first);
  const real = proto().getItem;
  let calls = 0;
  const blocked = vi.spyOn(proto(), "getItem").mockImplementation(function (
    this: Storage,
    key: string,
  ) {
    if (++calls > 1) throw new Error("blocked");
    return real.call(this, key);
  });
  expect((await drain(async () => note(), apply)).applied).toBe(0);
  blocked.mockRestore();
});

it("keeps an entry's earlier state when storage refuses a rewrite", async () => {
  queue({ type: "addLabel", label: "Trip" });
  queue({ type: "archive" });
  const setItem = vi.spyOn(proto(), "setItem");
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    if (change.type === "archive") throw new PodUnreachableError(new TypeError("offline"));
    // Storage refuses every later write: the progress and the next change's sent mark.
    setItem.mockImplementation(() => {
      throw new Error("full");
    });
    return { ...current, etag: '"v2"' };
  });
  await drain(async () => note(), apply);
  setItem.mockRestore();
  expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
    etag: '"v1"',
    sent: { etag: '"v1"' },
  });
});

it("tells the person which changes were not made and why", () => {
  expect(skippedChangesMessage([{ title: "", reason: "gone" }])).toBe(
    "A change you made offline wasn't made because the note was moved or deleted in your pod since: Untitled note. Review and try again.",
  );
  expect(
    skippedChangesMessage([
      { title: "A", reason: "shared" },
      { title: "B", reason: "shared" },
    ]),
  ).toContain("2 changes you made offline weren't made because the notes were shared");
  const mixed = skippedChangesMessage(
    ["A", "B", "C", "D"].map((title, index) => ({
      title,
      reason: index ? ("changed" as const) : ("gone" as const),
    })),
  );
  expect(mixed).toContain("changed in your pod since: A, B, C and others.");
});

it("counts and discards changes made offline with the account's offline notes", () => {
  queue({ type: "archive" });
  queue({ type: "trash" }, { url: "https://pod.example/notes/two.ttl" });
  expect(countQueuedNotesFor(WEBID)).toEqual({ notes: 0, changes: 2 });
  discardQueuedCapturesFor(WEBID);
  expect(countQueuedNotesFor(WEBID)).toEqual({ notes: 0, changes: 0 });
});

it("follows this device's own saves of a note, and still skips changes made elsewhere", async () => {
  queue({ type: "archive" });
  queue({ type: "trash" }, { url: "https://pod.example/notes/two.ttl", title: "Two" });
  // Saved from this device: version v1 of one.ttl became v2.
  rebaseNoteChanges(localStorage, WEBID, URL1, '"v1"', '"v2"');
  rebaseNoteChanges(localStorage, WEBID, URL1, '"v0"', '"v9"');
  expect(listNoteChanges(localStorage, WEBID).map((entry) => entry.etag)).toEqual(['"v2"', '"v1"']);
  const apply = vi.fn(async (current: StoredNote) => current);
  // two.ttl is rebased while the drain runs, after the drain listed it.
  const read = vi.fn(async (url: string) => {
    if (url === URL1) {
      rebaseNoteChanges(localStorage, WEBID, `${url.slice(0, -7)}two.ttl`, '"v1"', '"v3"');
      return note({ etag: '"v2"' });
    }
    return note({ url, etag: '"v3"' });
  });
  const result = await drain(read, apply);
  expect(result).toMatchObject({ applied: 2, skipped: [] });
  queue({ type: "archive" });
  rebaseNoteChanges(localStorage, WEBID, URL1, '"v1"', '"v2"');
  // Changed elsewhere after this device's save.
  expect((await drain(async () => note({ etag: '"v5"' }), apply)).skipped).toEqual([
    { title: "One", reason: "changed" },
  ]);
});

it("tries once more when this device's own save lands between the read and the change", async () => {
  queue({ type: "archive" });
  const entry = listNoteChanges(localStorage, WEBID)[0] as QueuedNoteChange;
  let raced = false;
  const apply = vi.fn(async (current: StoredNote) => {
    if (!raced) {
      raced = true;
      rebaseNoteChanges(localStorage, WEBID, URL1, '"v1"', '"v2"');
      throw new NoteConflictError(URL1);
    }
    return current;
  });
  const read = vi.fn(async () => note({ etag: raced ? '"v2"' : '"v1"' }));
  expect(await drain(read, apply)).toMatchObject({ applied: 1, skipped: [] });
  expect(apply).toHaveBeenCalledTimes(2);
  // A conflict on an entry discarded meanwhile is reported as a change made elsewhere.
  restoreNoteChange(localStorage, entry);
  const gone = vi.fn(async () => {
    removeNoteChange(localStorage, entry);
    throw new NoteConflictError(URL1);
  });
  expect((await drain(async () => note(), gone)).skipped).toEqual([
    { title: "One", reason: "changed" },
  ]);
});

const label = (name: string, type: "addLabel" | "removeLabel" = "addLabel"): NoteChange => ({
  type,
  label: name,
});

it("coalesces changes to the same label and moves that undo each other", () => {
  expect(
    coalesceNoteChanges([
      label("Trip"),
      { type: "archive" },
      label("Home"),
      label("Trip", "removeLabel"),
      { type: "unarchive" },
      { type: "trash" },
      { type: "restore" },
      { type: "archive" },
      label("Home", "removeLabel"),
    ]),
  ).toEqual([label("Trip", "removeLabel"), { type: "archive" }, label("Home", "removeLabel")]);
  // A move and its inverse in either order; a move after a different one stays.
  expect(coalesceNoteChanges([{ type: "unarchive" }, { type: "archive" }])).toEqual([]);
  expect(coalesceNoteChanges([{ type: "restore" }, { type: "trash" }])).toEqual([]);
  expect(coalesceNoteChanges([{ type: "archive" }, { type: "trash" }])).toEqual([
    { type: "archive" },
    { type: "trash" },
  ]);
});

it("keeps at most the cap of changes per note, saying so, and nothing for changes that cancel", () => {
  const names = Array.from({ length: MAX_QUEUED_CHANGES }, (_, index) => `L${index}`);
  queue(names.slice(0, 30).map((name) => label(name)));
  // Changing a label already waiting replaces its change instead of adding one.
  for (let round = 0; round < 3; round++) queue(names.slice(0, 30).map((name) => label(name)));
  queue(names.slice(30).map((name) => label(name)));
  expect(listNoteChanges(localStorage, WEBID)[0]?.changes).toHaveLength(MAX_QUEUED_CHANGES);
  let refused: unknown;
  try {
    queue([label("One more"), label("And another")]);
  } catch (error) {
    refused = error;
  }
  expect(refused).toBeInstanceOf(TooManyQueuedChangesError);
  expect(queueErrorMessage(refused, "fallback")).toBe(
    `This note already has ${MAX_QUEUED_CHANGES} changes waiting on this device. Go online to save them, then try again.`,
  );
  expect(queueErrorMessage(new Error("full"), "fallback")).toBe("fallback");
  // What was waiting is kept as it was; a list that fits after coalescing is still taken.
  expect(listNoteChanges(localStorage, WEBID)[0]?.changes).toHaveLength(MAX_QUEUED_CHANGES);
  queue(label("L0", "removeLabel"));
  expect(listNoteChanges(localStorage, WEBID)[0]?.changes.at(-1)).toEqual(
    label("L0", "removeLabel"),
  );

  localStorage.clear();
  expect(queue({ type: "archive" }, { url: URL2 })).toMatchObject({
    changes: [{ type: "archive" }],
  });
  expect(queue({ type: "unarchive" }, { url: URL2 })).toBeUndefined();
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  expect(queue([{ type: "trash" }, { type: "restore" }], { url: URL2 })).toBeUndefined();
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

const URL2 = "https://pod.example/notes/two.ttl";
const lost = () => {
  throw new PodUnreachableError(new TypeError("offline"));
};

it("counts a sent label change as made when its answer was lost and the note reads as it left it", async () => {
  queue(label("Trip"));
  queue({ type: "archive" });
  // The pod makes the label change, but its answer never arrives.
  const first = await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  expect(first.stopped).toBe(true);
  expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
    sent: { etag: '"v1"', expected: expect.any(String) },
  });
  const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v3"' }));
  const landed = note({ labels: ["Work", "Trip"], etag: '"v2"' });
  const result = await drain(async () => landed, apply);
  expect(result).toMatchObject({ applied: 1, skipped: [] });
  expect(apply).toHaveBeenCalledExactlyOnceWith(landed, { type: "archive" });
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);

  // The only change: nothing more to make.
  queue(label("Trip"));
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  const none = vi.fn();
  expect(await drain(async () => landed, none)).toMatchObject({ applied: 1, skipped: [] });
  expect(none).not.toHaveBeenCalled();
});

it("still says a note was changed elsewhere when it reads otherwise than the sent change left it", async () => {
  queue(label("Trip"));
  queue({ type: "archive" });
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  const apply = vi.fn();
  const edited = note({ labels: ["Work", "Trip"], body: "<p>Edited elsewhere</p>", etag: '"v2"' });
  expect((await drain(async () => edited, apply)).skipped).toEqual([
    { title: "One", reason: "changed" },
  ]);
  expect(apply).not.toHaveBeenCalled();
  // A sent mark from an older version means nothing on this one.
  queue({ type: "archive" }, { etag: '"v2"' });
  await drain(
    async () => note({ etag: '"v2"' }),
    vi.fn(async () => lost()),
  );
  rebaseNoteChanges(localStorage, WEBID, URL1, '"v2"', '"v3"');
  expect((await drain(async () => note({ etag: '"v4"' }), apply)).skipped).toEqual([
    { title: "One", reason: "changed" },
  ]);
});

it("keeps a sent change first when more changes are queued behind it", async () => {
  queue(label("Trip"));
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  queue([label("Trip", "removeLabel"), { type: "archive" }, { type: "unarchive" }]);
  expect(listNoteChanges(localStorage, WEBID)[0]?.changes).toEqual([
    label("Trip"),
    label("Trip", "removeLabel"),
  ]);
});

it("reports a note gone after a sent move as possibly moved by it, not as moved elsewhere", async () => {
  queue({ type: "archive" });
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  const result = await drain(async () => undefined, vi.fn());
  expect(result.skipped).toEqual([{ title: "One", reason: "unconfirmed" }]);
  expect(skippedChangesMessage(result.skipped)).toBe(
    "A change you made offline wasn't made because the note was already moved or deleted, perhaps by this change (your pod's answer was lost): One. Review and try again.",
  );
  // A note gone before its label change was sent is still reported as gone.
  queue(label("Trip"));
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  expect((await drain(async () => undefined, vi.fn())).skipped).toEqual([
    { title: "One", reason: "gone" },
  ]);
});

// r9 L2: a change queued while the drain runs (this tab or another) is never overwritten.
const ARCHIVED = "https://pod.example/notes/archive/one.ttl";
it("keeps a change queued while the drain makes an earlier one, and makes it next", async () => {
  queue(label("Trip"));
  const applied: string[] = [];
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    applied.push(`${change.type}:${current.etag}`);
    // Queued on the version the person sees while the label change is in flight.
    if (applied.length === 1) queue({ type: "archive" });
    return change.type === "archive"
      ? { ...current, url: ARCHIVED, etag: '"v3"' }
      : { ...current, labels: [...current.labels, "Trip"], etag: '"v2"' };
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1, skipped: [] });
  expect(applied).toEqual(['addLabel:"v1"', 'archive:"v2"']);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("never makes a move undone by a change queued while the drain runs", async () => {
  queue([label("Trip"), { type: "archive" }]);
  const apply = vi.fn(async (current: StoredNote) => {
    // The person unarchives the note while the label change is made: the archive is cancelled.
    queue({ type: "unarchive" });
    return { ...current, etag: '"v2"' };
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1 });
  expect(apply).toHaveBeenCalledExactlyOnceWith(note(), label("Trip"));
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("makes the inverse of a move queued while that move is in flight", async () => {
  queue({ type: "archive" });
  const applied: NoteChange[] = [];
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    applied.push(change);
    if (change.type === "archive") {
      // Another tab undoes the archive before the pod answers: the archive stays first, as sent.
      queue({ type: "unarchive" });
      expect(listNoteChanges(localStorage, WEBID)[0]?.changes).toEqual([
        { type: "archive" },
        { type: "unarchive" },
      ]);
      return { ...current, url: ARCHIVED, location: "archived" as const, etag: '"v2"' };
    }
    return { ...current, url: URL1, location: "active" as const, etag: '"v3"' };
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1 });
  expect(applied).toEqual([{ type: "archive" }, { type: "unarchive" }]);
  expect(apply.mock.calls[1]?.[0]).toMatchObject({ url: ARCHIVED, etag: '"v2"' });
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("keeps changes queued while a failing change was being made, with the failure", async () => {
  queue(label("Trip"));
  const apply = vi.fn(async () => {
    queue(label("Home"));
    throw new Error("refused");
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ failed: 1 });
  expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
    changes: [label("Trip"), label("Home")],
    error: expect.any(String),
  });
  // Discarded (and so cancelled) while the failing change was made: nothing is put back.
  localStorage.clear();
  const only = queue(label("Trip"));
  const discard = vi.fn(async () => {
    removeNoteChange(localStorage, only);
    throw new Error("refused");
  });
  expect(await drain(async () => note(), discard)).toMatchObject({ failed: 0, applied: 0 });
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("keeps a change queued while a note is read after a sent label change's answer was lost", async () => {
  queue([label("Trip"), { type: "archive" }]);
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  const landed = note({ labels: ["Work", "Trip"], etag: '"v2"' });
  const read = vi.fn(async () => {
    queue(label("Home"));
    return landed;
  });
  const apply = vi.fn(async (current: StoredNote, _change: NoteChange) => ({
    ...current,
    etag: '"v3"',
  }));
  expect(await drain(read, apply)).toMatchObject({ applied: 1, skipped: [] });
  expect(apply.mock.calls.map(([, change]) => change)).toEqual([
    { type: "archive" },
    label("Home"),
  ]);
  // Discarded while it is read: nothing is made.
  queue(label("Trip"));
  await drain(
    async () => note(),
    vi.fn(async () => lost()),
  );
  const [entry] = listNoteChanges(localStorage, WEBID);
  const gone = vi.fn(async () => {
    removeNoteChange(localStorage, entry as QueuedNoteChange);
    return landed;
  });
  const none = vi.fn();
  expect(await drain(gone, none)).toMatchObject({ applied: 0, skipped: [] });
  expect(none).not.toHaveBeenCalled();
});

it("never makes a change twice after a version it could not record", async () => {
  queue([label("A"), label("B"), label("C")]);
  const applied: string[] = [];
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    applied.push("label" in change ? change.label : change.type);
    // The first answer has no version, so its progress can't be recorded.
    if (applied.length === 1) return { ...current, etag: null };
    if (applied.length === 2) {
      // What is left waits on the last version recorded, without the change just made (r10 L10).
      expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
        etag: '"v1"',
        changes: [label("B"), label("C")],
      });
      expect(listNoteChanges(localStorage, WEBID)[0]?.sent).toBeUndefined();
      return { ...current, etag: '"v3"' };
    }
    expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
      etag: '"v3"',
      changes: [label("C")],
    });
    return { ...current, etag: null };
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1 });
  expect(applied).toEqual(["A", "B", "C"]);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  // Discarded after a change it could not record: no more are made.
  const entry = queue([label("A"), label("B")]);
  const stop = vi.fn(async (current: StoredNote) => {
    removeNoteChange(localStorage, entry);
    return { ...current, etag: null };
  });
  expect(await drain(async () => note(), stop)).toMatchObject({ applied: 0 });
  expect(stop).toHaveBeenCalledOnce();
});

// r9 L3: a remote edit to a field the fingerprint left out still counts as a change elsewhere.
async function lostLabelChange(rest: Partial<StoredNote> = {}) {
  localStorage.clear();
  queue([label("Trip"), { type: "archive" }], rest);
  await drain(
    async () => note(rest),
    vi.fn(async () => lost()),
  );
}
const revision = (id: string, body: string, generatedAt = "2026-12-01T00:00:00Z") => ({
  id: `${URL1}#${id}`,
  body,
  format: "text/html",
  generatedAt,
  title: "One",
});

it("says a note was changed elsewhere when only its format, history, trash date or reminder changed", async () => {
  const landed = (rest: Partial<StoredNote>) =>
    note({ labels: ["Work", "Trip"], etag: '"v2"', ...rest });
  const changedElsewhere: Partial<StoredNote>[] = [
    { format: "text/markdown" },
    { revisions: [revision("rev-0", "<p>Older</p>")] },
    { trashedAt: "2026-12-09T00:00:00Z" },
    { reminderId: "elsewhere" },
    { repeat: "weekly" },
  ];
  for (const rest of changedElsewhere) {
    await lostLabelChange();
    const apply = vi.fn();
    expect((await drain(async () => landed(rest), apply)).skipped).toEqual([
      { title: "One", reason: "changed" },
    ]);
    expect(apply).not.toHaveBeenCalled();
  }
});

it("still counts a sent label change as made when the save itself added history or a reminder id", async () => {
  const before = { revisions: [revision("rev-0", "<p>Older</p>")] };
  const cases: [Partial<StoredNote>, Partial<StoredNote>][] = [
    // The label save snapshots the current content into the history.
    [
      before,
      {
        revisions: [
          revision("rev-1", "<p>Body</p>", "2026-12-10T02:00:00Z"),
          revision("rev-0", "<p>Older</p>"),
        ],
      },
    ],
    // A snapshot read back without a title of its own takes the note's.
    [
      before,
      {
        revisions: [
          { ...revision("rev-1", "<p>Body</p>", "2026-12-10T02:00:00Z"), title: undefined },
          revision("rev-0", "<p>Older</p>"),
        ],
      },
    ],
    // A reminder without an id gets one from the save.
    [
      { reminder: "2026-12-20T09:00:00Z" },
      { reminder: "2026-12-20T09:00:00Z", reminderId: "minted" },
    ],
  ];
  for (const [rest, after] of cases) {
    await lostLabelChange(rest);
    const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v3"' }));
    const landed = note({ ...rest, ...after, labels: ["Work", "Trip"], etag: '"v2"' });
    expect(await drain(async () => landed, apply)).toMatchObject({ applied: 1, skipped: [] });
    expect(apply).toHaveBeenCalledExactlyOnceWith(landed, { type: "archive" });
  }
});

it("still counts a sent label change as made when the save dropped the oldest history at the budget", async () => {
  // The oldest revision is large: with a new snapshot, the history goes past the byte budget.
  const large = `<p>${"x".repeat(NOTE_REVISION_BYTES)}</p>`;
  const before = {
    revisions: [revision("rev-1", "<p>Middle</p>"), revision("rev-0", large)],
  };
  // The save snapshots the current content and drops the oldest revision to stay in budget.
  const kept = {
    revisions: [
      revision("rev-2", "<p>Body</p>", "2026-12-10T02:00:00Z"),
      revision("rev-1", "<p>Middle</p>"),
    ],
  };
  await lostLabelChange(before);
  const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v3"' }));
  const landed = note({ ...kept, labels: ["Work", "Trip"], etag: '"v2"' });
  expect(await drain(async () => landed, apply)).toMatchObject({ applied: 1, skipped: [] });
  // A history that is not what was sent with its oldest entries dropped was changed elsewhere.
  await lostLabelChange(before);
  const other = note({
    revisions: [revision("rev-0", large)],
    labels: ["Work", "Trip"],
    etag: '"v2"',
  });
  expect((await drain(async () => other, vi.fn())).skipped).toEqual([
    { title: "One", reason: "changed" },
  ]);
});

it("reads a sent fingerprint stored before format, trash date, reminder id and history were in it", async () => {
  const legacy = (title: string) =>
    JSON.stringify([title, "<p>Body</p>", ["Trip", "Work"], "active", null, null]);
  for (const [title, outcome] of [
    ["One", { applied: 1, skipped: [] }],
    ["Renamed", { applied: 0, skipped: [{ title: "One", reason: "changed" }] }],
  ] as const) {
    await lostLabelChange();
    const [entry] = listNoteChanges(localStorage, WEBID);
    restoreNoteChange(localStorage, {
      ...(entry as QueuedNoteChange),
      sent: { etag: '"v1"', expected: legacy(title) },
    });
    const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v3"' }));
    const landed = note({
      labels: ["Work", "Trip"],
      etag: '"v2"',
      revisions: [revision("rev-0", "<p>Older</p>")],
    });
    expect(await drain(async () => landed, apply)).toMatchObject(outcome);
  }
});

it("treats an unreadable sent fingerprint as a change made elsewhere", async () => {
  const badHistory = JSON.stringify([
    "One",
    "<p>Body</p>",
    "text/html",
    ["Trip", "Work"],
    "active",
    null,
    null,
    null,
    null,
    0,
  ]);
  for (const expected of ["{", '{"a":1}', "[1]", badHistory]) {
    await lostLabelChange();
    const [entry] = listNoteChanges(localStorage, WEBID);
    restoreNoteChange(localStorage, {
      ...(entry as QueuedNoteChange),
      sent: { etag: '"v1"', expected },
    });
    expect(
      (await drain(async () => note({ labels: ["Work", "Trip"], etag: '"v2"' }), vi.fn())).skipped,
    ).toEqual([{ title: "One", reason: "changed" }]);
  }
});

it("makes nothing of an entry discarded or made unreadable while its note is read or changed", async () => {
  const entry = queue([label("Trip"), { type: "archive" }]);
  const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v2"' }));
  const read = vi.fn(async () => {
    removeNoteChange(localStorage, entry);
    return note();
  });
  expect(await drain(read, apply)).toMatchObject({ applied: 0, failed: 0, skipped: [] });
  expect(apply).not.toHaveBeenCalled();
  // Another tab leaves something unreadable under its key while the first change is made.
  queue([label("Trip"), { type: "archive" }]);
  const [stored] = listNoteChanges(localStorage, WEBID);
  const corrupt = vi.fn(async (current: StoredNote) => {
    localStorage.setItem(`${CHANGE_QUEUE_PREFIX}${WEBID}\u0000${stored?.id}`, "{");
    return { ...current, etag: '"v2"' };
  });
  expect(await drain(async () => note(), corrupt)).toMatchObject({ applied: 0 });
  expect(corrupt).toHaveBeenCalledOnce();
});

it("keeps progress in memory when storage refuses it after a lost answer was confirmed", async () => {
  await lostLabelChange();
  const setItem = vi.spyOn(proto(), "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v3"' }));
  const landed = note({ labels: ["Work", "Trip"], etag: '"v2"' });
  expect(await drain(async () => landed, apply)).toMatchObject({ applied: 1, skipped: [] });
  setItem.mockRestore();
  // Only the archive was made: the confirmed label change is not made again.
  expect(apply).toHaveBeenCalledExactlyOnceWith(landed, { type: "archive" });
});

// pr874 N4: only a save at the revision budget may leave a shorter history.
it("accepts a shorter history only when the save had to drop its oldest entries", async () => {
  const history = Array.from({ length: NOTE_REVISION_LIMIT }, (_, at) => {
    // An imported entry may have no title of its own; the note's counts for it.
    const { title, ...untitled } = revision(`rev-${at}`, `<p>Old ${at}</p>`);
    return at === 1 ? untitled : { ...untitled, title };
  });
  const snapshot = revision("snap", "<p>Body</p>", "2026-12-10T02:00:00Z");
  const landed = (revisions: StoredNote["revisions"]) =>
    note({ revisions, labels: ["Work", "Trip"], etag: '"v2"' });
  const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v3"' }));
  // A full history drops its oldest entry when the save adds a snapshot.
  await lostLabelChange({ revisions: history });
  expect(await drain(async () => landed([snapshot, ...history.slice(0, -1)]), apply)).toMatchObject(
    { applied: 1, skipped: [] },
  );
  // Emptied, or trimmed well inside the budget: changed elsewhere.
  for (const revisions of [[], history.slice(0, 5)]) {
    await lostLabelChange({ revisions: history });
    expect((await drain(async () => landed(revisions), vi.fn())).skipped).toEqual([
      { title: "One", reason: "changed" },
    ]);
  }
  // A fingerprint stored before sizes were in it: entries match without them, and only a full
  // history counts as cut by the save.
  for (const [revisions, outcome] of [
    [history, { applied: 1 }],
    [[snapshot, ...history.slice(0, -1)], { applied: 1 }],
    [history.slice(0, 5), { applied: 0 }],
  ] as const) {
    await lostLabelChange({ revisions: history });
    const [entry] = listNoteChanges(localStorage, WEBID) as [QueuedNoteChange];
    const parts = JSON.parse(entry.sent?.expected as string);
    parts[9] = parts[9].map((item: unknown[]) => item.slice(0, 3));
    restoreNoteChange(localStorage, {
      ...entry,
      sent: { etag: '"v1"', expected: JSON.stringify(parts) },
    });
    expect(await drain(async () => landed([...revisions]), apply)).toMatchObject(outcome);
  }
  // History entries that aren't entries at all never match.
  for (const [sent, revisions] of [
    [[0], []],
    [[0], [history[0] as StoredNote["revisions"][number]]],
  ] as const) {
    await lostLabelChange();
    const [entry] = listNoteChanges(localStorage, WEBID) as [QueuedNoteChange];
    const parts = JSON.parse(entry.sent?.expected as string);
    parts[9] = sent;
    restoreNoteChange(localStorage, {
      ...entry,
      sent: { etag: '"v1"', expected: JSON.stringify(parts) },
    });
    expect((await drain(async () => landed([...revisions]), vi.fn())).skipped).toEqual([
      { title: "One", reason: "changed" },
    ]);
  }
});

// r10 L10: a pod that gives no new version, and a change queued meanwhile in another tab.
it("never skips the wrong change when the pod gives no new version and another tab queues one", async () => {
  queue([label("A"), label("B")]);
  const applied: string[] = [];
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    applied.push(`${change.type}:${"label" in change ? change.label : ""}`);
    // Another tab, still showing the first version, takes back the label already added.
    if (applied.length === 2) queue(label("A", "removeLabel"));
    return { ...current, etag: null };
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1, failed: 0 });
  expect(applied).toEqual(["addLabel:A", "addLabel:B", "removeLabel:A"]);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  // A change replaced while it was made, before its progress was recorded: what is left can't
  // be worked out, so the entry is kept, marked failed, and nothing more is made.
  queue([label("A"), label("B")]);
  const tangled = vi.fn(async (current: StoredNote, change: NoteChange) => {
    if ("label" in change && change.label === "B") queue(label("B", "removeLabel"));
    return { ...current, etag: null };
  });
  expect(await drain(async () => note(), tangled)).toMatchObject({ applied: 0, failed: 1 });
  expect(tangled).toHaveBeenCalledTimes(2);
  expect(listNoteChanges(localStorage, WEBID)[0]).toMatchObject({
    changes: [label("B", "removeLabel")],
    error: expect.any(String),
  });
});

// Round 7 follow-up: a card that still shows the version the drain started from.
it("adds a change made on the version a drain started from to the entry it is making", async () => {
  queue([label("A"), { type: "archive" }]);
  const moved = "https://pod.example/notes/archive/one.ttl";
  const apply = vi.fn(async (current: StoredNote, change: NoteChange) => {
    if (change.type === "archive") {
      // The card still shows the first version: the change joins the entry and is shown on it.
      queue(label("C"));
      const entries = listNoteChanges(localStorage, WEBID);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.base).toEqual({ url: URL1, etag: '"v1"' });
      expect(hasQueuedChange(projectNoteChanges([note()], entries)[0] as StoredNote)).toBe(true);
      return { ...current, url: moved, location: "archived" as const, etag: '"v3"' };
    }
    return { ...current, etag: current.etag === '"v1"' ? '"v2"' : '"v4"' };
  });
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1, skipped: [] });
  expect(apply.mock.calls.map(([, change]) => change)).toEqual([
    label("A"),
    { type: "archive" },
    label("C"),
  ]);
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("makes nothing more when what is left was cancelled before progress could be recorded", async () => {
  queue([label("A"), { type: "archive" }]);
  const original = proto().setItem;
  let refused = false;
  const setItem = vi.spyOn(proto(), "setItem").mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    if (!refused && value.includes("v2")) {
      refused = true;
      // Another tab, on the first version, takes the archive back as this write is refused.
      queue({ type: "unarchive" });
      throw new Error("full");
    }
    original.call(this, key, value);
  });
  const apply = vi.fn(async (current: StoredNote) => ({ ...current, etag: '"v2"' }));
  expect(await drain(async () => note(), apply)).toMatchObject({ applied: 1, failed: 0 });
  setItem.mockRestore();
  expect(apply).toHaveBeenCalledOnce();
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("leaves changes to notes in another storage untouched", async () => {
  const other = { ...note(), url: "https://elsewhere.example/notes/a.ttl" };
  queueNoteChange(localStorage, {
    webId: WEBID,
    note: other,
    change: { type: "archive" },
    now: new Date(),
    id: "elsewhere-1",
  });
  const read = vi.fn();
  expect(
    await drainNoteChanges({
      storage: localStorage,
      webId: WEBID,
      here: (url) => url.startsWith("https://here.example/"),
      read,
      apply: vi.fn(),
      unreachable: () => false,
      retryFailed: true,
    }),
  ).toEqual({ applied: 0, failed: 0, skipped: [], stopped: false });
  expect(read).not.toHaveBeenCalled();
  expect(listNoteChanges(localStorage, WEBID)).toHaveLength(1);
});

it("never continues a lost label save on a replacement note or altered revision", async () => {
  const before = { instanceId: "this-note", revisions: [revision("r1", "First")] };
  for (const change of [{ instanceId: "new-note" }, { revisions: [revision("r1", "Other")] }]) {
    await lostLabelChange(before);
    const replacement = note({ ...before, ...change, labels: ["Work", "Trip"], etag: '"v2"' });
    const apply = vi.fn();
    expect((await drain(async () => replacement, apply)).skipped).toEqual([
      { title: "One", reason: "changed" },
    ]);
    expect(apply).not.toHaveBeenCalled();
  }
});

it("resumes a lost label save on a note with a repeating reminder", async () => {
  const reminder = {
    reminder: "2026-12-20T09:00:00Z",
    reminderId: "abc",
    repeat: "weekly" as const,
  };
  await lostLabelChange(reminder);
  const landed = note({ ...reminder, labels: ["Work", "Trip"], etag: '"v2"' });
  const apply = vi.fn(async () => note({ etag: '"v3"' }));
  expect(await drain(async () => landed, apply)).toMatchObject({ applied: 1, skipped: [] });
  expect(apply).toHaveBeenCalledExactlyOnceWith(landed, { type: "archive" });
});

it.each([
  "discard",
  "outside",
  "gone",
  "quota",
  "unversioned",
  "weak",
  "discard while confirming",
])("never authorizes deleting the original if the copy cannot be confirmed (%s)", async (failure) => {
  const entry = queue({ type: "archive" });
  const target = note({
    url: "https://pod.example/notes/archive/one-2.ttl",
    location: "archived",
    etag: '"moved"',
  });
  const remove = vi.fn();
  const put = vi.fn();
  const read = vi.fn(async (url: string) => {
    if (url === URL1) return note();
    if (failure === "gone") return undefined;
    if (failure === "discard while confirming") {
      removeNoteChange(localStorage, entry);
      return target;
    }
    return { ...target, etag: failure === "weak" ? 'W/"weak"' : null };
  });
  const result = await drainNoteChanges({
    storage: localStorage,
    webId: WEBID,
    here: (url) => url === URL1 || failure !== "outside",
    read,
    apply: vi.fn(),
    unreachable,
    move: async (_note, _change, progress) => {
      if (failure === "discard") removeNoteChange(localStorage, entry);
      if (failure === "quota")
        vi.spyOn(proto(), "setItem").mockImplementationOnce(() => {
          throw new Error("full");
        });
      progress.prepare(target);
      put();
      const verified = await progress.verify();
      remove();
      return verified;
    },
  });
  expect(remove).not.toHaveBeenCalled();
  expect(result.applied).toBe(0);
  if (failure === "discard" || failure === "quota") expect(put).not.toHaveBeenCalled();
  if (failure === "outside") expect(read).not.toHaveBeenCalledWith(target.url);
  if (failure === "discard" || failure === "discard while confirming")
    expect(listNoteChanges(localStorage, WEBID)).toHaveLength(0);
  else expect(listNoteChanges(localStorage, WEBID)[0]?.error).toBeDefined();
});

it("never deletes a new edit using yesterday's interrupted copy as proof", async () => {
  queue({ type: "archive" });
  const copy = note({
    url: "https://pod.example/notes/archive/one.ttl",
    location: "archived",
    etag: '"archived"',
  });
  const options = {
    storage: localStorage,
    webId: WEBID,
    here: () => true,
    apply: vi.fn(),
    unreachable,
  };
  // The copy landed, but its reply never reached us.
  await drainNoteChanges({
    ...options,
    read: async () => note(),
    move: async (_source, _change, progress) => {
      progress.prepare(copy);
      return lost();
    },
  });
  const remove = vi.fn();
  const result = await drainNoteChanges({
    ...options,
    read: async (url) => {
      if (url !== URL1) return copy;
      // The provider flushes the text draft before returning this read.
      rebaseNoteChanges(localStorage, WEBID, URL1, '"v1"', '"v2"');
      return note({ body: "New words", etag: '"v2"' });
    },
    move: async (source, _change, progress) => {
      const target = await progress.verify();
      remove(source.url, source.etag);
      return target;
    },
  });
  expect(remove).not.toHaveBeenCalled();
  expect(result.applied).toBe(0);
  expect(listNoteChanges(localStorage, WEBID)[0]?.error).toBeDefined();
});
