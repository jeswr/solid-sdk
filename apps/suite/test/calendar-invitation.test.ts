// AUTHORED-BY Claude Opus 5.6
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
