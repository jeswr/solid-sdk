// AUTHORED-BY Claude Opus 5.5
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { beforeEach, expect, it, vi } from "vitest";
import { NoteConflictError, NoteMoveBlockedError } from "../src/apps/notes/lib/model/errors";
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
