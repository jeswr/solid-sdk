// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** What has a date: events, tasks, trips, bookings and visits. */
import type { PodItem, PodOccurrence } from "@jeswr/pod-ask";
import { entities as events } from "@jeswr/solid-events";
import { entities as places, type VisitData } from "@jeswr/solid-places";
import { deduplicate, parseReservations, parseTrip, type Reservation } from "@jeswr/solid-trips";
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, NamedNodeAs, OptionalFrom, TermAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import {
  type CalendarDate,
  type CalendarEvent,
  expandEvent,
  parseCalendar,
  parseEvent,
} from "@/apps/calendar/lib/model";
import { scheduledEvent } from "@/apps/events/lib/agenda";
import { taskDetails } from "@/apps/tasks/lib/model/task";
import { TaskTracker } from "@/apps/tasks/lib/model/tracker";
import { encodeRef } from "@/lib/refs";
import { documentOf, fact, isoOf, item, type PodDocument, type PodSource } from "./source";

export type RdfDocument = PodDocument & { dataset: NonNullable<PodDocument["dataset"]> };
export type ItemReader = (
  document: RdfDocument,
  source: PodSource,
) => PodItem[] | Promise<PodItem[]>;

const DAY_MS = 86_400_000;
/** How far a repeating event is written out. Even a daily one is under 500 times in all. */
const BEHIND_DAYS = 90;
const AHEAD_DAYS = 400;
/** How far to look for one more time after that, to tell whether any were left out. */
const BEYOND_DAYS = 1100;

const written = (value: CalendarDate): string =>
  value instanceof Date ? value.toISOString() : value.slice(0, 10);
/** The calendar ends an all-day event on the day after it; an item ends on its last day. */
function lastOf(event: CalendarEvent): string | undefined {
  if (event.end === undefined) return undefined;
  if (event.end instanceof Date) return event.end.toISOString();
  const last = new Date(Date.parse(`${event.end.slice(0, 10)}T00:00:00Z`) - DAY_MS);
  return last.toISOString().slice(0, 10);
}
/** The times of a repeating event, and between which days they are all of them. */
function timesOf(
  event: CalendarEvent,
  source: PodSource,
): { occurrences?: PodOccurrence[]; repeats?: NonNullable<PodItem["repeats"]> } {
  if (!event.recurrence) return {};
  const at = (days: number) => new Date(source.now.getTime() + days * DAY_MS);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const [from, to] = [at(-BEHIND_DAYS), at(AHEAD_DAYS)];
  const occurrences = expandEvent(event, from, to, source.timeZone).map((time) => {
    const end = lastOf(time);
    return { start: written(time.start), ...(end ? { end } : {}) };
  });
  const later = expandEvent(event, to, at(BEYOND_DAYS), source.timeZone).length > 0;
  return {
    occurrences,
    repeats: {
      ...(new Date(event.start) < from ? { from: day(from) } : {}),
      ...(later ? { to: day(to) } : {}),
    },
  };
}

export const calendarEvent: ItemReader = ({ url, dataset, modified }, source) => {
  const event = parseEvent(url, dataset);
  if (!event) return [];
  const calendar = event.inCalendar;
  const { occurrences, repeats } = timesOf(event, source);
  return [
    item({
      url: `${url}#it`,
      kind: "event",
      app: "calendar",
      href: `/calendar/e/${encodeRef(url)}`,
      title: event.name,
      text: event.description,
      start: written(event.start),
      end: lastOf(event),
      occurrences,
      repeats,
      group:
        calendar === undefined
          ? undefined
          : source.once("calendar", calendar, () => {
              const dataset = source.dataset(calendar);
              return dataset && parseCalendar(documentOf(calendar), dataset)?.title;
            }),
      location: event.location,
      modified,
    }),
  ];
};

