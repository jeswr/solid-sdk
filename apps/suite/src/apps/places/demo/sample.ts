// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { TimelineImport } from "@jeswr/solid-places";
import { addDays, storyDates } from "@/lib/demo-pod/story/facts";

type SamplePlace = TimelineImport["places"][number];
const HOME = { latitude: 52.258, longitude: 1.6 };
/**
 * Merewick is fictional. Its positions are on open heath near the Suffolk coast, so that the map
 * shows land and no marker sits on somebody's home.
 */
const PLACES = {
  home: {
    id: "demo-home",
    data: {
      name: "The little blue house",
      address: "Merewick · fictional town",
      ...HOME,
      category: "home",
      saved: true,
      notes: "Home. The spare key is with Dana.",
    },
  },
  cafe: {
    id: "demo-cafe",
    data: {
      name: "Fern & Finch café",
      address: "Market Square, Merewick · fictional",
      latitude: 52.262,
      longitude: 1.603,
      category: "food",
      saved: true,
      notes: "Good coffee and a quiet window seat.",
    },
  },
  studio: {
    id: "demo-studio",
    data: {
      name: "Northbank Studio",
      address: "3 Quay Street, Merewick · fictional",
      latitude: 52.265,
      longitude: 1.599,
      category: "work",
      saved: true,
    },
  },
  garden: {
    id: "demo-garden",
    data: {
      name: "Little Lantern garden",
      address: "Willowbank, Merewick · fictional",
      latitude: 52.267,
      longitude: 1.611,
      category: "outdoors",
      saved: true,
      notes: "Volunteer mornings are on Saturdays. Bring gloves.",
    },
  },
  library: {
    id: "demo-library",
    data: {
      name: "Merewick library",
      address: "Merewick · fictional",
      latitude: 52.264,
      longitude: 1.606,
      category: "culture",
      saved: true,
    },
  },
  graslei: {
    id: "demo-ghent-graslei",
    data: {
      name: "Graslei waterfront",
      address: "Ghent, Belgium",
      latitude: 51.0543,
      longitude: 3.7205,
      category: "outdoors",
      saved: true,
      notes: "Go back in the evening, when the lights come on.",
    },
  },
  castle: {
    id: "demo-ghent-castle",
    data: {
      name: "Gravensteen castle",
      address: "Ghent, Belgium",
      latitude: 51.0573,
      longitude: 3.7208,
      category: "culture",
      saved: false,
    },
  },
  waffles: {
    id: "demo-ghent-waffles",
    data: {
      name: "The Blue Bicycle waffle bar",
      address: "Ghent, Belgium · fictional",
      latitude: 51.0551,
      longitude: 3.7239,
      category: "food",
      saved: true,
      notes: "Carol says these were the best of the trip.",
    },
  },
} satisfies Record<string, SamplePlace>;

/** A week in Merewick up to yesterday, and the long weekend in Ghent a few weeks earlier. */
export function sampleWeek(now = Date.now()): TimelineImport {
  const { today, ghent } = storyDates(now);
  const visits: TimelineImport["visits"] = [];
  const journeys: TimelineImport["journeys"] = [];
  // Local times, so that yesterday is over wherever the demo is opened.
  const at = (day: string, time: string) => new Date(`${day}T${time}:00`);
  const visit = (day: string, place: SamplePlace, from: string, to: string) =>
    visits.push({
      id: `demo-${day}-${place.id.slice(5)}-${from.slice(0, 2)}`,
      placeId: place.id,
      data: {
        startTime: at(day, from),
        endTime: at(day, to),
        source: place === PLACES.home ? "manual" : "check-in",
        confidence: 1,
      },
    });
  for (let offset = 7; offset >= 1; offset--) {
    const day = addDays(today, -offset);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const saturday = weekday === 6;
    const destination = saturday ? PLACES.garden : weekday === 0 ? PLACES.cafe : PLACES.studio;
    visit(day, PLACES.home, "07:00", "08:40");
    visit(day, destination, "09:00", weekday === 0 ? "10:15" : saturday ? "12:30" : "17:30");
    if (weekday === 3) visit(day, PLACES.library, "17:45", "18:45");
    const cycling = saturday || weekday % 2 === 0;
    journeys.push({
      id: `demo-${day}-out`,
      data: {
        startTime: at(day, "08:40"),
        endTime: at(day, "09:00"),
        startLatitude: HOME.latitude,
        startLongitude: HOME.longitude,
        endLatitude: destination.data.latitude,
        endLongitude: destination.data.longitude,
        activityType: cycling ? "cycling" : "walking",
        distance: cycling ? 1500 : 850,
        source: "manual",
      },
    });
  }
  visit(ghent.start, PLACES.graslei, "16:30", "18:00");
  visit(addDays(ghent.start, 1), PLACES.castle, "10:00", "12:15");
  visit(addDays(ghent.start, 1), PLACES.waffles, "12:40", "13:30");
  visit(ghent.end, PLACES.graslei, "09:30", "10:30");
  return { places: Object.values(PLACES), visits, journeys, skipped: 0, traces: 0 };
}
