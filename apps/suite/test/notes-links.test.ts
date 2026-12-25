// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { movedNote, noteAddresses, notesLinkingTo } from "../src/apps/notes/lib/links";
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

it("follows a link to a note that was archived since", () => {
  const archived = { url: `${ROOT}archive/trip.ttl` };
  expect(movedNote([note("a"), archived], `${ROOT}trip.ttl`)).toBe(archived);
  expect(movedNote([archived], `${ROOT}other.ttl`)).toBeUndefined();
});
