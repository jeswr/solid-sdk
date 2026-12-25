// AUTHORED-BY Claude Opus 5.6
// What a request is really about, and what its app needs, read from the owner's own files.

import { serialize } from "@jeswr/rdf-serialize";
import { buildDocument } from "@jeswr/solid-docs/document";
import { buildAlbum, buildPhoto } from "@jeswr/solid-photos";
import { serializeWorkbook } from "@jeswr/solid-sheets";
import { buildDeck, newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { createTracker } from "../src/apps/tasks/lib/model/tracker";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { AskedPartsError, askedCompanions, readAskedItem } from "../src/shell/share/asked-item";
import { ALICE, createWacPod, ROOT } from "./forms-pod";

async function world() {
  const made = createWacPod();
  await made.ready;
  const put = (path: string, body: string, type = "text/turtle") =>
    made.pod.fetch(`${ROOT}${path}`, { method: "PUT", headers: { "content-type": type }, body });
  return { ...made, session: made.session(), put };
}
type World = Awaited<ReturnType<typeof world>>;
const text = (url: string, title: string, body = "", parts = {}) =>
  serialize([
    ...buildDocument(url, { title, body, format: "text/html", creator: ALICE, ...parts }),
  ]);
const folder = { link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' };
const look = (made: World, path: string) => readAskedItem(made.session, `${ROOT}${path}`);

it("names a document, a note and a plain file as the owner sees them", async () => {
  const made = await world();
  await made.put("docs/a1.ttl", await text(`${ROOT}docs/a1.ttl`, "Trip plan"));
  await made.put("notes/n1.ttl", await text(`${ROOT}notes/n1.ttl`, "  "));
  await made.put("files/Annual%20report.pdf", "x", "application/pdf");
  expect(await look(made, "docs/a1.ttl")).toEqual({
    url: `${ROOT}docs/a1.ttl`,
    thing: "document",
    name: "Trip plan",
    href: `/docs/d/${encodeRef(`${ROOT}docs/a1.ttl`)}`,
  });
  expect(await look(made, "notes/n1.ttl")).toMatchObject({ thing: "note", name: "Untitled note" });
  expect(await look(made, "files/Annual%20report.pdf")).toMatchObject({
    thing: "file",
    name: "Annual report.pdf",
    href: `/drive/p/${encodeRef(`${ROOT}files/Annual%20report.pdf`)}`,
  });
  expect(await look(made, "files/")).toMatchObject({ thing: "folder", name: "files" });
});

it("strips a title of characters that hide or reorder it, and shortens it", async () => {
  const made = await world();
  await made.put("docs/a.ttl", await text(`${ROOT}docs/a.ttl`, `Plan\u202Egnp.${"x".repeat(150)}`));
  const { name } = await look(made, "docs/a.ttl");
  expect(name).toMatch(/^Plangnp\.x+…$/);
  expect(Array.from(name)).toHaveLength(80);
});

it("falls back to the file it is when it isn't what its folder suggests", async () => {
  const made = await world();
  await made.put("docs/other.ttl", "<#a> <#b> <#c>.");
  expect(await look(made, "docs/other.ttl")).toMatchObject({
    thing: "file",
    name: "other.ttl",
    href: `/drive/p/${encodeRef(`${ROOT}docs/other.ttl`)}`,
  });
});

// It used to be called a file, without the warning that a folder shares everything in it.
it("calls a folder one, even where its app keeps something else", async () => {
  const made = await world();
  await made.put("sheets/plain/letter.txt", "x", "text/plain");
  await made.put("photos/albums/a/b.txt", "x", "text/plain");
  for (const path of ["sheets/plain/", "photos/albums/a/"])
    expect(await look(made, path)).toMatchObject({
      thing: "folder",
      href: `/drive/f/${encodeRef(ROOT + path)}`,
    });
});

it("says when nothing is there, and rejects when it can't look", async () => {
  const made = await world();
  expect(await look(made, "docs/gone.ttl")).toMatchObject({ name: "gone.ttl", missing: true });
  const down = { ...made.session, fetch: vi.fn(async () => Promise.reject(new Error("offline"))) };
  await expect(readAskedItem(down as PodSession, `${ROOT}docs/a.ttl`)).rejects.toThrow();
});

it("reads an item once for everything that shows it together", async () => {
  const made = await world();
  await made.put("files/a.txt", "x", "text/plain");
  await Promise.all([look(made, "files/a.txt"), look(made, "files/a.txt")]);
  expect(made.requests.filter(({ url }) => url.endsWith("a.txt"))).toHaveLength(1);
});

it("adds the folder a document keeps its changes in, in the same role", async () => {
  const made = await world();
  const url = `${ROOT}docs/a1.ttl`;
  await made.put(
    "docs/a1.ttl",
    await text(url, "Plan", "", {
      updateLog: `${ROOT}docs/a1/updates/`,
      assets: `${ROOT}docs/a1/assets/`,
      comments: `${ROOT}docs/a1/comments/`,
    }),
  );
  await made.pod.fetch(`${ROOT}docs/a1/`, {
    method: "PUT",
    headers: folder,
  });
  expect(await askedCompanions(made.session, url, "editor")).toEqual([
    { url: `${ROOT}docs/a1/`, role: "editor" },
  ]);
});

it("adds a note's own pictures to read, and no file elsewhere that the note points at", async () => {
  const made = await world();
  const url = `${ROOT}notes/n1.ttl`;
  const pictures = [
    `${ROOT}notes/media/a.png`,
    `${ROOT}private/passport.png`,
    "https://bob.example/x.png",
  ];
  await made.put(
    "notes/n1.ttl",
    await text(url, "Note", pictures.map((src) => `<img src="${src}" alt="">`).join("")),
  );
  expect(await askedCompanions(made.session, url, "editor")).toEqual([
    { url: `${ROOT}notes/media/a.png`, role: "viewer" },
  ]);
});

it("adds the pictures uploaded to a presentation, and no other file a slide shows", async () => {
  const made = await world();
  const url = `${ROOT}slides/one.ttl`;
  const upload = `${ROOT}slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-one.ttl-plot.png`;
  const slides = [upload, `${ROOT}private/passport.png`].map((image, position) => ({
    ...newSlide(`${position}`),
    position,
    image,
  }));
  const deck = { ...newDeck("Kickoff", new Date(0)), slides };
  await made.put("slides/one.ttl", await serialize([...buildDeck(url, deck)]));
  expect(await look(made, "slides/one.ttl")).toMatchObject({
    thing: "presentation",
    name: "Kickoff",
  });
  expect(await askedCompanions(made.session, url, "editor")).toEqual([
    { url: upload, role: "viewer" },
  ]);
});

it("adds a project's tasks in the same role", async () => {
  const made = await world();
  expect(await askedCompanions(made.session, `${ROOT}tasks/projects/home.ttl`, "viewer")).toEqual([
    { url: `${ROOT}tasks/projects/home/`, role: "viewer" },
  ]);
});

it("adds nothing to a plain file, a folder or a spreadsheet, whose folder holds everything", async () => {
  const made = await world();
  for (const path of ["files/a.txt", "files/", "sheets/w1/"])
    expect(await askedCompanions(made.session, `${ROOT}${path}`, "viewer")).toEqual([]);
});

it("refuses to guess when the parts can't be read", async () => {
  const made = await world();
  await expect(
    askedCompanions(made.session, `${ROOT}notes/gone.ttl`, "viewer"),
  ).rejects.toBeInstanceOf(AskedPartsError);
});

it("names a project and a spreadsheet by the names their apps show", async () => {
  const made = await world();
  const project = `${ROOT}tasks/projects/home.ttl`;
  const { dataset } = createTracker(
    project,
    "House move",
    `${ROOT}tasks/projects/home/`,
    [],
    new Date(),
  );
  await made.put("tasks/projects/home.ttl", await serialize([...dataset]));
  expect(await look(made, "tasks/projects/home.ttl")).toMatchObject({
    thing: "project",
    name: "House move",
    href: `/tasks/p/${encodeRef(project)}`,
  });
  const date = new Date("2026-12-01T00:00:00Z");
  await made.put(
    "sheets/w1/index.ttl",
    await serializeWorkbook(`${ROOT}sheets/w1/`, {
      title: "Trip budget",
      creator: ALICE,
      created: date,
      modified: date,
      sheets: [{ number: 1, name: "Budget" }],
    }),
  );
  expect(await look(made, "sheets/w1/")).toMatchObject({
    thing: "spreadsheet",
    name: "Trip budget",
    href: `/sheets/s/${encodeRef(`${ROOT}sheets/w1/`)}`,
  });
});

it("adds an album's own photos with their files, and nothing an album merely lists", async () => {
  const made = await world();
  const photo = (id: string) => ({
    name: "Beach",
    contentUrl: `${ROOT}photos/originals/${id}.jpg`,
    thumbnailUrl: `${ROOT}photos/thumbs/${id}.webp`,
    keywords: [],
    exif: {},
  });
  const item = `${ROOT}photos/items/p1.ttl`;
  await made.put("photos/items/p1.ttl", await serialize([...buildPhoto(item, photo("p1"))]));
  const album = `${ROOT}photos/albums/a1.ttl`;
  await made.put(
    "photos/albums/a1.ttl",
    await serialize([
      ...buildAlbum(album, {
        name: "Summer",
        members: [`${item}#it`, `${ROOT}private/passport.ttl#it`],
      }),
    ]),
  );
  expect(await look(made, "photos/albums/a1.ttl")).toMatchObject({
    thing: "album",
    name: "Summer",
  });
  expect(await look(made, "photos/items/p1.ttl")).toMatchObject({ thing: "photo", name: "Beach" });
  const files = [photo("p1").contentUrl, photo("p1").thumbnailUrl].map((url) => ({
    url,
    role: "viewer",
  }));
  expect(await askedCompanions(made.session, album, "viewer")).toEqual([
    { url: item, role: "viewer" },
    ...files,
  ]);
  expect(await askedCompanions(made.session, item, "editor")).toEqual(files);
});
