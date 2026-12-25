// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type Deck,
  DeckConflictError,
  type DeckRepository,
  DeckVersionError,
  newDeck,
  newSlide,
  type StoredDeck,
} from "@jeswr/solid-slides";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SlidesStore } from "../../src/apps/slides/state/slides-store";

const container = "https://pod.example/slides/";
const item = (name = "Original"): StoredDeck => ({
  url: `${container}one.ttl`,
  etag: '"1"',
  deck: newDeck(name, new Date(0)),
});
function setup(decks = [item()]) {
  const repo = {
    container,
    create: vi.fn(async (deck: Deck) => ({ url: `${container}created.ttl`, etag: '"2"', deck })),
    save: vi.fn(async (current: StoredDeck, deck: Deck) => ({ ...current, etag: '"2"', deck })),
    remove: vi.fn(async () => {}),
  } as unknown as DeckRepository;
  const report = vi.fn();
  const persist = vi.fn();
  const store = new SlidesStore(repo, decks, report, persist);
  return { store, repo, report, persist };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe("serial optimistic deck saves", () => {
  it("publishes immediately, debounces, uses latest content and persists pending drafts", async () => {
    const { store, repo, persist } = setup();
    const changed = vi.fn();
    const off = store.subscribe(changed);
    store.edit(item().url, newDeck("First"));
    store.edit(item().url, newDeck("Latest"));
    expect(store.getSnapshot().decks[0]?.deck.name).toBe("Latest");
    expect(repo.save).not.toHaveBeenCalled();
    expect(JSON.parse(persist.mock.calls.at(-1)?.[0] as string).drafts[0].deck.name).toBe("Latest");
    await vi.advanceTimersByTimeAsync(650);
    expect(repo.save).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().pending).toBe(0);
    expect(changed).toHaveBeenCalled();
    off();
    store.dispose();
  });
  it("maps temporary identifiers to actual returned URLs, preserving edits made during creation", async () => {
    const { store, repo } = setup([]);
    let finish!: (value: StoredDeck) => void;
    vi.mocked(repo.create).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const url = store.add(newDeck("Before"));
    const save = store.flush();
    expect(store.flush()).toBe(save);
    store.edit(url, newDeck("During"));
    finish({ url: `${container}actual.ttl`, etag: '"2"', deck: newDeck("Before") });
    await save;
    expect(store.resolveUrl(url)).toBe(`${container}actual.ttl`);
    expect(store.getSnapshot().decks[0]?.deck.name).toBe("During");
    await store.flush();
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${container}actual.ttl`, etag: '"2"' }),
      expect.objectContaining({ name: "During" }),
      false,
    );
    store.edit(url, newDeck("After"));
    await store.flush(true);
    expect(store.getSnapshot().pending).toBe(0);
    store.dispose();
  });
  it("retains failed edits for retry and keeps newer edits after an earlier save finishes", async () => {
    const { store, repo, report } = setup();
    vi.mocked(repo.save).mockRejectedValueOnce(new Error("offline"));
    store.edit(item().url, newDeck("Unsaved"));
    await store.flush();
    expect(store.getSnapshot()).toMatchObject({ pending: 1, error: true });
    expect(report).toHaveBeenCalled();
    await store.flush();
    expect(store.getSnapshot()).toMatchObject({ pending: 0, error: false });
    let finish!: (value: StoredDeck) => void;
    vi.mocked(repo.save).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    store.edit(item().url, newDeck("A"));
    const saving = store.flush();
    store.edit(item().url, newDeck("B"));
    finish({ ...item("A"), etag: '"3"' });
    await saving;
    expect(store.getSnapshot().decks[0]?.deck.name).toBe("B");
    expect(store.getSnapshot().pending).toBe(1);
    await store.flush();
    store.dispose();
  });
  it("keeps both sides of a conflict, durably, and can save a copy or use the pod version", async () => {
    const { store, repo, persist } = setup();
    store.edit(item().url, newDeck("Mine"));
    vi.mocked(repo.save).mockRejectedValueOnce(
      new DeckConflictError(newDeck("Mine"), item("Remote")),
    );
    await store.flush();
    expect(store.getSnapshot().decks[0]?.deck.name).toBe("Remote");
    expect(store.getSnapshot().conflict?.local.name).toBe("Mine");
    const copy = setup([item("Remote")]);
    copy.store.restore(persist.mock.calls.at(-1)?.[0] as string);
    expect(copy.store.getSnapshot().conflict?.local.name).toBe("Mine");
    const url = store.resolveConflict(true);
    expect(url).toBeTruthy();
    expect(store.getSnapshot().decks[0]?.deck.name).toBe("Mine (your copy)");
    await store.flush();
    copy.store.resolveConflict(false);
    expect(copy.store.getSnapshot().conflict).toBeNull();
    expect(copy.store.resolveConflict(true)).toBeUndefined();
    store.dispose();
    copy.store.dispose();
  });
  it("restores only valid scoped drafts, reports corruption and survives unavailable device storage", async () => {
    const { store, report } = setup();
    store.restore("invalid");
    expect(report).toHaveBeenCalled();
    store.restore(
      JSON.stringify([
        item("Recovered"),
        { ...item(), url: "https://elsewhere.example/a" },
        { ...item(), etag: null },
      ]),
    );
    expect(store.getSnapshot().decks[0]?.deck.name).toBe("Recovered");
    await store.flush();
    const blocked = new SlidesStore(setup().repo, [item()], report, () => {
      throw Error("quota");
    });
    blocked.edit(item().url, newDeck("Still usable"));
    expect(report).toHaveBeenCalledWith(expect.stringContaining("storage is full"));
    await blocked.flush();
    store.dispose();
    blocked.dispose();
  });
});
describe("delete with undo", () => {
  it("updates the library at once and can undo before the delayed delete", async () => {
    const { store, repo } = setup();
    store.remove(item().url);
    expect(store.getSnapshot().decks).toEqual([]);
    expect(store.undo(item().url)).toBe(true);
    expect(store.getSnapshot().decks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(repo.remove).not.toHaveBeenCalled();
    store.remove("unknown");
    expect(store.undo("unknown")).toBe(false);
    store.dispose();
  });
  it("deletes after the undo window and restores on failure", async () => {
    const { store, repo, report } = setup();
    vi.mocked(repo.remove).mockRejectedValueOnce(new Error("denied"));
    store.remove(item().url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(store.getSnapshot().decks).toHaveLength(1);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("restored"));
    store.remove(item().url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(store.getSnapshot().decks).toHaveLength(0);
    store.dispose();
  });
  it("handles drafts deleted before saving, pending edits undone, and creations deleted in flight", async () => {
    const { store, repo } = setup([]);
    const url = store.add(newDeck());
    store.remove(url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(repo.remove).not.toHaveBeenCalled();
    expect(store.getSnapshot().pending).toBe(0);
    const draft = store.add(newDeck("Undo me"));
    store.remove(draft);
    store.undo(draft);
    await store.flush();
    let finish!: (value: StoredDeck) => void;
    vi.mocked(repo.create).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const last = store.add(newDeck("Last"));
    const save = store.flush();
    store.remove(last);
    finish({ ...item("Last"), url: `${container}new.ttl` });
    await save;
    await vi.advanceTimersByTimeAsync(6000);
    expect(repo.remove).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${container}new.ttl` }),
    );
    store.dispose();
  });
  it("saves the last edits before the file goes to Trash, also after a reload", async () => {
    const { store, repo, persist } = setup();
    store.edit(item().url, newDeck("Edited"));
    store.remove(item().url);
    const saved = persist.mock.calls.at(-1)?.[0] as string;
    await vi.advanceTimersByTimeAsync(6000);
    const edited = expect.objectContaining({ name: "Edited" });
    expect(vi.mocked(repo.save).mock.lastCall?.[1]).toEqual(edited);
    expect(repo.remove).toHaveBeenCalledWith(expect.objectContaining({ deck: edited }));
    expect(store.getSnapshot().pending).toBe(0);
    const next = setup();
    next.store.restore(saved);
    // Edits that can't be saved come back with the presentation.
    vi.mocked(next.repo.save).mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(6000);
    expect(next.repo.remove).not.toHaveBeenCalled();
    expect(next.store.getSnapshot().decks[0]?.deck.name).toBe("Edited");
    store.dispose();
    next.store.dispose();
  });
  // The next visit used to stop at saving, so what belonged to the presentation stayed shared.
  it("carries on with a deletion that a closing page interrupted after the last save", async () => {
    const { store, repo, persist } = setup();
    vi.mocked(repo.remove).mockReturnValueOnce(new Promise(() => {}));
    store.edit(item().url, newDeck("Edited"));
    const written = () => persist.mock.calls.at(-1)?.[0] as string;
    store.remove(item().url);
    const unsaved = written();
    await vi.advanceTimersByTimeAsync(6000);
    const once = setup([]);
    once.store.restore(written());
    await vi.advanceTimersByTimeAsync(6000);
    expect(once.repo.save).not.toHaveBeenCalled();
    expect(once.repo.remove).toHaveBeenCalledOnce();
    // Even if that wasn't written down: the file is in Trash, so there is nothing to save.
    const late = setup([]);
    vi.mocked(late.repo.save).mockRejectedValue(
      Object.assign(new Error("gone"), { code: "not-found" }),
    );
    late.store.restore(unsaved);
    await vi.advanceTimersByTimeAsync(6000);
    expect(late.repo.remove).toHaveBeenCalledOnce();
    expect(late.report).not.toHaveBeenCalled();
    expect(late.store.getSnapshot().decks).toEqual([]);
    once.store.dispose();
    late.store.dispose();
  });
  it("moves a file once, and can't take it back while it moves", async () => {
    const { store, repo, report } = setup();
    const move = deferred<void>();
    vi.mocked(repo.remove).mockReturnValueOnce(move.promise);
    store.remove(item().url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(store.undo(item().url)).toBe(false);
    expect(store.getSnapshot().decks).toEqual([]);
    const closed = store.dispose();
    move.resolve();
    await closed;
    expect(repo.remove).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });
  it("restores deletion intents across navigation", async () => {
    const { store, persist } = setup();
    store.remove(item().url);
    const saved = persist.mock.calls.at(-1)?.[0] as string;
    store.dispose();
    const next = setup();
    next.store.restore(saved);
    expect(next.store.getSnapshot().decks).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(6000);
    expect(next.repo.remove).toHaveBeenCalled();
    next.store.dispose();
  });
});
it("sends a separate keepalive flight during a normal save and coalesces teardown duplicates", async () => {
  const { store, repo } = setup();
  let ordinary!: (value: StoredDeck) => void;
  let emergency!: (value: StoredDeck) => void;
  vi.mocked(repo.save)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          ordinary = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          emergency = resolve;
        }),
    );
  const draft = newDeck("Latest");
  store.edit(item().url, draft);
  const first = store.flush();
  const exit = store.flush(true);
  expect(exit).not.toBe(first);
  expect(store.flush(true)).toBe(exit);
  emergency({ ...item(), deck: draft, etag: '"2"' });
  await exit;
  ordinary({ ...item(), deck: draft, etag: '"2"' });
  await first;
  expect(store.getSnapshot().pending).toBe(0);
  store.dispose();
});
it("keeps an unsaved creation durable when an unload cannot complete its two-step create", async () => {
  const { store, repo } = setup([]);
  let finish!: (value: StoredDeck) => void;
  vi.mocked(repo.create).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  store.add(newDeck());
  const first = store.flush();
  await store.flush(true);
  expect(repo.create).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot().pending).toBe(1);
  finish(item());
  await first;
  store.dispose();
});
it("reconciles a duplicate-save conflict when the pod already holds the latest local draft", async () => {
  const { store, repo } = setup();
  const draft = newDeck("Already saved");
  store.edit(item().url, draft);
  const actual = store.getSnapshot().decks[0] as StoredDeck;
  vi.mocked(repo.save).mockRejectedValueOnce(
    new DeckConflictError(draft, { ...actual, etag: '"2"' }),
  );
  await store.flush();
  expect(store.getSnapshot().conflict).toBeNull();
  expect(store.getSnapshot().pending).toBe(0);
  store.dispose();
});
it("keeps edits typed while a conflict is being processed in the local copy (review L1)", async () => {
  const { store, repo } = setup();
  store.edit(item().url, newDeck("Mine"));
  const remote = item("Remote");
  let typed = false;
  // The store reads the pod's deck after it has noted the local one; typing lands then.
  const racing = {
    ...remote,
    get deck() {
      if (!typed) {
        typed = true;
        store.edit(item().url, newDeck("Mine, still typing"));
      }
      return remote.deck;
    },
  };
  vi.mocked(repo.save).mockRejectedValueOnce(new DeckConflictError(newDeck("Mine"), racing));
  await store.flush();
  expect(typed).toBe(true);
  expect(store.getSnapshot().conflict?.local.name).toBe("Mine, still typing");
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("Remote");
  store.dispose();
});
it("ignores corrupt deletion intents and preserves other records while restoring or editing", async () => {
  const second = { ...item("Other"), url: `${container}two.ttl` };
  const { store } = setup([item(), second]);
  store.restore(
    JSON.stringify({
      drafts: [],
      trash: [
        { url: "https://elsewhere.example/", deadline: 100 },
        { url: item().url, deadline: "bad" },
      ],
    }),
  );
  store.edit(item().url, newDeck("One"));
  expect(store.getSnapshot().decks[1]?.deck.name).toBe("Other");
  store.remove(item().url);
  store.undo(item().url);
  await store.flush();
  store.dispose();
  const plain = new SlidesStore(setup().repo, [], vi.fn());
  plain.add(newDeck());
  await plain.flush();
  plain.dispose();
});
it("waits for a creation before a delayed deletion and can remove orphan dirty keys", async () => {
  const { store, repo } = setup([]);
  let finish!: (value: StoredDeck) => void;
  vi.mocked(repo.create).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const url = store.add(newDeck());
  const pending = store.flush();
  store.remove(url);
  await vi.advanceTimersByTimeAsync(6000);
  finish(item());
  await pending;
  await Promise.resolve();
  expect(repo.remove).toHaveBeenCalled();
  store.edit("unknown", newDeck());
  await store.flush();
  expect(store.getSnapshot().pending).toBe(0);
  store.dispose();
});
it("keeps a deleted deck's conflicting draft safe without changing other presentations", async () => {
  const { store, repo } = setup([item(), { ...item("Other"), url: `${container}other.ttl` }]);
  let fail!: (error: Error) => void;
  vi.mocked(repo.save).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  store.edit(item().url, newDeck("Unsaved"));
  const saving = store.flush();
  store.remove(item().url);
  fail(new DeckConflictError(newDeck("Unsaved"), item("Remote")));
  await saving;
  expect(store.getSnapshot().conflict?.local.name).toBe("Unsaved");
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("Other");
  store.undo(item().url);
  store.dispose();
});
it("honours undo while an expired deletion waits for its in-flight save", async () => {
  const { store, repo } = setup();
  let finish!: (value: StoredDeck) => void;
  vi.mocked(repo.save).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  store.edit(item().url, newDeck("Pending"));
  const saving = store.flush();
  store.remove(item().url);
  await vi.advanceTimersByTimeAsync(6000);
  store.undo(item().url);
  finish({ ...item("Pending"), etag: '"2"' });
  await saving;
  await Promise.resolve();
  expect(repo.remove).not.toHaveBeenCalled();
  expect(store.getSnapshot().decks).toHaveLength(1);
  store.dispose();
});

