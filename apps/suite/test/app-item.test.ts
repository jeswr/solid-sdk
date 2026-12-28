// AUTHORED-BY Claude Opus 5.6
import { suiteApps } from "@jeswr/suite-ui";
import { expect, it } from "vitest";
import { APPS, appItemPage, sharedItemPage } from "@/lib/app-item";
import { chatPage, chatRoomOf } from "@/lib/chat-link";
import { suitePageFor } from "@/lib/pod-links";
import { encodeIdentifierRef, encodeRef } from "@/lib/refs";

it("knows every app of the suite", () => {
  expect([...APPS].sort()).toEqual(suiteApps.map(({ slug }) => slug).sort());
});

const POD = "https://alice.example/";
const ROOM = `${POD}chat/rooms/team/`;
const THEIRS = "https://bob.example/pod/chat/rooms/team/";
const MEMBER = `members/${"0a".repeat(16)}/`;

it.each([ROOM, THEIRS])("opens a room, its description or one of its days in Chat: %s", (room) => {
  const page = `/chat/r/${encodeRef(room)}`;
  for (const part of ["", "index.ttl", "index.ttl#it", "2026/12/24.ttl", "2026/12/24/chat.ttl#a"])
    expect(chatPage(`${room}${part}`, POD), part).toBe(page);
  for (const part of ["2026/12/24.ttl#m-1", `${MEMBER}2026/12/24.ttl#m-1`])
    expect(chatPage(`${room}${part}`, POD), part).toBe(
      `${page}?message=${encodeIdentifierRef(`${room}${part}`)}`,
    );
});

it.each([
  `${POD}chat/rooms.ttl`,
  `${POD}chat/rooms/team`,
  `${POD}nested/chat/rooms/team/`,
  `${ROOM}files/plan.pdf`,
  `${ROOM}?a=b`,
  `${ROOM}index.ttl?a=b`,
  "https://user:secret@bob.example/chat/rooms/team/",
  "javascript:/chat/rooms/team/",
  `https://bob.example/${"x".repeat(2000)}/chat/rooms/team/`,
])("leaves what isn't a conversation to other apps: %s", (address) => {
  expect(chatPage(address, POD)).toBeUndefined();
});

it("opens the room from search and from links in the pod, and a file sent in it in Drive", () => {
  const page = `/chat/r/${encodeRef(ROOM)}`;
  const day = `${ROOM}2026/12/24.ttl`;
  const file = `${ROOM}files/plan.pdf`;
  expect(chatRoomOf(file, POD)).toBe(ROOM);
  for (const url of [`${ROOM}index.ttl#it`, day, file])
    expect(appItemPage(url, POD)).toEqual({ app: "chat", href: page });
  expect(appItemPage(`${POD}chat/rooms.ttl`, POD)?.href).toBe("/chat");
  const link = (iri: string) => suitePageFor({ kind: "link", iri, label: "" }, POD);
  for (const url of [ROOM, `${ROOM}index.ttl#it`, day]) expect(link(url)).toBe(page);
  expect(link(file)).toBe(`/drive/p/${encodeRef(file)}`);
});

