// AUTHORED-BY Claude Opus 5.6
import {
  editMediaList,
  type MediaEntry,
  type MediaList,
  type MediaListData,
  type MediaRecord,
} from "@jeswr/solid-media-log";
import { describe, expect, it } from "vitest";
import { addedAt, localDay } from "../../src/apps/media/lib/added";
import {
  collections,
  leaveUpNext,
  listCount,
  listHref,
  listItemOf,
  listsWith,
  listText,
  missingFrom,
  moveListed,
  moveUpNext,
  settledWorks,
  suggestTitles,
  takeOut,
  upNext,
  upNextList,
  viewList,
  workIndex,
} from "../../src/apps/media/lib/lists";

const root = "https://pod.example/media/";
const url = `${root}lists/up-next`;
const film = (id: string, data: Partial<MediaEntry> = {}): MediaRecord => ({
  id: `${root}${id}`,
  url: `${root}${id}`,
  etag: '"1"',
  data: { title: id.toUpperCase(), kind: "film", status: "want", ...data },
});
const listOf = (records: readonly MediaRecord[], data: Partial<MediaListData> = {}) => ({
  title: "To watch with Sam",
  purpose: "collection" as const,
  items: records.map((record) => listItemOf(url, record)),
  ...data,
});
const saved = (data: MediaListData, at = url): MediaList => ({ url: at, etag: '"1"', data });
const ids = (records: readonly MediaRecord[]) => records.map(({ data }) => data.title).join("");

describe("lists beside the shelf", () => {
  const [a, b] = [film("a"), film("b", { status: "finished", finished: "2026-01-01" })];
  it("tells the lists that people made from the order for what is next, by name", () => {
    const lists = [
      saved(listOf([], { title: "Sundays" }), "1"),
      saved(listOf([], { purpose: "up-next" }), "2"),
      saved(listOf([], { title: "best of 2026" }), "3"),
    ];
    expect(collections(lists).map(({ data }) => data.title)).toEqual(["best of 2026", "Sundays"]);
    expect(upNextList(lists)?.url).toBe("2");
    expect(listHref({ url })).toBe(`/media/list?ref=${encodeURIComponent(url)}`);
  });
  it("shows an item that left the shelf by the name it had", () => {
    const data = listOf([a, b, film("gone")]);
    data.items.push({ id: `${url}#x`, item: `${root}x#work` });
    const view = viewList(data, [a, b]);
    expect(view.items.map(({ title, finished }) => [title, finished])).toEqual([
      ["A", false],
      ["B", true],
      ["GONE", false],
      ["Untitled", false],
    ]);
    expect(view.items[2]?.record).toBeUndefined();
    expect(listCount(view)).toBe("4 titles · 1 finished");
    expect(listCount(viewList(listOf([a]), [a]))).toBe("1 title");
    expect(listCount(viewList(listOf([]), []))).toBe("Nothing on it yet");
  });
  it("counts a work as finished when another log of it is", () => {
    const again = film("again", { title: "B" });
    expect(viewList(listOf([again]), [again, b]).finished).toBe(1);
  });
  it("knows an imported original after it was changed here", () => {
    const original = { ...film("n"), id: "https://pod.example/netflix/1#it", url: null };
    const mine = film("n", { origin: original.id });
    expect(viewList(listOf([original]), [original]).items[0]?.record).toBe(original);
    expect(viewList(listOf([original]), [mine]).items[0]?.record).toBe(mine);
    expect(workIndex([mine]).get(mine.id)).toBe(mine);
  });
  it("finds the lists of a work, and what a list lacks, once for each work", () => {
    const again = film("again", { title: "B", status: "in-progress" });
    const list = saved(listOf([b, film("gone")]));
    expect(listsWith([list], again, [a, b, again])).toMatchObject([{ item: { name: "B" } }]);
    expect(listsWith([list], a, [a, b, again])).toEqual([]);
    expect(missingFrom(list.data, [a, again, { ...a }], [a, b, again])).toEqual([a]);
  });
  it("takes items out and puts them back, and moves one after another", () => {
    const data = listOf([a, b, film("c")]);
    const { edits, undo } = takeOut(data, [data.items[1]?.id as string]);
    const without = editMediaList(data, edits);
    expect(without.items.map(({ name }) => name)).toEqual(["A", "C"]);
    expect(editMediaList(without, undo).items).toEqual(data.items);
    const order = (from: number, to: number) =>
      editMediaList(data, moveListed(data, from, to))
        .items.map(({ name }) => name)
        .join("");
    expect([order(0, 2), order(2, 0), order(0, 1), order(1, 1), order(9, 0)]).toEqual([
      "BCA",
      "CAB",
      "BAC",
      "ABC",
      "ABC",
    ]);
  });
  it("finds titles while someone types, those that begin with it first", () => {
    const shelf = [
      film("1", { title: "The Orchard" }),
      film("2", { title: "Orchard Road" }),
      film("3", { title: "Tidewrack", creator: "Inês Orchard" }),
      film("4", { title: "Zero" }),
    ];
    const found = (query: string, most?: number) =>
      suggestTitles(shelf, query, most).map(({ data }) => data.title);
    expect(found("orchard")).toEqual(["Orchard Road", "The Orchard", "Tidewrack"]);
    expect(found("ines")).toEqual(["Tidewrack"]);
    expect(found("orchard", 1)).toEqual(["Orchard Road"]);
    expect(found("  ")).toEqual([]);
  });
  it("is copied as text with its notes, but never a private note", () => {
    const shelf = [film("a", { creator: "Mira Ash", year: 2026, privateNote: "Secret" }), b];
    const data = listOf(shelf, { description: "For Sunday." });
    data.items[1] = { ...listItemOf(url, b), note: "His idea" };
    expect(listText(data, viewList(data, shelf))).toBe(
      "To watch with Sam\nFor Sunday.\n\n1. A (Mira Ash, 2026)\n2. B: His idea",
    );
    expect(listText(listOf([]), viewList(listOf([]), []))).toBe("To watch with Sam\n");
  });
});

