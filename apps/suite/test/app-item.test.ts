// AUTHORED-BY Claude Opus 5.6
import { suiteApps } from "@jeswr/suite-ui";
import { expect, it } from "vitest";
import { APPS, appItemPage } from "@/lib/app-item";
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

it("opens a card in Wallet, and what belongs to one at the list", () => {
  expect(appItemPage(`${POD}wallet/a%20b.ttl`, POD)).toEqual({
    app: "wallet",
    href: "/wallet?card=a%2520b.ttl",
  });
  for (const part of ["files/scan.pdf", "credentials/one.json", "files/"])
    expect(appItemPage(`${POD}wallet/${part}`, POD)?.href).toBe("/wallet");
});