const BOB = "https://bob.example/pod/";
it.each([
  ["tasks/projects/weekend.ttl", (url: string) => `/tasks/p/${encodeRef(url)}`],
  ["docs/plan.ttl", (url: string) => `/docs/d/${encodeRef(url)}`],
  ["notes/idea.ttl", (url: string) => `/notes/n/${encodeRef(url)}`],
  ["photos/albums/a-1.ttl", (url: string) => `/photos/a/${encodeRef(url)}`],
  ["photos/items/p-1.ttl", (url: string) => `/photos/p/${encodeRef(`${url}#it`)}`],
  ["music/shared/5d1f0c9a-share-list/", (url: string) => `/music/shared/${encodeRef(url)}`],
  ["forms/f-1.ttl", (url: string) => `/forms/f?form=${encodeURIComponent(`${url}#form`)}`],
])("a notice about %s opens its app, whoever's pod it is in", (path, page) => {
  for (const pod of [POD, BOB])
    for (const mark of ["", "#it"])
      expect(sharedItemPage(`${pod}${path}${mark}`, POD)).toBe(page(`${pod}${path}`));
  expect(sharedItemPage(`${BOB}${path}`)).toBe(page(`${BOB}${path}`));
});

it("opens the person's own spreadsheet or presentation, and leaves another's to Drive to check", () => {
  expect(sharedItemPage(`${POD}sheets/budget/`, POD)).toBe(
    `/sheets/s/${encodeRef(`${POD}sheets/budget/`)}`,
  );
  expect(sharedItemPage(`${POD}slides/talk.ttl`, POD)).toBe(
    `/slides?deck=${encodeURIComponent(`${POD}slides/talk.ttl`)}`,
  );
  for (const path of ["sheets/budget/", "slides/talk.ttl"])
    expect(sharedItemPage(`${BOB}${path}`, POD)).toBeUndefined();
});

it("opens the person's own record in the app that has a page for it", () => {
  const board = `${POD}whiteboards/b1.ttl`;
  expect(sharedItemPage(board, POD)).toBe(`/whiteboard?board=${encodeURIComponent(board)}`);
  for (const url of [`${POD}calendar/work.ttl`, `${POD}drive/a.pdf`, POD])
    expect(sharedItemPage(url, POD), url).toBeUndefined();
});

it.each([
  // Folders and files in a Drive, whatever their names.
  `${BOB}drive/docs/plan.ttl`,
  `${BOB}drive/photos/`,
  `${POD}drive/docs/plan.ttl`,
  `${BOB}calendar/work.ttl`,
  // Not the layout an app gives its items.
  `${BOB}tasks/projects/weekend/call.ttl`,
  `${BOB}docs/plan.pdf`,
  `${BOB}docs/plan.ttl?x=1`,
  `${BOB}docs/a%2Fb.ttl`,
  "https://bob.example//docs/plan.ttl",
  "https://bob:secret@bob.example/docs/plan.ttl",
  "https://BOB.example/docs/plan.ttl",
  "https://bob.example/x/../docs/plan.ttl",
  "docs/plan.ttl",
  // Never a request to the reader's own network.
  "http://bob.example/docs/plan.ttl",
  "https://192.168.0.1/docs/plan.ttl",
  "https://router.local/docs/plan.ttl",
  // The demo's people are only in the demo.
  "https://friends.demo.pod.local/docs/plan.ttl",
])("leaves %s to Drive", (url) => {
  expect(sharedItemPage(url, POD)).toBeUndefined();
});

it("opens items on the reader's own server, and the demo's in the demo", () => {
  const local = "https://localhost:8443/alice/";
  expect(sharedItemPage("https://localhost:8443/bob/docs/plan.ttl", local)).toMatch(/^\/docs\/d\//);
  expect(sharedItemPage("https://localhost:9443/bob/docs/plan.ttl", local)).toBeUndefined();
  const friends = "https://friends.demo.pod/docs/launch.ttl";
  expect(sharedItemPage(friends, "https://alice.demo.pod/")).toMatch(/^\/docs\/d\//);
});

it("opens what Health keeps on its own page", () => {
  const folder = `${POD}health/`;
  const href = (path: string) => {
    const page = appItemPage(`${folder}${path}`, POD);
    expect(page?.app).toBe("health");
    return page?.href;
  };
  for (const kind of ["medications", "conditions", "immunisations"]) {
    const opened = `/health/${kind}?open=${encodeRef(`${folder}${kind}/iron.ttl#it`)}`;
    expect(href(`${kind}/iron.ttl#it`)).toBe(opened);
    expect(href(`${kind}/iron.ttl`)).toBe(opened);
    expect(href(`${kind}/`)).toBe(`/health/${kind}`);
  }
  const workout = (path: string) => `/health/w/${encodeRef(`${folder}${path}`)}`;
  expect(href("workouts/mine.ttl#it")).toBe(workout("workouts/mine.ttl#it"));
  expect(href("workouts/mine.ttl")).toBe(workout("workouts/mine.ttl#it"));
  // An imported one is a folder with its route in it.
  for (const path of ["index.ttl#it", "index.ttl", "route.gpx", ""])
    expect(href(`workouts/run/${path}`)).toBe(workout("workouts/run/index.ttl#it"));
  expect(href("workouts.ttl#a")).toBe(workout("workouts.ttl#a"));
  expect(href("activities.ttl")).toBe("/health/workouts");
  // Meals and symptoms, in this app's folders and in the Coeliac app's.
  for (const path of ["diary/2026-12/soup.ttl", "diary/meals/2026/12/soup.ttl"])
    expect(href(`${path}#it`)).toBe(`/health/diary?open=${encodeRef(`${folder}${path}`)}`);
  expect(href("diary/2026-12/")).toBe("/health/diary");
  expect(href("diary/")).toBe("/health/diary");
  expect(href("observations/2026-12.ttl#ab-12-heartRate")).toBe("/health/m/heartRate");
  expect(href("observations/2026-12.ttl#ab-12-diastolic")).toBe("/health/m/blood-pressure");
  // Nothing in these addresses says what was measured.
  for (const path of [
    "observations/2026-12.ttl#apple-0a1b2c",
    "observations/2026-12.ttl#x-toString",
    "observations/2026-12.ttl",
    "goals.ttl#steps",
    "doses/2026-12.ttl",
  ])
    expect(href(path)).toBe("/health");
});

it("opens an account and a category of Money on what is in them", () => {
  const href = (path: string) => appItemPage(`${POD}money/${path}`, POD)?.href;
  const account = `${POD}money/accounts/main.ttl#it`;
  const category = `${POD}money/categories.ttl#food`;
  expect(href("accounts/main.ttl#it")).toBe(`/money/a/${encodeRef(account)}`);
  expect(href("categories.ttl#food")).toBe(
    `/money/transactions?category=${encodeURIComponent(category)}`,
  );
  // The list itself is no one category.
  expect(href("categories.ttl")).toBe("/money");
});

it("opens a card in Wallet, and what belongs to one at the list", () => {
  expect(appItemPage(`${POD}wallet/a%20b.ttl`, POD)).toEqual({
    app: "wallet",
    href: "/wallet?card=a%2520b.ttl",
  });
  for (const part of ["files/scan.pdf", "credentials/one.json", "files/"])
    expect(appItemPage(`${POD}wallet/${part}`, POD)?.href).toBe("/wallet");
});

it("opens forms, sites and chips of every kind where they are shown", () => {
  expect(appItemPage(`${POD}forms/open-day.ttl#it`, POD)?.href).toBe("/forms?form=open-day.ttl");
  expect(appItemPage(`${POD}forms/open-day-answers/1.ttl`, POD)?.href).toBe("/forms");
  expect(appItemPage(`${POD}publish/journal/site.ttl`, POD)?.href).toBe("/publish?site=journal");
  expect(appItemPage(`${POD}publish/journal/pages/a.ttl`, POD)?.href).toBe("/publish");
  const chip = (kind: "event" | "form" | "file" | "presentation", path: string) =>
    suitePageFor({ kind, iri: POD + path, label: "" }, POD);
  expect(chip("form", "forms/open-day.ttl")).toBe("/forms?form=open-day.ttl");
  expect(chip("presentation", "slides/launch.ttl")).toContain("/slides?deck=");
  expect(chip("event", "events/launch/index.ttl")).toContain("/events?event=");
  // Calendar's events and Drive's files have links of their own.
  expect(chip("event", "calendar/work/launch.ttl")).toBeUndefined();
  expect(chip("file", "drive/data.ttl")).toBeUndefined();
  expect(chip("file", "slides/picture.png")).toBeUndefined();
  expect(
    suitePageFor({ kind: "form", iri: "https://bob.example/forms/a.ttl", label: "" }, POD),
  ).toBeUndefined();
});
