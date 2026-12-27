// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6

import { parseRdf } from "@jeswr/fetch-rdf";
import { readWac } from "@jeswr/pod-access";
import { createInboxReader, projectInbox } from "@jeswr/pod-access/notify";
import {
  appendRsvp,
  createEventsRepository,
  EVENT_STATUS,
  type EventData,
  entities,
  nextDate,
  RSVP_RESPONSE,
  readInvitation,
  readReplies,
  repliesOn,
  summariseRsvps,
} from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import { BOOK_CLUB } from "../../src/apps/events/demo/dates";
import { ensureEventsSample } from "../../src/apps/events/demo/sample";
import { filterInvitations } from "../../src/apps/events/lib/forms";
import { claimOf } from "../../src/apps/events/lib/invitations";
import { repeatText } from "../../src/apps/events/lib/repeat-text";
import { invitationFetch } from "../../src/apps/events/state/transport";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { dayFrom, PEOPLE, storyDates } from "../../src/lib/demo-pod/story/facts";
import type { PodSession } from "../../src/lib/session/pod-session";
import { countedPod } from "../open-round-trips";

const ROOT = "https://events.demo.pod/";
const OWNER = `${ROOT}profile/card#me`;
function fixture() {
  const pod = createDemoPod({
    root: ROOT,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: `<${OWNER}> <http://www.w3.org/ns/pim/space#storage> <${ROOT}> .`,
      },
    ],
  });
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Marlowe Finch",
    storageUrl: ROOT,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return {
    pod,
    session,
    repository: createEventsRepository({
      fetch: pod.fetch,
      storageRoot: ROOT,
      owner: OWNER,
      demo: true,
    }),
  };
}
const draft = (patch: Partial<EventData> = {}): EventData => ({
  name: "Lantern supper",
  startDate: new Date("2027-02-01T18:00:00Z"),
  organizer: OWNER,
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(),
  modified: new Date(),
  ...patch,
});
it("creates invitation containers, registers Event, grants Append without guest Read, and conditionally edits", async () => {
  const { pod, repository } = fixture();
  expect(await repository.list()).toEqual([]);
  const event = await repository.create(draft(), [], "supper");
  expect(event.url).toBe(`${ROOT}events/supper/index.ttl`);
  expect((await repository.list()).map((e) => e.name)).toEqual(["Lantern supper"]);
  const replyContainer = new URL("rsvps/", event.url).href;
  const aclUrl = `${replyContainer}.acl`;
  const policy = readWac(
    await parseRdf(await (await pod.fetch(aclUrl)).text(), "text/turtle"),
    replyContainer,
    aclUrl,
  );
  const publicGrants = policy.grants.filter((g) =>
    g.who.some((c) => c.some((s) => s.kind === "public")),
  );
  expect(publicGrants).toHaveLength(1);
  expect([...(publicGrants[0]?.modes ?? [])]).toEqual(["append"]);
  expect(publicGrants[0]?.appliesTo).toBe("resource");
  const updated = await repository.update(event, { ...event, name: "Lantern supper, revised" });
  expect(updated.name).toBe("Lantern supper, revised");
  await expect(repository.update(event, { ...event, name: "Stale edit" })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  await expect(repository.update(updated, { ...updated, guestListVisible: true })).rejects.toThrow(
    "Sharing settings",
  );
  expect(
    pod
      .snapshot()
      .resources.some(([, r]) =>
        new TextDecoder().decode(r.body).includes("https://schema.org/Event"),
      ),
  ).toBe(true);
});
it("round-trips replies, changes and visible guest-list access", async () => {
  const { pod, repository } = fixture();
  // A link invitation has no guest list: asking for one never grants the public Read.
  const event = await repository.create(draft({ guestListVisible: true }), [], "visible");
  expect(event.guestListVisible).toBe(false);
  const first = await appendRsvp(
    pod.fetch,
    event,
    {
      event: entities.Event.subject(event.url),
      displayName: "Tavi Moss",
      guestKey: "tavi",
      response: RSVP_RESPONSE.yes,
      additionalGuests: 2,
      repliedAt: new Date(Date.now() - 1000),
    },
    "one",
  );
  await appendRsvp(
    pod.fetch,
    event,
    { ...first, guestKey: "tavi", response: RSVP_RESPONSE.maybe, repliedAt: new Date() },
    "two",
  );
  const replies = await readReplies(pod.fetch, event.url);
  expect(replies.replies).toHaveLength(2);
  expect(summariseRsvps(replies.replies, { url: entities.Event.subject(event.url) })).toMatchObject(
    {
      yes: 0,
      maybe: 0,
      attending: 0,
      invalid: 0,
      unverifiedTally: { yes: 0, no: 0, maybe: 1, attending: 0, additionalGuests: 0 },
      unverified: [
        expect.objectContaining({ displayName: "Tavi Moss", response: RSVP_RESPONSE.maybe }),
      ],
      earlierReplies: [expect.objectContaining({ response: RSVP_RESPONSE.yes })],
    },
  );
  const container = new URL("rsvps/", event.url).href;
  const acl = `${container}.acl`;
  const policy = readWac(
    await parseRdf(await (await pod.fetch(acl)).text(), "text/turtle"),
    container,
    acl,
  );
  expect(
    policy.grants.some(
      (g) => g.who.some((c) => c.some((s) => s.kind === "public")) && g.modes.has("read"),
    ),
  ).toBe(false);
  expect(await readInvitation(pod.fetch, `${event.url}#it`)).toMatchObject({ name: event.name });
});
it("keeps drafts private, persists invited WebIDs and refuses anonymous replies to private invitations", async () => {
  const { pod, repository } = fixture();
  const webId = "https://cleo.example/profile#me";
  const event = await repository.create(
    draft({ publication: "draft", visibility: "invitees" }),
    [{ webId, event: "https://pending.example/e#it", invitedAt: new Date() }],
    "private",
  );
  expect(await repository.invitees(event)).toMatchObject([
    { webId, event: entities.Event.subject(event.url) },
  ]);
  const reply = {
    event: entities.Event.subject(event.url),
    displayName: "Tavi",
    guestKey: "tavi",
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  };
  await expect(appendRsvp(pod.fetch, event, reply)).rejects.toThrow("accepting");
  await expect(
    appendRsvp(pod.fetch, { ...event, publication: "published" }, reply),
  ).rejects.toThrow("Sign in");
});
it("seeds demo once, leaves other sessions untouched and covers every collection", async () => {
  const { session, repository } = fixture();
  const now = new Date();
  await Promise.all([ensureEventsSample(session, now), ensureEventsSample(session, now)]);
  const events = await repository.list();
  expect(events).toHaveLength(6);
  for (const filter of ["drafts", "past", "cancelled"] as const)
    expect(filterInvitations(events, filter, now)).toHaveLength(1);
  const openDay = events.find((e) => e.name === "Little Lantern open day");
  // The day that the calendar, mail and chat of the demo give it, which is a Saturday.
  expect(openDay && dayFrom(+openDay.startDate)).toBe(storyDates(+now).openDay);
  expect(openDay?.startDate.getDay()).toBe(6);
  expect((await readReplies(session.fetch, openDay?.url ?? "missing")).replies).toHaveLength(5);
  const drinks = events.find((e) => e.name === "Harbour Map launch drinks");
  if (!drinks) throw new Error("Missing sample");
  expect(await repository.invitees(drinks)).toHaveLength(3);
  // One repeats, with an answer to its next date alone.
  const games = events.find((e) => e.repeats);
  if (!games) throw new Error("Missing sample");
  const next = nextDate(games, now);
  if (!next) throw new Error("Missing date");
  expect(repeatText(games, true, "en-GB")).toBe("Every month on the second Tuesday");
  const answers = (await readReplies(session.fetch, games.url)).replies;
  const coming = (day: string) =>
    summariseRsvps(repliesOn(answers, day), { ...games, url: entities.Event.subject(games.url) })
      .unverifiedTally;
  expect(answers).toHaveLength(4);
  expect(coming(next.day)).toMatchObject({ attending: 2, maybe: 1, no: 1 });
  expect(coming("2099-01-01")).toMatchObject({ attending: 3, maybe: 1, no: 0 });
  const draft = events.find((e) => e.publication === "draft");
  if (!draft) throw new Error("Missing sample");
  // The app says that only the organiser can see a draft, and checks it.
  expect(await repository.isShared(draft)).toBe(false);
  expect(await repository.isShared(drinks)).toBe(true);
  const fetch = vi.fn();
  await ensureEventsSample({ ...session, mode: "solid", publicFetch: fetch, fetch });
  expect(fetch).not.toHaveBeenCalled();
});
it("delivers a sample invitation from a friend, which opens and takes a reply", async () => {
  // As in the browser, where the transports do not pin DNS.
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", {});
  const { pod, session } = await countedPod();
  const demo = session();
  await ensureEventsSample(demo, new Date("2026-11-11T12:00:00Z"));
  const claims = await projectInbox({
    reader: createInboxReader({ fetch: pod.fetch }),
    webId: demo.webId,
    kind: "invitation",
    normalise: (item) => claimOf(item, demo.storageUrl),
  });
  expect(claims).toMatchObject([{ url: BOOK_CLUB, sender: PEOPLE.alex.webId }]);
  const fetch = invitationFetch(demo, BOOK_CLUB);
  const event = await readInvitation(fetch, BOOK_CLUB);
  expect(event).toMatchObject({ name: "Book club at Alex's", organizer: PEOPLE.alex.webId });
  expect(event.startDate.getDay()).toBe(4);
  expect(event.startDate > new Date()).toBe(true);
  await appendRsvp(fetch, event, {
    event: entities.Event.subject(event.url),
    agent: demo.webId,
    displayName: "Alice Wilder",
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  });
  expect((await readReplies(fetch, event.url)).replies).toHaveLength(2);
  vi.unstubAllGlobals();
});
