// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import {
  appendRsvp,
  createEventsRepository,
  dayDate,
  EVENT_STATUS,
  type EventData,
  entities,
  nextDate,
  RSVP_RESPONSE,
} from "@jeswr/solid-events";
import { addDays, PEOPLE, type Person, storyDates } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";
import { at, BOOK_CLUB } from "./dates";

const seeds = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function ensureEventsSample(session: PodSession, now = new Date()): Promise<void> {
  if (session.mode !== "demo") return Promise.resolve();
  const previous = seeds.get(session.fetch);
  if (previous) return previous;
  const pending = seed(session, now).catch((error) => {
    seeds.delete(session.fetch);
    throw error;
  });
  seeds.set(session.fetch, pending);
  return pending;
}

type Answer = readonly [
  person: Person,
  response: keyof typeof RSVP_RESPONSE,
  comment?: string,
  additionalGuests?: number,
  /** About the next date alone, of an event that repeats. */
  next?: boolean,
];
interface Sample {
  id: string;
  event: Pick<EventData, "name" | "description" | "startDate" | "endDate"> & Partial<EventData>;
  guests?: readonly Person[];
  answers?: readonly Answer[];
}
/** Alice's events, on the days that the calendar, mail and chat of the demo give them. */
function samples(now: Date): Sample[] {
  const { today, launch, openDay } = storyDates(+now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const lastFriday = addDays(today, -7 - ((weekday + 2) % 7));
  // The second Tuesday of every month, for some months already.
  const eighth = `${addDays(`${today.slice(0, 8)}15`, -92).slice(0, 8)}08`;
  const games = addDays(eighth, (9 - new Date(`${eighth}T12:00:00Z`).getUTCDay()) % 7);
  const studio = { location: "Northbank Studio", address: "Quay Street, Merewick" };
  const garden = { location: "Little Lantern garden", address: "Lantern Lane, Merewick" };
  const { bob, carol, dana, maya, sam, alex } = PEOPLE;
  return [
    {
      id: "open-day",
      event: {
        name: "Little Lantern open day",
        description:
          "Come and see the community garden. There is a children's planting table, tea and cake, and seedlings to take home. Everyone is welcome.",
        startDate: at(openDay, "10:00"),
        endDate: at(openDay, "15:00"),
        ...garden,
        visibility: "link",
        capacity: 40,
        rsvpDeadline: at(addDays(openDay, -1), "18:00"),
      },
      answers: [
        [carol, "yes", "The children want to plant something.", 2],
        [alex, "yes", "I'll be there from nine to help set up."],
        [maya, "yes", "Vegetarian, if there is lunch.", 1],
        [bob, "maybe", "I'll come after my run if I can."],
        [sam, "no", "Away that weekend, sorry."],
      ],
    },
    {
      id: "launch-drinks",
      event: {
        name: "Harbour Map launch drinks",
        description: "The map is live, so the first round is on the studio.",
        startDate: at(addDays(launch, 1), "17:30"),
        endDate: at(addDays(launch, 1), "20:00"),
        location: "The Blue Door",
        address: "Harbour steps, Merewick",
        visibility: "invitees",
        guestListVisible: true,
      },
      guests: [bob, sam, maya],
      answers: [
        [sam, "yes"],
        [bob, "yes", "No nuts for me, please."],
      ],
    },
    {
      id: "seed-swap",
      event: {
        name: "Seed swap",
        description: "Bring what you have saved, take what you need.",
        startDate: at(addDays(openDay, 21), "14:00"),
        endDate: at(addDays(openDay, 21), "16:00"),
        ...garden,
        visibility: "invitees",
        publication: "draft",
      },
      guests: [dana, alex],
    },
    {
      id: "studio-lunch",
      event: {
        name: "Studio lunch",
        description: "Everyone brings one dish.",
        startDate: at(lastFriday, "12:30"),
        endDate: at(lastFriday, "14:00"),
        ...studio,
        visibility: "invitees",
        guestListVisible: true,
      },
      guests: [bob, sam],
      answers: [
        [bob, "yes", "Bringing dal."],
        [sam, "yes"],
      ],
    },
    {
      id: "games-night",
      event: {
        name: "Board games night",
        description:
          "Bring a game or try one of ours. There is tea, and somebody to explain the rules.",
        startDate: at(games, "19:00"),
        endDate: at(games, "22:00"),
        repeats: "FREQ=MONTHLY;BYDAY=2TU",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...studio,
        visibility: "invitees",
        guestListVisible: true,
      },
      guests: [bob, sam, maya],
      answers: [
        [maya, "yes", "I'll bring Harbour Lines.", 1],
        [bob, "maybe"],
        [sam, "yes"],
        // The newest that the pod received decides for the date.
        [sam, "no", "At my sister's this time.", 0, true],
      ],
    },
    {
      id: "map-walk",
      event: {
        name: "Harbour walk with the map",
        description: "Testing the map on real phones, from the harbour steps to the lighthouse.",
        startDate: at(addDays(launch, -2), "17:00"),
        endDate: at(addDays(launch, -2), "18:30"),
        location: "Harbour steps",
        visibility: "invitees",
        eventStatus: EVENT_STATUS.cancelled,
      },
      guests: [bob],
    },
  ];
}
async function seed(session: PodSession, now: Date) {
  const repository = createEventsRepository({
    fetch: session.fetch,
    storageRoot: session.storageUrl,
    owner: session.webId,
    demo: true,
  });
  if ((await repository.list()).length) return;
  const written = new Date(+now - 4 * 86400000);
  for (const { id, event: details, guests = [], answers = [] } of samples(now)) {
    const event = await repository.create(
      {
        organizer: session.webId,
        eventStatus: EVENT_STATUS.scheduled,
        visibility: "link",
        guestListVisible: false,
        publication: "published",
        created: written,
        modified: written,
        ...details,
      },
      guests.map(({ webId, name }) => ({
        webId,
        displayName: name,
        event: "https://invitation.example/pending#it",
        invitedAt: written,
      })),
      id,
    );
    for (const [
      index,
      [person, response, comment, additionalGuests = 0, next],
    ] of answers.entries()) {
      const only = next && nextDate(event, now);
      await appendRsvp(
        session.fetch,
        event,
        {
          event: entities.Event.subject(event.url),
          agent: person.webId,
          displayName: person.name,
          guestKey: person.webId,
          response: RSVP_RESPONSE[response],
          additionalGuests,
          repliedAt: new Date(+now - (index + 3) * 5 * 3600000),
          ...(comment ? { comment } : {}),
          ...(only && { onDate: dayDate(only.day) }),
        },
        `reply-${index}`,
      );
    }
  }
  // As Alex's own Events app would tell Alice. A demo without an inbox goes without.
  const notify = createNotify({
    fetch: session.fetch,
    webId: PEOPLE.alex.webId,
    ownStorageRoots: [new URL("/", PEOPLE.alex.webId).href],
    clock: () => +now - 2 * 86400000,
  });
  await notify(session.webId, {
    ...roomInvitation(BOOK_CLUB),
    summary: "You're invited to an event",
    actor: PEOPLE.alex.webId,
  });
}
