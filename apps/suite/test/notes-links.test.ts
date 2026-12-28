// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { movedNote, noteAddresses, noteChoices, notesLinkingTo } from "../src/apps/notes/lib/links";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";

const ROOT = "https://pod.example/notes/";
const note = (name: string, body = "", location = "active") => ({
  url: `${ROOT}${name}.ttl`,
  body,
  location,
});

it("knows the addresses a note has in each folder", () => {
  const all = [`${ROOT}a.ttl`, `${ROOT}archive/a.ttl`, `${ROOT}.trash/a.ttl`];
  for (const url of all) expect(noteAddresses(url)).toEqual(all);
  expect(noteAddresses("https://pod.example/docs/a.ttl")).toEqual([
    "https://pod.example/docs/a.ttl",
  ]);
});

it("finds the notes that link here, by chip or by address, also from before a move", () => {
  const target = `${ROOT}archive/trip.ttl`;
  const notes = [
    note("chip", `<p><a data-chip="" href="${ROOT}trip.ttl">Trip</a></p>`),
    note("subject", `<p><a href="${target}#it">Trip</a></p>`),
    note("address", `<p><a href="https://suite.example/notes/n/${encodeRef(target)}">x</a></p>`),
    note("longer", `<p><a href="${ROOT}trip.ttl-2">Another</a></p>`),
    note("words", `<p>${ROOT}trip.ttl</p>`),
    note("deleted", `<p><a href="${target}">x</a></p>`, "trashed"),
    { url: target, body: `<a href="${target}">itself</a>`, location: "archived" },
  ];
  expect(notesLinkingTo(notes, target)).toEqual(notes.slice(0, 3));
});

it("knows a note by its address with a name in it, as a chip gives it", () => {
  expect(noteAddresses("https://pod.example/notes/a.ttl#it")).toEqual(
    noteAddresses("https://pod.example/notes/a.ttl"),
  );
});

it("offers a note that a full folder gave a random ending", () => {
  const same = { url: `${ROOT}archive/trip.ttl` };
  const moved = { url: `${ROOT}archive/trip-${crypto.randomUUID()}.ttl` };
  const longer = { url: `${ROOT}archive/trip-to-york.ttl` };
  expect(noteChoices([same, moved, longer], `${ROOT}trip.ttl`)).toEqual([same, moved]);
});

it("follows a link to a note that was archived since", () => {
  const archived = { url: `${ROOT}archive/trip.ttl` };
  expect(movedNote([note("a"), archived], `${ROOT}trip.ttl`)).toBe(archived);
  expect(movedNote([archived], `${ROOT}other.ttl`)).toBeUndefined();
});

it.each([
  "archive",
  "trash",
] as const)("keeps the address of a renamed note reserved after %s", async (action) => {
  const pod = createDemoPod({ root: "https://pod.example/" });
  const options = {
    fetch: pod.fetch,
    podRoot: "https://pod.example/",
    webId: "https://pod.example/card#me",
  };
  const first = createNotesStore(options);
  const old = await first[action](await first.create({ title: "Travel", body: "Old" }));
  const renamed = await first.save(old, { title: "Last summer" }, old.etag);
  const other = createNotesStore(options);
  const current = await other.create({ title: "Travel", body: "New" });
  const chip = `${current.url}#it`;
  const source = await other.create({ title: "Plans", body: `<a href="${chip}">Travel</a>` });
  const moved = await other[action](current);
  const choices = [renamed, moved, source];
  expect(movedNote(choices, chip)).toBe(moved);
  expect(notesLinkingTo(choices, moved.url)).toEqual([source]);
  expect(notesLinkingTo(choices, renamed.url)).toEqual([]);
  expect(current.url).toBe(`${ROOT}travel-2.ttl`);
  expect(moved.url).toBe(renamed.url.replace("travel.ttl", "travel-2.ttl"));
});

it("prefers an exact address to any possible earlier address, in either order", () => {
  const active = note("trip");
  const archived = note("archive/trip");
  const source = note("link", `<a href="${archived.url}#it">First</a>`);
  const all = [active, archived, source];
  expect(movedNote(all, `${archived.url}#it`)).toBe(archived);
  expect(movedNote([archived, active], active.url)).toBe(active);
  expect(notesLinkingTo(all, active.url)).toEqual([]);
  expect(notesLinkingTo(all, archived.url)).toEqual([source]);
});

it("does not guess which note once used a missing address", () => {
  const url = `${ROOT}trip.ttl`;
  const old = note("archive/trip");
  const another = note("archive/trip-3");
  const source = note("link", `<a href="${url}#it">Trip</a>`);
  const all = [old, another, source];
  expect(movedNote(all, url)).toBeUndefined();
  expect(movedNote([old, note(".trash/trip")], url)).toBeUndefined();
  expect(movedNote([another], url)).toBeUndefined();
  expect(notesLinkingTo(all, old.url)).toEqual([]);
  expect(notesLinkingTo(all, another.url)).toEqual([]);
  expect(movedNote([old, note("archive/trip-photos")], url)).toBe(old);
});
