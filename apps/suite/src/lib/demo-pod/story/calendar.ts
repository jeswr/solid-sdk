// AUTHORED-BY Claude Opus 5.6
import {
  buildEvent,
  type CalendarEvent,
  fromWallClock,
  serializeDataset,
} from "@/apps/calendar/lib/model";
import { daysAgo, type StoryContext } from "./context";
import { addDays, BOOKINGS, LINKS } from "./facts";

const ZONE = "Europe/London";

/** Fills the two calendars that the base seed creates. */
export async function seedCalendar(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const { today } = dates;
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const monday = addDays(today, -weekday);
  const at = (day: string, time: string) => fromWallClock(new Date(`${day}T${time}:00Z`), ZONE);
  const timed = (day: string, start: string, end: string) => ({
    start: at(day, start),
    end: at(day, end),
  });
  const allDay = (start: string, end: string) => ({ start, end: addDays(end, 1) });
  const events: Record<"work" | "personal", Record<string, CalendarEvent>> = {
    work: {
      planning: {
        name: "Weekly planning",
        ...timed(monday, "10:00", "10:45"),
        timeZone: ZONE,
        recurrence: { frequency: "WEEKLY", byDay: ["MO"] },
        location: "Northbank Studio",
      },
      design: {
        name: LINKS.review.label,
        ...timed(dates.review, "14:00", "15:00"),
        location: "Northbank Studio",
        description:
          "The last review before the Harbour Map goes live. The open questions are in Design review notes.",
        reminders: [{ triggerOffset: "-PT15M" }],
      },
      rehearsal: {
        name: "Launch rehearsal",
        ...timed(addDays(dates.launch, -1), "15:00", "15:45"),
        location: "Northbank Studio",
        description: "Run through the slides once, on the real screen.",
      },
      launch: {
        name: LINKS.launch.label,
        ...timed(dates.launch, "10:00", "11:00"),
        location: "Harbour office, Merewick",
        description: "Bram opens, Alice shows the map, then there is cake.",
        reminders: [{ triggerOffset: "-PT30M" }],
      },
      "phone-check": {
        name: "Map check with Bob, on real phones",
        ...timed(today, "11:30", "12:00"),
        location: "Harbour steps",
      },
    },
    personal: {
      piano: {
        name: "Piano lesson",
        ...timed(addDays(monday, 1), "17:30", "18:15"),
        timeZone: ZONE,
        recurrence: { frequency: "WEEKLY", byDay: ["TU"] },
      },
      dinner: {
        name: "Dinner with Maya",
        ...timed(today, "19:00", "21:00"),
        location: "The Blue Door, Merewick",
        description: "Bring the Lisbon list.",
      },
      dentist: { name: "Dentist", ...timed(addDays(monday, 9), "08:45", "09:15") },
      "book-club": {
        name: "Book club at Alex's",
        ...timed(addDays(monday, 10), "19:30", "21:30"),
        description: "Letters from the Moon.",
      },
      "sunday-lunch": {
        name: "Lunch at Carol's",
        ...timed(addDays(monday, 6), "13:00", "15:30"),
        description: "Bring the good bread.",
      },
      planting: {
        name: "Planting at Little Lantern",
        ...timed(addDays(monday, 5), "10:00", "12:00"),
        location: "Little Lantern garden",
      },
      trip: {
        name: LINKS.ghent.label,
        ...allDay(dates.ghent.start, dates.ghent.end),
        location: "Ghent",
      },
      lisbon: {
        name: LINKS.lisbon.label,
        ...allDay(dates.lisbon.start, dates.lisbon.end),
        location: "Lisbon",
        description: `Flights ${BOOKINGS.flight}, flat ${BOOKINGS.stay}. Everything is in Trips.`,
      },
      flight: {
        name: "Flight to Lisbon",
        ...timed(dates.lisbon.start, "09:30", "12:15"),
        location: "London Heathrow",
        reminders: [{ triggerOffset: "-PT3H" }],
      },
      "open-day": {
        name: LINKS.openDay.label,
        ...timed(dates.openDay, "10:00", "15:00"),
        location: "Little Lantern garden",
        description: "The plan and the rota are shared with Dana and Alex.",
        // What "Add to calendar" gives the entry for the event Alice hosts, so it shows once.
        uid: `${session.storageUrl}events/open-day/index.ttl#it`,
      },
    },
  };
  let ago = 9;
  for (const [calendar, entries] of Object.entries(events))
    for (const [id, data] of Object.entries(entries)) {
      story.setClock(daysAgo(now, ago));
      ago -= 0.5;
      const url = `${session.storageUrl}calendar/${calendar}/${id}.ttl`;
      const saved = await session.fetch(url, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await serializeDataset(
          buildEvent(url, {
            ...data,
            inCalendar: `${session.storageUrl}calendar/${calendar}.ttl#it`,
          }),
        ),
      });
      if (!saved.ok) throw new Error(`Couldn't write the story event ${data.name}`);
    }
}
