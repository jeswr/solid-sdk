// AUTHORED-BY Claude Opus 5.6
/**
 * Alex's side of the demo: a second pod in memory that holds the invitation Alice received, so
 * that it can be opened and answered as a real one is. Replies to it last until the page closes;
 * the guest's own copy of a reply is kept on the device as usual.
 */
import {
  appendRsvp,
  createEventsRepository,
  EVENT_STATUS,
  entities,
  RSVP_RESPONSE,
} from "@jeswr/solid-events";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { addDays, dayFrom, PEOPLE } from "@/lib/demo-pod/story/facts";
import { at, BOOK_CLUB, HOST_ROOT } from "./dates";

const DAY = 86_400_000;

async function openHost(now: number): Promise<typeof globalThis.fetch> {
  const pod = createDemoPod({ root: HOST_ROOT, now: () => now });
  const repository = createEventsRepository({
    fetch: pod.fetch,
    storageRoot: HOST_ROOT,
    owner: PEOPLE.alex.webId,
    demo: true,
  });
  const today = dayFrom(now);
  const monday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  // The same evening as "Book club at Alex's" in the demo calendar.
  const day = addDays(monday, 10);
  const sent = new Date(now - 2 * DAY);
  const event = await repository.create(
    {
      name: "Book club at Alex's",
      description:
        "We are reading Letters from the Moon. Come even if you haven't finished it. There will be soup.",
      startDate: at(day, "19:30"),
      endDate: at(day, "21:30"),
      location: "Alex's flat",
      address: "4 Tanner's Row, Merewick",
      organizer: PEOPLE.alex.webId,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "invitees",
      guestListVisible: true,
      publication: "published",
      created: sent,
      modified: sent,
    },
    [PEOPLE.dana, PEOPLE.carol].map(({ webId, name }) => ({
      webId,
      displayName: name,
      event: BOOK_CLUB,
      invitedAt: sent,
    })),
    "book-club",
  );
  await appendRsvp(
    pod.fetch,
    event,
    {
      event: entities.Event.subject(event.url),
      agent: PEOPLE.dana.webId,
      displayName: PEOPLE.dana.name,
      guestKey: "dana",
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(now - DAY),
      comment: "I'll bring bread for the soup.",
    },
    "dana",
  );
  return pod.fetch;
}
let host: Promise<typeof globalThis.fetch> | undefined;
export const demoHostFetch: typeof globalThis.fetch = async (input, init) => {
  host ??= openHost(Date.now());
  return (await host)(input, init);
};