/** An event made in the Events app, with the people who said they are coming. */
export const hostedEvent: ItemReader = ({ url, dataset, modified }, source) => {
  const original = events.Event.parse(url, dataset);
  const event = original && scheduledEvent(original, source.now);
  if (!event) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "event",
      app: "events",
      href: `/events?event=${encodeRef(url)}`,
      title: event.name,
      text: event.description,
      start: isoOf(event.startDate),
      end: isoOf(event.endDate),
      location: [event.location, event.address].filter(Boolean).join(", "),
      facts: [
        ...fact("address", event.address),
        ...fact("capacity", event.capacity),
        ...fact("reply by", isoOf(event.rsvpDeadline), "date"),
      ],
      modified,
    }),
  ];
};

class Comment extends TermWrapper {
  get target() {
    return OptionalFrom.subjectPredicate(this, `${NS.OA}hasTarget`, NamedNodeAs.string);
  }
  get body(): Comment | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.OA}hasBody`, TermAs.instance(Comment));
  }
  get text(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.RDF}value`, LiteralAs.string);
  }
  get creator() {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}creator`, NamedNodeAs.string);
  }
  get created() {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}created`, LiteralAs.string);
  }
  get removed() {
    return OptionalFrom.subjectPredicate(this, `${NS.PROV}invalidatedAtTime`, LiteralAs.string);
  }
}
/** What people wrote under a task, oldest first, each line with its author. */
function commentsOn(task: string, source: PodSource): string[] {
  const all = source.once("comments", "", () => {
    const found = new Map<string, { created: string; line: string }[]>();
    for (const { url, dataset } of source.kept(
      ["tasks", "pod-tasks"],
      [`${NS.WF}Task`, `${NS.WF}Tracker`],
    )) {
      if (!dataset || !/\/comments\/[^/]+$/.test(url)) continue;
      const comment = new Comment(`${url}#it`, dataset, DataFactory);
      const { target, body, created = "", removed } = comment;
      if (!target || !body?.text || removed) continue;
      const author = source.person(comment.creator) ?? "Someone";
      found.set(documentOf(target), [
        ...(found.get(documentOf(target)) ?? []),
        { created, line: `${author} commented: ${body.text}` },
      ]);
    }
    return found;
  });
  return (all.get(task) ?? [])
    .sort((a, b) => a.created.localeCompare(b.created))
    .map(({ line }) => line);
}

export const task: ItemReader = ({ url, dataset, modified }, source) => {
  const task = taskDetails(url, dataset);
  if (!task) return [];
  // A project holds its tasks in a folder of its own name.
  const folder = new URL("./", url).href.replace(/\/$/, ".ttl");
  const tracker = task.project && source.dataset(task.project) ? documentOf(task.project) : folder;
  const project = source.once("tracker", tracker, () => {
    const dataset = source.dataset(tracker);
    return dataset && new TaskTracker(`${tracker}#this`, dataset, DataFactory);
  });
  const types = new Set(task.categoryTypes);
  const named = (categories: { id: string; name: string }[] | undefined) =>
    (categories ?? []).filter(({ id }) => types.has(id)).map(({ name }) => name);
  return [
    item({
      url: `${url}#it`,
      kind: "task",
      app: "tasks",
      href: `/tasks/inbox?task=${encodeRef(`${url}#it`)}`,
      title: task.title,
      text: [task.description, ...commentsOn(url, source)].filter(Boolean).join("\n"),
      due: task.allDay ?? isoOf(task.dueDate),
      done: task.state === "closed",
      date: task.state === "closed" ? isoOf(task.endedAt) : undefined,
      group: project?.title,
      facts: [
        ...fact("assigned to", source.person(task.assignee)),
        ...fact("priority", task.priority),
        ...fact("section", named(project?.sections).join(", ")),
        ...fact("labels", named(project?.labels).join(", ")),
      ],
      modified,
    }),
  ];
};