describe("what is next", () => {
  const day = (id: string, date: number) =>
    film(id, { added: new Date(Date.UTC(2026, 0, date)).toISOString() });
  const wanted = [day("a", 1), day("b", 2), day("c", 3), day("d", 4)];
  const [a, b, c, d] = wanted as [MediaRecord, MediaRecord, MediaRecord, MediaRecord];
  const next = (...records: MediaRecord[]) => listOf(records, { purpose: "up-next" });
  const move = (
    list: MediaListData | undefined,
    from: number,
    to: number,
    shown?: MediaRecord[],
  ) => {
    const order = upNext(wanted, list);
    const edits = moveUpNext(order, shown ?? order, from, to, list);
    const after = editMediaList(list ?? next(), edits?.(url) ?? []);
    return [ids(upNext(wanted, after)), after.items.map(({ name }) => name).join("")];
  };
  it("follows the person's order, then the latest addition", () => {
    expect(ids(upNext(wanted, undefined))).toBe("DCBA");
    expect(ids(upNext([c, a, d, b], undefined))).toBe("DCBA");
    expect(ids(upNext(wanted, next(a, film("gone"), c)))).toBe("ACDB");
    const seen = { ...a, data: { ...a.data, status: "finished" as const } };
    expect(ids(upNext([seen, b], next(a, b)))).toBe("B");
    expect(ids(upNext([film("y"), film("x")], undefined))).toBe("XY");
  });
  it("writes only as much of the order as the person decided", () => {
    // To the front: nothing else has a place yet.
    expect(move(undefined, 3, 0)).toEqual(["ADCB", "A"]);
    // To the third place: what stands above it has a place now too.
    expect(move(undefined, 0, 2)).toEqual(["CBDA", "CBD"]);
    expect(move(next(a, b), 0, 1)).toEqual(["BADC", "BA"]);
    expect(move(next(a, b), 3, 1)).toEqual(["ACBD", "ACB"]);
    expect(move(next(a, b), 0, 3)).toEqual(["BDCA", "BDCA"]);
    expect(move(next(a, b), 1, 1)).toEqual(["ABDC", "AB"]);
    expect(move(next(a, b), 9, 1)).toEqual(["ABDC", "AB"]);
  });
  it("moves within the part that is in view, such as only books", () => {
    // DCBA with only C and A in view: A goes before C, and D stays first.
    expect(move(undefined, 1, 0, [c, a])).toEqual(["DACB", "DA"]);
    expect(move(undefined, 0, 1, [c, a])).toEqual(["DBAC", "DBAC"]);
    expect(moveUpNext([a], [a, b], 0, 0, undefined)).toBeUndefined();
    expect(move(next(film("gone"), a), 0, 1, [a])).toEqual(["ADCB", "AGONE"]);
  });
  it("leaves out what is still being saved, and doesn't move it", () => {
    const saving: MediaRecord = { ...film("s", { added: "2027-01-01" }), id: "new:1", url: null };
    // Saving, D, C, B, A: C goes to the top, below what has no address yet.
    const order = upNext([...wanted, saving], undefined);
    expect(moveUpNext(order, order, 0, 2, undefined)).toBeUndefined();
    const edits = moveUpNext(order, order, 2, 1, undefined)?.(url) ?? [];
    const after = editMediaList(next(), edits);
    expect(after.items.map(({ name }) => name)).toEqual(["C"]);
  });
  it("lets go of what was started, and undoes that in place", () => {
    const list = next(a, b, c);
    const leaving = leaveUpNext(list, b);
    const without = editMediaList(list, leaving?.edits(url) ?? []);
    expect(without.items.map(({ name }) => name)).toEqual(["A", "C"]);
    expect(editMediaList(without, leaving?.undo(url) ?? []).items).toEqual(list.items);
    // The list had not been saved yet, so its items get names of the file they come to.
    const undone = leaveUpNext(list, b)?.undo("https://other.example/list")[0];
    expect(undone).toMatchObject({
      items: [
        { at: 1, item: { id: expect.stringMatching(/^https:\/\/other\.example\/list#item-/) } },
      ],
    });
    expect(leaveUpNext(list, d)).toBeUndefined();
    expect(leaveUpNext(undefined, d)).toBeUndefined();
  });
  it("names what is no longer wanted, but not what it can't find", () => {
    const seen = { ...a, data: { ...a.data, status: "finished" as const } };
    expect(settledWorks(next(a, b, film("gone")), [seen, b])).toEqual([`${a.url}#work`]);
    expect(settledWorks(undefined, [])).toEqual([]);
  });
});
it("takes the day of an instant where the person is", () => {
  expect(localDay("2026-07-01T23:30:00.000Z")).toBe("2026-07-02");
  expect(localDay("")).toBe("");
  expect(addedAt(film("a"))).toBe("");
});
