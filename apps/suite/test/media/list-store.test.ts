// AUTHORED-BY Claude Opus 5.6
import {
  editMediaList,
  type MediaList,
  MediaListChangedError,
  type MediaListData,
  type MediaListEdit,
  MediaListGoneError,
} from "@jeswr/solid-media-log";
import { describe, expect, it, vi } from "vitest";
import { type ListRepository, ListStore } from "../../src/apps/media/state/list-store";

const root = "https://pod.example/media/lists/";
const item = (name: string) => ({
  id: `${root}a#${name}`,
  item: `https://pod.example/media/${name}#work`,
  name,
});
const list = (name = "a", data: Partial<MediaListData> = {}): MediaList => ({
  url: `${root}${name}`,
  etag: '"1"',
  data: { title: "Sundays", purpose: "collection", items: [item("x"), item("y")], ...data },
});
const add = (name: string): MediaListEdit => ({ kind: "add", items: [item(name)] });
/** A pod that holds lists, as another device would also see them. */
function pod(...lists: MediaList[]) {
  const held = new Map(lists.map((entry) => [entry.url, entry]));
  const repository = {
    createList: vi.fn<ListRepository["createList"]>(async (make) => {
      const { purpose } = make(root);
      const url = `${root}${purpose === "up-next" ? purpose : `made-${held.size}`}`;
      const made = { url, etag: '"1"', data: make(url) };
      held.set(url, made);
      return made;
    }),
    editList: vi.fn<ListRepository["editList"]>(async (url, edits) => {
      const before = held.get(url);
      if (!before) throw new MediaListGoneError();
      const after = { ...before, etag: '"2"', data: editMediaList(before.data, edits) };
      held.set(url, after);
      return after;
    }),
    removeList: vi.fn<ListRepository["removeList"]>(async (url) => {
      const deleted = held.get(url) as MediaList;
      held.delete(url);
      return { list: deleted, body: "" };
    }),
    restoreList: vi.fn<ListRepository["restoreList"]>(async ({ list: deleted }) => {
      held.set(deleted.url, deleted);
      return deleted;
    }),
  };
  const store = new ListStore(async () => repository);
  store.reading()({ lists: [...held.values()] });
  const names = (url = `${root}a`) =>
    store
      .getSnapshot()
      .lists.find((entry) => entry.url === url)
      ?.data.items.map(({ name }) => name);
  return { held, repository, store, names };
}

describe("the lists that are open", () => {
  it("shows a change at once, saves it, and tells who listens until they stop", async () => {
    const { store, repository, names } = pod(list());
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    const saving = store.edit(`${root}a`, [add("z")]);
    expect(names()).toEqual(["x", "y", "z"]);
    expect(store.getSnapshot().saving).toBe(1);
    await saving;
    expect(names()).toEqual(["x", "y", "z"]);
    expect(store.getSnapshot()).toMatchObject({ saving: 0, loaded: true });
    expect(repository.editList).toHaveBeenCalledWith(`${root}a`, [add("z")]);
    const calls = heard.mock.calls.length;
    expect(calls).toBeGreaterThan(1);
    stop();
    await store.edit(`${root}a`, []);
    expect(heard).toHaveBeenCalledTimes(calls);
  });
  it("shows a list as it was when a change could not be saved, and goes on with the next", async () => {
    const { store, repository, names } = pod(list());
    repository.editList.mockRejectedValueOnce(new Error("Offline"));
    const failed = expect(store.edit(`${root}a`, [add("z")])).rejects.toThrow("Offline");
    const next = store.edit(`${root}a`, [add("w")]);
    await failed;
    await next;
    expect(names()).toEqual(["x", "y", "w"]);
  });
  it("never shows what could not be saved, such as a list without a name", async () => {
    const { store, repository } = pod(list());
    const unnamed = store.edit(`${root}a`, [{ kind: "details", title: " " }]);
    expect(store.getSnapshot().lists[0]?.data.title).toBe("Sundays");
    await expect(unnamed).rejects.toThrow("Enter a name");
    expect(repository.editList).not.toHaveBeenCalled();
  });
  // Renaming on a phone threw away the description that was written on a laptop.
  it("shows what another device made of a list before that is replaced", async () => {
    const { store, held } = pod(list());
    held.set(`${root}a`, list("a", { description: "Theirs" }));
    const edit = (was: string | undefined) =>
      store.edit(`${root}a`, [
        { kind: "details", description: "Mine", before: { title: "Sundays", description: was } },
      ]);
    await expect(edit(undefined)).rejects.toThrow(MediaListChangedError);
    expect(store.getSnapshot().lists[0]?.data.description).toBe("Theirs");
    await edit("Theirs");
    expect(store.getSnapshot().lists[0]?.data.description).toBe("Mine");
  });
  it("lets go of a list that another device deleted", async () => {
    const { store, held } = pod(list());
    held.clear();
    await expect(store.edit(`${root}a`, [])).rejects.toThrow(MediaListGoneError);
    expect(store.getSnapshot().lists).toEqual([]);
    await expect(store.edit(`${root}a`, [])).rejects.toThrow(MediaListGoneError);
    const again = pod(list());
    again.repository.removeList.mockRejectedValueOnce(new MediaListGoneError());
    await expect(again.store.remove(`${root}a`)).rejects.toThrow(MediaListGoneError);
    expect(again.store.getSnapshot().lists).toEqual([]);
  });
  it("makes, deletes and puts back a list", async () => {
    const { store } = pod();
    const made = await store.create((url) => ({ ...list().data, title: url }));
    expect(store.getSnapshot().lists).toEqual([made]);
    const deleting = store.remove(made.url);
    expect(store.getSnapshot().lists).toEqual([]);
    const restore = await deleting;
    await restore();
    expect(store.getSnapshot().lists).toEqual([made]);
  });
  it("doesn't take an older reading of the pod for the latest", async () => {
    const { store, names } = pod(list());
    const before = store.reading();
    const saving = store.edit(`${root}a`, [add("z")]);
    before({ lists: [list()] });
    expect(names()).toEqual(["x", "y", "z"]);
    const during = store.reading();
    await saving;
    during({ lists: [list()] });
    expect(names()).toEqual(["x", "y", "z"]);
    store.reading()({});
    expect(store.getSnapshot()).toMatchObject({ unavailable: true, lists: [{ url: `${root}a` }] });
    // One that couldn't be read just now stays as it was, beside those that were.
    store.reading()({ lists: [list("b")], listsIncomplete: true });
    expect(store.getSnapshot()).toMatchObject({
      unavailable: true,
      lists: [{ url: `${root}a` }, { url: `${root}b` }],
    });
    store.reading()({ lists: [] });
    expect(store.getSnapshot()).toMatchObject({ unavailable: false, lists: [] });
  });
});