const TYPES: Record<Reservation["kind"], string> = {
  FlightReservation: "flight",
  TrainReservation: "train",
  BusReservation: "bus",
  LodgingReservation: "stay",
  FoodEstablishmentReservation: "restaurant",
  EventReservation: "event",
  RentalCarReservation: "car hire",
};
const NUMBERS: Partial<Record<Reservation["kind"], string>> = {
  FlightReservation: "flight number",
  TrainReservation: "train number",
};
/** A day with a zone is that day; a time keeps the offset it was written with. */
const bookedAt = (value: string | undefined) =>
  value && /^\d{4}-\d{2}-\d{2}(?:Z|[+-]\d{2}:\d{2})?$/.test(value) ? value.slice(0, 10) : value;

export function bookings(source: PodSource): PodItem[] {
  const documents = source.kept(["trips"]);
  const trips = documents.flatMap(({ url, dataset }) => {
    const trip = dataset && parseTrip(`${url}#it`, dataset);
    return trip ? [trip] : [];
  });
  const tripOf = new Map(trips.flatMap((trip) => trip.reservations.map((id) => [id, trip.name])));
  const read = documents.flatMap(({ url, dataset }) =>
    dataset ? parseReservations(dataset, url) : [],
  );
  return deduplicate(read).map((booking) => {
    const to = booking.to ?? booking.toCode;
    const from = booking.from ?? booking.fromCode;
    const type = TYPES[booking.kind];
    const name =
      booking.title ??
      (to
        ? `${type.charAt(0).toUpperCase()}${type.slice(1)} to ${to}`
        : (booking.provider ?? "Booking"));
    return item({
      url: booking.id,
      kind: "booking",
      app: "trips",
      href: "/trips",
      title: name,
      start: bookedAt(booking.start),
      end: bookedAt(booking.end),
      group: tripOf.get(booking.id),
      location: [booking.location, booking.address].filter(Boolean).join(", "),
      facts: [
        ...fact("type", type),
        ...fact("booking reference", booking.reservationNumber, "reference"),
        ...fact(NUMBERS[booking.kind] ?? "number", booking.number, "reference"),
        ...fact("from", from),
        ...fact("to", to),
        ...fact("booked with", booking.provider),
        ...fact("booked for", booking.underName),
        // Anyone can send an email that looks like a booking.
        ...fact("sender", booking.trust === "unverified" ? "not checked" : ""),
      ],
      modified: booking.modified,
    });
  });
}

export const trip: ItemReader = ({ url, dataset, modified }) => {
  const trip = parseTrip(`${url}#it`, dataset);
  return trip
    ? [
        item({
          url: trip.id,
          kind: "trip",
          app: "trips",
          href: "/trips",
          title: trip.name,
          text: trip.notes,
          start: trip.startDate.slice(0, 10),
          end: trip.endDate.slice(0, 10),
          location: trip.destination,
          modified,
        }),
      ]
    : [];
};

/** A place, with every visit to it. */
export const place: ItemReader = ({ url, dataset, modified }, source) => {
  const place = places.Place.parse(url, dataset);
  if (!place) return [];
  const visits = source.once("visits", "", () => {
    const found = new Map<string, VisitData[]>();
    for (const { url, dataset } of source.kept(["places"])) {
      const visit = dataset && places.Visit.parse(url, dataset);
      if (visit)
        found.set(documentOf(visit.place), [...(found.get(documentOf(visit.place)) ?? []), visit]);
    }
    return found;
  });
  const been = [...(visits.get(url) ?? [])].sort((a, b) => +a.startTime - +b.startTime);
  const times = been.map(({ startTime, endTime }) => ({
    start: startTime.toISOString(),
    end: endTime.toISOString(),
  }));
  return [
    item({
      url: `${url}#it`,
      kind: "place",
      app: "places",
      href: "/places",
      title: place.name,
      text: [place.notes, ...been.map(({ notes }) => notes)].filter(Boolean).join("\n"),
      start: times.at(-1)?.start,
      end: times.at(-1)?.end,
      occurrences: times,
      location: place.address,
      facts: [...fact("address", place.address), ...fact("category", place.category)],
      modified,
    }),
  ];
};