const other = (name = "Other"): StoredDeck => ({ ...item(name), url: `${container}two.ttl` });
const withImage = (deck: Deck, image: string): Deck => ({
  ...deck,
  slides: deck.slides.map((slide) => ({ ...slide, image, layout: "image" as const })),
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
describe("overlapping saves", () => {
  it("queues a hidden-tab keepalive save behind the save in flight instead of racing it", async () => {
    const { store, repo } = setup();
    const first = deferred<StoredDeck>();
    vi.mocked(repo.save).mockImplementationOnce(() => first.promise);
    store.edit(item().url, newDeck("A"));
    const saving = store.flush();
    store.edit(item().url, newDeck("B"));
    const hidden = store.flush(true, false);
    expect(store.flush(true, false)).toBe(hidden);
    expect(repo.save).toHaveBeenCalledTimes(1);
    first.resolve({ ...item("A"), etag: '"2"' });
    await saving;
    await hidden;
    expect(repo.save).toHaveBeenCalledTimes(2);
    expect(repo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ etag: '"2"' }),
      expect.objectContaining({ name: "B" }),
      true,
    );
    expect(store.getSnapshot()).toMatchObject({ pending: 0, conflict: null });
    // Nothing left to save: the queued flush finishes without another request.
    const idle = deferred<StoredDeck>();
    vi.mocked(repo.save).mockImplementationOnce(() => idle.promise);
    store.edit(item().url, newDeck("C"));
    const last = store.flush();
    const queued = store.flush(true, false);
    idle.resolve({ ...item("C"), etag: '"3"' });
    await last;
    await queued;
    expect(repo.save).toHaveBeenCalledTimes(3);
    store.dispose();
  });
  it("continues from its own earlier snapshot after a 412 instead of reporting a false conflict", async () => {
    const { store, repo, report } = setup();
    const first = deferred<StoredDeck>();
    const a = newDeck("A");
    vi.mocked(repo.save)
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async (_current, deck) => {
        // The page-teardown flight lost the race to the ordinary save of A.
        throw new DeckConflictError(deck, { ...item("A"), deck: a, etag: '"2"' });
      });
    store.edit(item().url, a);
    const saving = store.flush();
    store.edit(item().url, newDeck("B"));
    const exit = store.flush(true);
    await exit;
    expect(repo.save).toHaveBeenCalledTimes(3);
    expect(repo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ etag: '"2"' }),
      expect.objectContaining({ name: "B" }),
      true,
    );
    first.resolve({ ...item("A"), deck: a, etag: '"2"' });
    await saving;
    expect(store.getSnapshot().conflict).toBeNull();
    expect(report).not.toHaveBeenCalled();
    store.dispose();
  });
  it("still reports a conflict when the pod holds someone else's version", async () => {
    const { store, repo } = setup();
    vi.mocked(repo.save).mockImplementation(async (_current, deck) => {
      throw new DeckConflictError(deck, { ...item("Theirs"), etag: '"9"' });
    });
    store.edit(item().url, newDeck("Mine"));
    await store.flush();
    expect(repo.save).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().conflict?.local.name).toBe("Mine");
    // Until the person has answered, nothing else is taken over.
    const read = vi.fn();
    Object.assign(repo, { read });
    await store.refresh(item().url);
    expect(read).not.toHaveBeenCalled();
    store.dispose();
  });
  it("stops retrying its own versions after a bounded number of attempts", async () => {
    const { store, repo } = setup();
    let firstSent: Deck | undefined;
    let edits = 0;
    vi.mocked(repo.save).mockImplementation(async (current, deck) => {
      firstSent ??= deck;
      // Keep editing while the pod keeps answering with the first snapshot this store sent.
      store.edit(item().url, newDeck(`Mine-${++edits + 1}`));
      throw new DeckConflictError(deck, { ...current, deck: firstSent, etag: '"5"' });
    });
    store.edit(item().url, newDeck("Mine-1"));
    await store.flush();
    expect(repo.save).toHaveBeenCalledTimes(3);
    expect(store.getSnapshot().conflict?.local.name).toBe("Mine-4");
    store.dispose();
  });
  /** A store whose presentation has two slides, and the same saved by someone else meanwhile. */
  const shared = () => {
    const slides = ["one", "two"].map((id, position) => ({ ...newSlide(id), title: id, position }));
    const from = { ...item(), deck: { ...item().deck, slides } };
    const titled = (deck: Deck, id: string, title: string): Deck => ({
      ...deck,
      slides: deck.slides.map((slide) => (slide.id === id ? { ...slide, title } : slide)),
    });
    const made = setup([from, { ...item("Another"), url: `${container}two.ttl` }]);
    const read = vi.fn();
    Object.assign(made.repo, { read });
    const titles = () => made.store.getSnapshot().decks[0]?.deck.slides.map(({ title }) => title);
    const theirs = (title = "Theirs", etag = '"9"') => ({
      ...from,
      etag,
      deck: titled(from.deck, "two", title),
    });
    return { ...made, from, titled, read, titles, theirs };
  };
  it("saves over someone else's version with both changes in it, and undoes only its own", async () => {
    const { store, repo, from, titled, titles, theirs, report } = shared();
    vi.mocked(repo.save).mockImplementationOnce(async (_current, deck) => {
      throw new DeckConflictError(deck, theirs());
    });
    store.edit(from.url, titled(from.deck, "one", "Mine"));
    await store.flush();
    expect(repo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ etag: '"9"' }),
      expect.anything(),
      false,
    );
    expect(titles()).toEqual(["Mine", "Theirs"]);
    expect(store.getSnapshot()).toMatchObject({ pending: 0, conflict: null });
    expect(report).not.toHaveBeenCalled();
    store.undoEdit(from.url);
    expect(titles()).toEqual(["one", "Theirs"]);
    store.redoEdit(from.url);
    expect(titles()).toEqual(["Mine", "Theirs"]);
    store.dispose();
  });
  it("shows what someone else saved, but never over an edit not saved yet", async () => {
    const { store, from, titled, read, titles, theirs } = shared();
    read.mockResolvedValue(theirs());
    await store.refresh(from.url);
    expect(titles()).toEqual(["one", "Theirs"]);
    // The same version again, and a presentation that isn't open, change nothing.
    const shown = store.getSnapshot();
    await store.refresh(from.url);
    await store.refresh(`${container}other.ttl`);
    expect(store.getSnapshot()).toBe(shown);
    // An edit made while the pod was being asked stays.
    read.mockImplementationOnce(async () => {
      store.edit(from.url, titled(from.deck, "one", "Mine"));
      return theirs("Later", '"10"');
    });
    await store.refresh(from.url);
    expect(titles()).toEqual(["Mine", "two"]);
    read.mockClear();
    await store.refresh(from.url);
    expect(read).not.toHaveBeenCalled();
    store.dispose();
  });
  it("forgets steps that someone else's change has overtaken", async () => {
    const { store, from, titled, read, titles, theirs } = shared();
    store.edit(from.url, titled(from.deck, "two", "Mine"));
    await store.flush();
    read.mockResolvedValue(theirs());
    await store.refresh(from.url);
    expect(titles()).toEqual(["one", "Theirs"]);
    expect(store.canUndoEdit(from.url)).toBe(false);
    store.dispose();
  });
  it("explains when the pod gives no strong version to save with", async () => {
    const { store, repo, report } = setup();
    vi.mocked(repo.save).mockRejectedValueOnce(new DeckVersionError());
    store.edit(item().url, newDeck("Weak"));
    await store.flush();
    expect(store.getSnapshot()).toMatchObject({ error: true, pending: 1 });
    expect(report).toHaveBeenCalledWith(expect.stringContaining("can't save over it safely"));
    store.dispose();
  });
});
describe("several conflicts", () => {
  it("keeps one conflict per presentation and resolves them one at a time, durably", async () => {
    const { store, repo, persist } = setup([item(), other()]);
    vi.mocked(repo.save).mockImplementation(async (current, deck) => {
      throw new DeckConflictError(deck, {
        ...current,
        deck: newDeck(`${current.url.endsWith("one.ttl") ? "One" : "Two"} remote`),
        etag: '"9"',
      });
    });
    store.edit(item().url, newDeck("One mine"));
    store.edit(other().url, newDeck("Two mine"));
    await store.flush();
    await store.flush();
    expect(store.getSnapshot().conflicts.map((entry) => entry.local.name)).toEqual([
      "One mine",
      "Two mine",
    ]);
    expect(store.getSnapshot().conflict?.local.name).toBe("One mine");
    const saved = persist.mock.calls.at(-1)?.[0] as string;
    const copy = setup([item(), other()]);
    copy.store.restore(saved);
    expect(copy.store.getSnapshot().conflicts).toHaveLength(2);
    expect(store.resolveConflict(true)).toBeTruthy();
    expect(store.getSnapshot().conflict?.local.name).toBe("Two mine");
    expect(store.resolveConflict(false)).toBeUndefined();
    expect(store.getSnapshot().conflicts).toEqual([]);
    expect(store.getSnapshot().decks.map((entry) => entry.deck.name)).toContain(
      "One mine (your copy)",
    );
    store.dispose();
    copy.store.dispose();
  });
  it("keeps the first local copy and the later one as a separate unsaved copy", async () => {
    const { store, repo, persist } = setup();
    const first = {
      url: item().url,
      local: newDeck("First edits"),
      remote: { ...item("Remote 1"), etag: '"5"' },
    };
    const second = {
      ...first,
      local: newDeck("Later"),
      remote: { ...item("Remote 2"), etag: '"6"' },
    };
    const elsewhere = {
      url: other().url,
      local: newDeck("Elsewhere"),
      remote: { ...other("Remote 3"), etag: '"7"' },
    };
    // The same record restored twice (say, `conflicts` and the legacy `conflict`) adds no copy.
    store.restore(JSON.stringify({ conflicts: [elsewhere, first, first], conflict: second }));
    expect(store.getSnapshot().conflicts).toHaveLength(2);
    expect(store.getSnapshot().decks.map((entry) => entry.deck.name)).toEqual([
      "Later (your copy)",
      "Original",
    ]);
    expect(store.getSnapshot().pending).toBe(1);
    const saved = JSON.parse(persist.mock.calls.at(-1)?.[0] as string);
    expect(saved.drafts).toEqual([expect.objectContaining({ unsaved: true })]);
    expect(store.resolveConflict(false)).toBeUndefined();
    expect(store.getSnapshot().conflict?.local.name).toBe("First edits");
    expect(store.getSnapshot().conflict?.remote.deck.name).toBe("Remote 2");
    expect(JSON.parse(persist.mock.calls.at(-1)?.[0] as string).conflicts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(650);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Later (your copy)" }),
    );
    expect(repo.save).not.toHaveBeenCalled();
    store.dispose();
  });
  it("keeps different local edits from a repeated live conflict as an unsaved copy", async () => {
    const { store, repo } = setup();
    vi.mocked(repo.save).mockImplementation(async (current, deck) => {
      throw new DeckConflictError(deck, { ...current, deck: newDeck("Theirs"), etag: '"9"' });
    });
    store.edit(item().url, newDeck("First try"));
    await store.flush();
    store.edit(item().url, newDeck("Second try"));
    await store.flush();
    expect(store.getSnapshot().conflicts).toHaveLength(1);
    expect(store.getSnapshot().conflict?.local.name).toBe("First try");
    expect(store.getSnapshot().decks.map((entry) => entry.deck.name)).toContain(
      "Second try (your copy)",
    );
    await vi.advanceTimersByTimeAsync(650);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Second try (your copy)" }),
    );
    store.dispose();
  });
});
describe("draft recovery", () => {
  it("restores every valid entry even when one is undecodable", async () => {
    const { store, report } = setup([item(), other()]);
    store.restore(
      JSON.stringify({
        drafts: [
          { ...item(), deck: { name: "broken" } },
          { ...other(), deck: newDeck("Recovered") },
          "not an entry",
        ],
        conflicts: [{ url: item().url, local: {}, remote: item() }],
        trash: [{ url: item().url, deadline: Date.now() + 6000, item: { url: item().url } }],
      }),
    );
    expect(store.getSnapshot().decks.find((entry) => entry.url === other().url)?.deck.name).toBe(
      "Recovered",
    );
    expect(store.getSnapshot().pending).toBe(1);
    expect(store.getSnapshot().conflicts).toEqual([]);
    expect(store.getSnapshot().decks).toHaveLength(2);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("saved draft"));
    report.mockClear();
    store.restore(JSON.stringify(null));
    expect(report).toHaveBeenCalledTimes(1);
    store.dispose();
  });
  it("exposes presentations the listing could not open", () => {
    const repo = setup().repo;
    const broken = [{ url: `${container}bad.ttl`, reason: "invalid" as const }];
    const store = new SlidesStore(repo, [], vi.fn(), vi.fn(), broken);
    expect(store.getSnapshot().broken).toEqual(broken);
    expect(setup().store.getSnapshot().broken).toEqual([]);
  });
});
describe("cleanup", () => {
  it("carries out a confirmed deletion on dispose instead of dropping it", async () => {
    const { store, repo } = setup();
    store.remove(item().url);
    store.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(repo.remove).toHaveBeenCalledWith(expect.objectContaining({ url: item().url }));
    await vi.advanceTimersByTimeAsync(6000);
    expect(repo.remove).toHaveBeenCalledTimes(1);
  });
  it("never deletes an image when a deck is deleted", async () => {
    const own = `${container}11111111-1111-4111-8111-111111111111-own.png`;
    const shared = `${container}22222222-2222-4222-8222-222222222222-shared.png`;
    const first = { ...item(), deck: withImage(newDeck("A"), own) };
    first.deck.slides.push({ ...first.deck.slides[0], id: "second", image: shared } as never);
    const second = { ...other(), deck: withImage(newDeck("B"), shared) };
    const { store, repo } = setup([first, second]);
    store.remove(first.url);
    store.remove(second.url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(store.getSnapshot().decks).toEqual([]);
    // Deleting a deck removes only the presentation files: no other repository call is made.
    expect(vi.mocked(repo.remove).mock.calls.map(([removed]) => removed.url)).toEqual([
      first.url,
      second.url,
    ]);
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
    expect(Object.keys(repo).sort()).toEqual(["container", "create", "remove", "save"]);
    store.dispose();
  });
});
describe("unsaved creations", () => {
  it("saves and deletes a real file named like a draft instead of re-creating it", async () => {
    const real: StoredDeck = { ...item("Real"), url: `${container}draft-real.ttl` };
    const { store, repo, persist } = setup([real]);
    store.edit(real.url, newDeck("Edited"));
    expect(JSON.parse(persist.mock.calls.at(-1)?.[0] as string).drafts[0].unsaved).toBeUndefined();
    await store.flush();
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ url: real.url }),
      expect.objectContaining({ name: "Edited" }),
      false,
    );
    // A restored record without the unsaved flag is an update too.
    const next = setup([real]);
    next.store.restore(JSON.stringify({ drafts: [{ ...real, deck: newDeck("Restored") }] }));
    await next.store.flush();
    expect(next.repo.create).not.toHaveBeenCalled();
    expect(next.repo.save).toHaveBeenCalledTimes(1);
    store.remove(real.url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(repo.remove).toHaveBeenCalledWith(expect.objectContaining({ url: real.url }));
    store.dispose();
    next.store.dispose();
  });
  it("restores unsaved creations, including deleted ones, by their flag", async () => {
    const { store, persist } = setup([]);
    const kept = store.add(newDeck("Kept"));
    const gone = store.add(newDeck("Gone"));
    store.remove(gone);
    const saved = persist.mock.calls.at(-1)?.[0] as string;
    expect(JSON.parse(saved).drafts).toEqual([
      expect.objectContaining({ url: kept, unsaved: true }),
    ]);
    expect(JSON.parse(saved).trash).toEqual([
      expect.objectContaining({ url: gone, unsaved: true }),
    ]);
    const next = setup([]);
    next.store.restore(saved);
    next.store.undo(gone);
    await next.store.flush();
    expect(next.repo.create).toHaveBeenCalledTimes(2);
    expect(next.repo.save).not.toHaveBeenCalled();
    const last = setup([]);
    last.store.restore(saved);
    await vi.advanceTimersByTimeAsync(6000);
    // The deleted creation never reached the pod, so nothing is deleted there.
    expect(last.repo.remove).not.toHaveBeenCalled();
    expect(last.repo.create).toHaveBeenCalledTimes(1);
    store.dispose();
    next.store.dispose();
    last.store.dispose();
  });
});
it("saves the other presentations in this pod when one of them can't be saved", async () => {
  const { store, repo } = setup([item(), other()]);
  vi.mocked(repo.save).mockImplementation(async (current, deck) => {
    if (current.url === item().url) throw new DeckVersionError();
    return { ...current, deck };
  });
  store.edit(item().url, newDeck("Stuck"));
  store.edit(other().url, newDeck("Fine"));
  await store.flush();
  expect(store.getSnapshot().pending).toBe(1);
  expect(repo.save).toHaveBeenCalledTimes(2);
  await store.dispose();
});
it("waits for a presentation to have its address, and says when it still has none", async () => {
  const { store, repo } = setup([]);
  vi.mocked(repo.create).mockRejectedValueOnce(new Error("offline"));
  vi.mocked(repo.create).mockRejectedValueOnce(new Error("offline"));
  const url = store.add(newDeck("New"));
  await expect(store.whenSaved(url)).resolves.toBeUndefined();
  await expect(store.whenSaved(url)).resolves.toBe(`${container}created.ttl`);
  await expect(store.whenSaved(url)).resolves.toBe(`${container}created.ttl`);
  await store.dispose();
});
it("swaps a presentation's pictures for its own copies without adding an undo step", async () => {
  const { store } = setup([
    {
      ...item(),
      deck: {
        ...newDeck("A"),
        slides: [
          { ...newSlide("a"), image: "https://a.example/1.png" },
          { ...newSlide("b"), image: "https://a.example/2.png" },
          newSlide("c"),
        ],
      },
    },
  ]);
  store.replacePictures(item().url, new Map([["https://a.example/1.png", `${container}own.png`]]));
  expect(store.getSnapshot().decks[0]?.deck.slides.map((slide) => slide.image)).toEqual([
    `${container}own.png`,
    "https://a.example/2.png",
    undefined,
  ]);
  expect(store.getSnapshot().pending).toBe(1);
  expect(store.canUndoEdit(item().url)).toBe(false);
  store.replacePictures("https://pod.example/slides/gone.ttl", new Map());
  expect(store.getSnapshot().pending).toBe(1);
  await store.dispose();
});
it("keeps to a presentation's own copies of pictures when an edit is undone or redone", async () => {
  // Undo used to bring back the addresses that the copies were made from.
  const theirs = "https://a.example/1.png";
  const own = `${container}own.png`;
  const deck = { ...newDeck("A"), slides: [{ ...newSlide("a"), image: theirs }] };
  const { store } = setup([{ ...item(), deck }]);
  const { url } = item();
  const image = () => store.getSnapshot().decks[0]?.deck.slides[0]?.image;
  store.edit(url, { ...deck, name: "B" });
  store.edit(url, { ...deck, name: "C" });
  store.undoEdit(url);
  store.replacePictures(url, new Map([[theirs, own]]));
  expect(image()).toBe(own);
  store.undoEdit(url);
  expect(image()).toBe(own);
  store.redoEdit(url);
  store.redoEdit(url);
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("C");
  expect(image()).toBe(own);
  await store.dispose();
});
it("undoing the deletion of a slide never takes back what someone else wrote on it since", async () => {
  // The deleted slide used to come back as it was, over the other person's words.
  const [a, b] = [newSlide("a"), newSlide("b")];
  const deck = { ...newDeck("Plan", new Date(0)), slides: [a, b] };
  const { store, repo } = setup([{ ...item(), deck }]);
  const { url } = item();
  const theirs = { ...deck, slides: [a, { ...b, position: 1, body: "Theirs" }] };
  store.edit(url, { ...deck, slides: [a] });
  vi.mocked(repo.save).mockRejectedValueOnce(
    new DeckConflictError(deck, { url, etag: '"5"', deck: theirs }),
  );
  await store.flush();
  const body = () => store.getSnapshot().decks[0]?.deck.slides[1]?.body;
  expect(body()).toBe("Theirs");
  store.undoEdit(url);
  expect(body()).toBe("Theirs");
  await store.dispose();
});
describe("edit history", () => {
  const url = item().url;
  const named = (store: SlidesStore) => store.getSnapshot().decks[0]?.deck.name;
  it("undoes and redoes edits as ordinary autosaved changes", async () => {
    const { store, repo } = setup();
    const changed = vi.fn();
    store.subscribe(changed);
    expect([store.canUndoEdit(url), store.canRedoEdit(url)]).toEqual([false, false]);
    expect(store.undoEdit(url)).toBeUndefined();
    expect(store.redoEdit(url)).toBeUndefined();
    expect(store.undoEdit(`${container}missing.ttl`)).toBeUndefined();
    store.edit(url, newDeck("First"));
    store.edit(url, newDeck("Second"));
    await store.flush();
    expect(store.getSnapshot().pending).toBe(0);
    changed.mockClear();
    const step = store.undoEdit(url);
    expect(step?.before.name).toBe("Second");
    expect(step?.after.name).toBe("First");
    expect(named(store)).toBe("First");
    expect(changed).toHaveBeenCalled();
    expect(store.getSnapshot().pending).toBe(1);
    expect([store.canUndoEdit(url), store.canRedoEdit(url)]).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(650);
    expect(repo.save).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ name: "First" }),
      false,
    );
    expect(store.undoEdit(url)?.after.name).toBe("Original");
    expect(store.canUndoEdit(url)).toBe(false);
    expect(store.redoEdit(url)?.after.name).toBe("First");
    expect(store.redoEdit(url)?.after.name).toBe("Second");
    expect(store.canRedoEdit(url)).toBe(false);
    store.undoEdit(url);
    store.edit(url, newDeck("Branch"));
    expect(store.canRedoEdit(url)).toBe(false);
    expect(store.undoEdit(url)?.after.name).toBe("First");
    store.dispose();
  });
  it("joins rapid typing in one field into one step and separates pauses and other fields", () => {
    const { store } = setup();
    for (const name of ["T", "Ty", "Typ"]) {
      store.edit(url, newDeck(name), "name");
      vi.advanceTimersByTime(200);
    }
    vi.advanceTimersByTime(1000);
    store.edit(url, newDeck("Typed"), "name");
    store.edit(url, newDeck("Typed!"), "s1:title");
    expect(store.undoEdit(url)?.after.name).toBe("Typed");
    expect(store.undoEdit(url)?.after.name).toBe("Typ");
    expect(store.undoEdit(url)?.after.name).toBe("Original");
    expect(store.canUndoEdit(url)).toBe(false);
    store.dispose();
  });
  it("keeps one presentation's history apart from another's and never persists it", () => {
    const other: StoredDeck = { ...item("Other"), url: `${container}two.ttl` };
    const { store, persist } = setup([item(), other]);
    store.edit(url, newDeck("Changed"));
    expect(store.canUndoEdit(other.url)).toBe(false);
    expect(store.undoEdit(other.url)).toBeUndefined();
    expect(named(store)).toBe("Changed");
    expect(Object.keys(JSON.parse(persist.mock.calls.at(-1)?.[0] as string)).sort()).toEqual([
      "conflicts",
      "drafts",
      "trash",
    ]);
    store.dispose();
  });
  it("follows a new presentation from its temporary address to the saved one", async () => {
    const { store } = setup([]);
    const draft = store.add(newDeck("Before"));
    expect(store.isSaved(draft)).toBe(false);
    store.edit(draft, newDeck("After"));
    await store.flush();
    expect(store.isSaved(draft)).toBe(true);
    expect(store.isSaved(`${container}created.ttl`)).toBe(true);
    expect(store.canUndoEdit(draft)).toBe(true);
    expect(store.canUndoEdit(`${container}created.ttl`)).toBe(true);
    expect(store.undoEdit(draft)?.after.name).toBe("Before");
    expect(store.getSnapshot().decks[0]?.url).toBe(`${container}created.ttl`);
    expect(store.redoEdit(`${container}created.ttl`)?.after.name).toBe("After");
    store.dispose();
  });
  it("clears the history when the pod's version replaces the deck after a conflict", async () => {
    const { store, repo } = setup();
    const remote = { ...item("Remote"), etag: '"9"' };
    store.edit(url, newDeck("Mine"));
    vi.mocked(repo.save).mockRejectedValueOnce(new DeckConflictError(newDeck("Mine"), remote));
    await store.flush();
    expect(named(store)).toBe("Remote");
    expect([store.canUndoEdit(url), store.canRedoEdit(url)]).toEqual([false, false]);
    expect(store.undoEdit(url)).toBeUndefined();
    expect(named(store)).toBe("Remote");
    // The kept copy is a new presentation with a history of its own.
    const copy = store.resolveConflict(true) as string;
    expect(store.canUndoEdit(copy)).toBe(false);
    store.edit(url, newDeck("Onward"));
    expect(store.undoEdit(url)?.after.name).toBe("Remote");
    store.dispose();
  });
  it("keeps the history through a reconciled duplicate save and an undo made mid-save", async () => {
    const { store, repo } = setup();
    let finish!: (value: StoredDeck) => void;
    vi.mocked(repo.save).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    store.edit(url, newDeck("Mine"));
    const saving = store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.undoEdit(url)?.after.name).toBe("Original");
    finish({ ...item("Mine"), etag: '"2"' });
    await saving;
    // The undo landed after the save started, so it is still pending and saves next.
    expect(named(store)).toBe("Original");
    expect(store.getSnapshot().pending).toBe(1);
    await store.flush();
    expect(repo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ etag: '"2"' }),
      expect.objectContaining({ name: "Original" }),
      false,
    );
    expect(store.canRedoEdit(url)).toBe(true);
    store.dispose();
  });
  it("keeps the history while a deletion can be undone and drops it once deleted", async () => {
    const { store } = setup();
    store.edit(url, newDeck("Changed"));
    await store.flush();
    store.remove(url);
    store.undo(url);
    expect(store.undoEdit(url)?.after.name).toBe("Original");
    await store.flush();
    store.remove(url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(store.canUndoEdit(url)).toBe(false);
    expect(store.canRedoEdit(url)).toBe(false);
    store.dispose();
  });
});
describe("presentations outside the collection", () => {
  const url = "https://alice.example/slides/plan.ttl";
  const theirs = (canWrite?: boolean, name = "Plan"): StoredDeck => ({
    url,
    etag: '"7"',
    deck: newDeck(name, new Date(0)),
    ...(canWrite === undefined ? {} : { canWrite }),
  });
  const names = (store: SlidesStore) => store.getSnapshot().decks.map((entry) => entry.deck.name);
  const parked = (name = "Mine") =>
    JSON.stringify({ drafts: [{ url, etag: '"6"', deck: newDeck(name) }] });
  const refusal = (code: string) => Object.assign(new Error("no"), { code });

  it("edits and saves one that can be changed, and ignores edits to one that can't", async () => {
    const { store, repo } = setup();
    store.adopt(theirs(true));
    store.edit(url, newDeck("Together"));
    await store.flush();
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ url, etag: '"7"' }),
      expect.objectContaining({ name: "Together" }),
      false,
    );
    expect(store.canUndoEdit(url)).toBe(true);
    // Its owner has since made it view only.
    store.adopt(theirs(false));
    store.edit(url, newDeck("Refused"));
    expect(names(store)).toEqual(["Plan", "Original"]);
    expect(store.undoEdit(url)).toBeUndefined();
    store.remove(url);
    expect(names(store)).toEqual(["Plan", "Original"]);
    await store.dispose();
    expect(repo.remove).not.toHaveBeenCalled();
  });
  it("keeps unsaved edits in place when the same presentation is opened again", async () => {
    const { store } = setup([]);
    store.adopt(theirs());
    store.edit(url, newDeck("Typing"));
    store.adopt(theirs(undefined, "Newer"));
    expect(names(store)).toEqual(["Typing"]);
    await store.dispose();
  });
  it("brings back edits left on this device only once the presentation is opened again", async () => {
    const { store, repo, persist } = setup([]);
    store.restore(parked());
    await vi.advanceTimersByTimeAsync(2000);
    // Until then its pod isn't asked for anything, and the edits stay on the device.
    expect(repo.save).not.toHaveBeenCalled();
    expect(names(store)).toEqual([]);
    expect(JSON.parse(persist.mock.lastCall?.[0]).drafts).toHaveLength(1);
    store.adopt(theirs(true));
    expect(names(store)).toEqual(["Mine"]);
    await vi.advanceTimersByTimeAsync(700);
    // Saved against the version they were made to, so a change since is noticed.
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ etag: '"6"', canWrite: true }),
      expect.objectContaining({ name: "Mine" }),
      false,
    );
    await store.dispose();
    const silent = setup([]);
    silent.store.restore(parked());
    silent.store.adopt(theirs());
    expect(silent.store.getSnapshot().decks[0]).not.toHaveProperty("canWrite");
    await silent.store.dispose();
  });
  it("offers those edits as a copy when the presentation can now only be viewed", async () => {
    const { store, repo } = setup([]);
    expect(store.keepParked(url)).toBeUndefined();
    store.restore(parked());
    store.adopt(theirs(false));
    expect(names(store)).toEqual(["Plan"]);
    expect(store.parkedDraft(url)?.name).toBe("Mine");
    const copy = store.keepParked(url) as string;
    expect(copy.startsWith(container)).toBe(true);
    expect(store.parkedDraft(url)).toBeUndefined();
    await store.flush();
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Mine (your copy)" }));
    await store.dispose();
  });
  it("says when a pod refuses a save, keeps the edits, and moves them to a copy when asked", async () => {
    for (const code of ["unauthenticated", "forbidden"]) {
      const { store, repo, report } = setup([]);
      vi.mocked(repo.save).mockRejectedValue(refusal(code));
      store.adopt(theirs());
      expect(store.keepRefused(url)).toBeUndefined();
      store.edit(url, newDeck("Mine"));
      await store.flush();
      await store.flush();
      expect(store.getSnapshot()).toMatchObject({ refused: [url], pending: 1, error: true });
      expect(names(store)).toEqual(["Mine"]);
      expect(report).not.toHaveBeenCalled();
      const copy = store.keepRefused(url) as string;
      expect(store.getSnapshot().refused).toEqual([]);
      expect(names(store)).toEqual(["Mine (your copy)"]);
      await store.flush();
      expect(store.resolveUrl(copy)).toBe(`${container}created.ttl`);
      await store.dispose();
    }
  });
  it("clears a refusal once a save goes through, or the presentation is opened again", async () => {
    const { store, repo } = setup([]);
    vi.mocked(repo.save).mockRejectedValueOnce(refusal("forbidden"));
    store.adopt(theirs());
    store.edit(url, newDeck("Mine"));
    await store.flush();
    await store.flush();
    expect(store.getSnapshot()).toMatchObject({ refused: [], pending: 0, error: false });
    await store.dispose();
  });
  it("lets a newer version replace a refusal, keeping the edits to choose from", async () => {
    const { store, repo } = setup([]);
    vi.mocked(repo.save)
      .mockRejectedValueOnce(refusal("forbidden"))
      .mockRejectedValueOnce(new DeckConflictError(newDeck("Mine"), theirs(true, "Newer")));
    store.adopt(theirs());
    store.edit(url, newDeck("Mine"));
    await store.flush();
    await store.flush();
    expect(store.getSnapshot()).toMatchObject({
      refused: [],
      conflict: { local: { name: "Mine" } },
    });
    expect(names(store)).toEqual(["Newer"]);
    await store.dispose();
  });
  it("still saves this account's own presentations when another pod is unreachable", async () => {
    const { store, repo, report } = setup();
    vi.mocked(repo.save).mockImplementation(async (current, deck) => {
      if (current.url === url) throw new Error("offline");
      return { ...current, deck };
    });
    store.adopt(theirs());
    store.edit(url, newDeck("Theirs"));
    store.edit(item().url, newDeck("Ours"));
    await store.flush();
    expect(repo.save).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().pending).toBe(1);
    await store.dispose();
  });
  // The save that was turned away used to end the round, and what was typed meanwhile waited for
  // the next edit.
  it("goes on saving other presentations while one is refused", async () => {
    const { store, repo } = setup();
    const first = Promise.withResolvers<StoredDeck>();
    vi.mocked(repo.save).mockImplementation(async (current, deck) => {
      if (current.url === url) throw refusal("forbidden");
      return deck.name === "Hello" ? first.promise : { ...current, deck };
    });
    store.adopt(theirs());
    store.edit(url, newDeck("Theirs"));
    store.edit(item().url, newDeck("Hello"));
    await vi.advanceTimersByTimeAsync(650);
    store.edit(item().url, newDeck("Hello world"));
    await vi.advanceTimersByTimeAsync(650);
    first.resolve({ ...item(), deck: newDeck("Hello") });
    await vi.advanceTimersByTimeAsync(650);
    expect(repo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: item().url }),
      expect.objectContaining({ name: "Hello world" }),
      false,
    );
    expect(store.getSnapshot()).toMatchObject({ refused: [url], pending: 1 });
    // The refused one alone is not sent again and again.
    const sent = vi.mocked(repo.save).mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(repo.save).toHaveBeenCalledTimes(sent);
    await store.dispose();
  });
  it("restores a conflict about one, and refuses stored addresses that aren't web addresses", () => {
    const { store, report } = setup([]);
    store.restore(
      JSON.stringify({
        drafts: [{ url: "javascript:alert(1)", etag: '"1"', deck: newDeck("x") }],
        conflicts: [{ url, local: newDeck("Mine"), remote: theirs() }],
      }),
    );
    expect(store.getSnapshot().conflict).toMatchObject({ url, local: { name: "Mine" } });
    expect(report).toHaveBeenCalledTimes(1);
  });
});
it("says whether the pod has every edit, before an earlier version replaces them", async () => {
  const { store, repo } = setup([item()]);
  const { url } = item();
  await expect(store.settle(url)).resolves.toBe(true);
  expect(repo.save).not.toHaveBeenCalled();
  store.edit(url, newDeck("Edited"));
  // Going back used to continue after a failed save, and what was on screen was kept nowhere.
  vi.mocked(repo.save).mockRejectedValue(new Error("offline"));
  await expect(store.settle(url)).resolves.toBe(false);
  vi.mocked(repo.save).mockImplementation(async (current, deck) => ({ ...current, deck }));
  await expect(store.settle(url)).resolves.toBe(true);
  await store.dispose();
});
