// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { entryDocumentName } from "../src/apps/calendar/state/add-to-calendar";
import { invitationHref } from "../src/apps/calendar/state/invitation";
import { readPlace } from "../src/apps/events/lib/links";

const storage = "https://me.example/";
const event = "https://sam.example/events/supper/index.ttl";
const at = (uid: string) => `${storage}calendar/home/${entryDocumentName(uid)}`;
const href = (uid: string, url = at(uid)) => invitationHref({ url, uid }, storage);

it("leads from an entry to the invitation it was made from", () => {
  const found = href(`${event}#it`) as string;
  expect(found.startsWith("/events?")).toBe(true);
  expect(readPlace(new URL(found, storage).searchParams)).toEqual({
    view: "invited",
    event: undefined,
    invitation: event,
  });
});
it("offers nothing for an event that only says it came from there, or came from elsewhere", () => {
  // A calendar file can give its event any uid; the suite names its own entries after theirs.
  expect(href(`${event}#it`, `${storage}calendar/home/a.ttl`)).toBeUndefined();
  for (const uid of [
    `${storage}events/party/index.ttl#it`,
    "https://sam.example/trips/rome.ttl#it",
    `${event}?next=1`,
    "ftp://sam.example/events/supper/index.ttl",
    "supper@calendar.example",
  ])
    expect(href(uid)).toBeUndefined();
  expect(invitationHref({ url: at(event), uid: undefined }, storage)).toBeUndefined();
});

it("only links an entry on this account to the exact, credential-free invitation subject", () => {
  for (const uid of [
    event,
    `${event}#elsewhere`,
    `${event}?#it`,
    "https://user:secret@sam.example/events/supper/index.ttl#it",
    "https://sam.example/events/a b/index.ttl#it",
    "https://sam.example/events/a\\b/index.ttl#it",
    `https://sam.example/events/${"a".repeat(2000)}/index.ttl#it`,
  ])
    expect(href(uid)).toBeUndefined();
  const uid = `${event}#it`;
  expect(href(uid, at(uid).replace(storage, "https://third.example/"))).toBeUndefined();
  expect(href(uid, `${storage}calendar/home/?path=/${entryDocumentName(uid)}`)).toBeUndefined();
});

it("rejects unsafe schemes and a password even without a user name", () => {
  for (const uid of [
    "ftp://sam.example/events/supper/index.ttl#it",
    "https://:pass@sam.example/events/supper/index.ttl#it",
    "https://sam.example/notes/n/index.ttl#it",
  ])
    expect(href(uid)).toBeUndefined();
});