describe("the order for what is next", () => {
  const place = (name: string) => (url: string) => [
    { kind: "add" as const, items: [{ ...item(name), id: `${url}#${name}` }] },
  ];
  const order = (store: ListStore) =>
    store
      .getSnapshot()
      .lists.find(({ data }) => data.purpose === "up-next")
      ?.data.items.map(({ id }) => id);
  it("is begun with the first thing put in it, and shown while it is", async () => {
    const { store, repository } = pod();
    const first = store.editUpNext(place("x"));
    const second = store.editUpNext(place("y"));
    expect(order(store)).toEqual(["urn:up-next#x", "urn:up-next#y"]);
    await Promise.all([first, second]);
    expect(order(store)).toEqual([`${root}up-next#x`, `${root}up-next#y`]);
    expect(repository.createList).toHaveBeenCalledTimes(1);
    expect(repository.editList).toHaveBeenCalledTimes(1);
  });
  // One such change stayed among those being saved, and nothing about lists worked any more.
  it("refuses what can't be kept without holding up anything else", async () => {
    const { store, repository, names } = pod(list(), list("up-next", { purpose: "up-next" }));
    const unsaved = () => [
      { kind: "add" as const, items: [{ id: "new:1#item", item: "new:1", name: "New" }] },
    ];
    await expect(store.editUpNext(unsaved)).rejects.toThrow("can't be put on a list yet");
    expect(store.getSnapshot().saving).toBe(0);
    await store.edit(`${root}a`, [add("z")]);
    expect(names()).toEqual(["x", "y", "z"]);
    // A change that no longer fits, because the list it was for has changed, isn't shown.
    const [first, second] = [
      store.edit(`${root}a`, [{ kind: "details", title: "New" }]),
      store.edit(`${root}a`, [{ kind: "details", title: "Mine", before: { title: "New" } }]),
    ];
    repository.editList.mockRejectedValueOnce(new Error("Offline"));
    await expect(first).rejects.toThrow("Offline");
    await expect(second).rejects.toThrow(MediaListChangedError);
    expect(store.getSnapshot().lists[0]?.data.title).toBe("Sundays");
  });
  it("is begun again when another device deleted it, and otherwise says what went wrong", async () => {
    const { store, held, repository } = pod(list("up-next", { purpose: "up-next" }));
    held.clear();
    await store.editUpNext(place("z"));
    expect(order(store)).toEqual([`${root}up-next#z`]);
    repository.editList.mockRejectedValueOnce(new Error("Offline"));
    await expect(store.editUpNext(place("w"))).rejects.toThrow("Offline");
    expect(order(store)).toEqual([`${root}up-next#z`]);
  });
});
