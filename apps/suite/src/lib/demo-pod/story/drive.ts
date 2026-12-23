// AUTHORED-BY Claude Opus 5.6
/**
 * Alice's Drive: the folders that the rest of her story talks about. Text files are written here;
 * the PDFs, drawings, sound and film are files in public/samples/drive (scripts/make-drive-samples.py
 * draws them) and the photos are the ones the Photos app shows, so the saved demo holds only
 * their names and sizes.
 */
import { SAMPLE_PHOTOS } from "@/apps/photos/demo/library";
import { assetMarker } from "../assets";
import { DEMO_ROOT, DEMO_WEBID } from "../constants";
import type { DemoSeedFile } from "../pod";
import { type SeedShare, shareDocument } from "../seed-permissions";
import { BOOKINGS, PEOPLE, shortDay, storyDates } from "./facts";

/** Files of the base seed that this Drive replaces with better ones. */
export const DRIVE_REPLACED =
  /^drive\/(?:data\.ttl$|notes\.md$|Archive\/$|Photos\/|Work\/(?:\.acl|Report\.pdf|Budget%202026\.csv)$)/;

/** Files in public/samples/drive, with their sizes. */
export const DRIVE_SAMPLES = {
  "flight-ex4q8r.pdf": 2390,
  "floor-plan.svg": 1151,
  "harbour-clip.webm": 41292,
  "harbour-map-proposal.pdf": 8256,
  "harbour-map-sketch.svg": 2154,
  "home-insurance.pdf": 3562,
  "letter-to-volunteers.docx": 36910,
  "lisbon-on-foot.pdf": 4756,
  "open-day-poster.pdf": 7212,
  "planting-guide.pdf": 4281,
  "poster-print-files.zip": 79356,
  "quay-in-the-morning.mp3": 80535,
  "receipt-paint.pdf": 1921,
  "receipt-seeds.pdf": 1930,
  "receipt-train.pdf": 1881,
  "studio-report.pdf": 4089,
} as const;

const TYPES: Record<string, string> = {
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  md: "text/markdown",
  mp3: "audio/mpeg",
  pdf: "application/pdf",
  svg: "image/svg+xml",
  webm: "video/webm",
  zip: "application/zip",
};
type Body = string | Uint8Array<ArrayBuffer>;
const sample = (name: keyof typeof DRIVE_SAMPLES): Body =>
  assetMarker({ path: `/samples/drive/${name}`, size: DRIVE_SAMPLES[name] });
const photo = (slug: (typeof SAMPLE_PHOTOS)[number]["slug"]): Body =>
  assetMarker({
    path: `/samples/photos/${slug}.jpg`,
    size: SAMPLE_PHOTOS.find((entry) => entry.slug === slug)?.size ?? 1,
  });
const lines = (...rows: string[]): string => `${rows.join("\n")}\n`;
const csv = (header: string, rows: readonly (readonly (string | number)[])[]): string =>
  lines(header, ...rows.map((row) => row.join(",")));

/** A fortnight of quay counts, by hour. Worked out rather than random, so each demo agrees. */
function visitorCounts(now: number): string {
  const day = new Date(now);
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() - 34);
  const rows: (string | number)[][] = [];
  for (let d = 0; d < 14; d += 1) {
    const weekend = [0, 6].includes(day.getDay());
    for (let hour = 8; hour <= 18; hour += 2) {
      const peak = 1 - Math.abs(hour - 13) / 9;
      const count = Math.round((weekend ? 210 : 90) * peak + ((d * 7 + hour * 5) % 23));
      rows.push([
        shortDay(day.toISOString().slice(0, 10)),
        `${String(hour).padStart(2, "0")}:00`,
        count,
        Math.round(count * (0.31 + (d % 4) / 50)),
        Math.round(count * 0.06),
      ]);
    }
    day.setDate(day.getDate() + 1);
  }
  return csv("Day,Hour,People,Took the ferry,With a pushchair", rows);
}

/** Every file of the Drive: its path, how many days ago it changed, and what it holds. */
function files(now: number): readonly (readonly [path: string, daysAgo: number, body: Body])[] {
  const { ghent, lisbon } = storyDates(now);
  return [
    [
      "notes.md",
      1.1,
      lines(
        "# Notes",
        "",
        "- Ask Bram about the sync service",
        "- Send Carol the big version of the waffle photo",
        "- Draft the launch plan in Docs",
      ),
    ],
    ["Cat on the bed.jpg", 13.2, photo("cat")],

    ["Harbour Map/Design proposal.pdf", 0.2, sample("harbour-map-proposal.pdf")],
    ["Harbour Map/Map sketch.svg", 2.3, sample("harbour-map-sketch.svg")],
    ["Harbour Map/Visitor counts.csv", 19.1, visitorCounts(now)],
    [
      "Harbour Map/Places on the map.csv",
      0.8,
      csv("Number,Place,Kind,Step free,Opens,Closes", [
        [1, "Harbour office", "Information", "Yes", "08:30", "17:00"],
        [2, "West pier", "Ferry", "Yes", "06:40", "21:10"],
        [3, "Fish market", "Food", "Yes", "07:00", "13:00"],
        [4, "East pier", "Boats", "No", "Always", ""],
        [5, "Lighthouse", "Viewpoint", "No", "10:00", "16:00"],
        [6, "Mill Lane toilets", "Toilets", "Yes", "08:00", "18:00"],
        [7, "Sailing club", "Boats", "Yes", "09:00", "19:00"],
        [8, "Quay kiosk", "Food", "Yes", "09:30", "16:30"],
        [9, "Bus stop 14", "Transport", "Yes", "Always", ""],
        [10, "Net loft gallery", "Culture", "No", "11:00", "17:00"],
        [11, "Tide steps", "Swimming", "No", "Always", ""],
        [12, "Slipway", "Boats", "Yes", "Always", ""],
      ]),
    ],
    [
      "Harbour Map/Interview notes.md",
      17.4,
      lines(
        "# Interviews on the quay",
        "",
        "31 people over two mornings. Names are not written down on purpose.",
        "",
        "## What they said",
        "",
        "> I only found out there was a ferry because I saw it leave.",
        "",
        "1. The printed map is **out of date** before the season starts.",
        "2. Nobody knows which pier is which.",
        "3. Steps matter more than distance.",
        "",
        "## What to try next",
        "",
        "- [x] Number the places instead of naming them",
        "- [x] Test the colours in direct sun",
        "- [ ] Ask the harbour office who changes the board",
        "",
        "| Group | People | Asked about |",
        "| --- | ---: | --- |",
        "| Visitors | 14 | Food, toilets |",
        "| Ferry passengers | 9 | Times |",
        "| Boat owners | 5 | Tides |",
        "| Harbour office | 3 | Changing the map |",
      ),
    ],
    ["Harbour Map/Quay in the morning.mp3", 18.2, sample("quay-in-the-morning.mp3")],
    ["Harbour Map/Harbour clip.webm", 18.1, sample("harbour-clip.webm")],
    ["Harbour Map/Site photos/Gulls on the wall.jpg", 18.3, photo("gulls")],
    ["Harbour Map/Site photos/Sailing boat.jpg", 18.3, photo("sailing-boat")],
    ["Harbour Map/Site photos/Seal by the slipway.jpg", 18.2, photo("seal")],
    ["Harbour Map/Site photos/Turbines at sunset.jpg", 18.2, photo("turbines")],

    [`Lisbon/Flights ${BOOKINGS.flight}.pdf`, 9.3, sample("flight-ex4q8r.pdf")],
    ["Lisbon/Lisbon on foot.pdf", 5.6, sample("lisbon-on-foot.pdf")],
    [
      "Lisbon/Who owes what.csv",
      3.4,
      csv("What,Who paid,Amount,Alice,Bob,Maya", [
        ["Flights", "Alice", "312.00", "104.00", "104.00", "104.00"],
        ["Flat (three nights)", "Maya", "390.00", "130.00", "130.00", "130.00"],
        ["Travel cards", "Bob", "27.00", "9.00", "9.00", "9.00"],
        ["Tile workshop", "Alice", "96.00", "32.00", "32.00", "32.00"],
      ]),
    ],
    [
      "Lisbon/Things to book.md",
      6.2,
      lines(
        "# Things to book",
        "",
        `We are there from ${shortDay(lisbon.start)} to ${shortDay(lisbon.end)}.`,
        "",
        "- [x] Flights",
        "- [x] Flat",
        "- [ ] Tile workshop (ask for the morning)",
        "- [ ] Table for three on Saturday",
      ),
    ],

    ["Little Lantern/Open day poster.pdf", 1.4, sample("open-day-poster.pdf")],
    ["Little Lantern/Planting guide.pdf", 11.5, sample("planting-guide.pdf")],
    ["Little Lantern/Letter to volunteers.docx", 4.2, sample("letter-to-volunteers.docx")],
    ["Little Lantern/Poster print files.zip", 1.3, sample("poster-print-files.zip")],
    [
      "Little Lantern/Plant stall prices.csv",
      4.4,
      csv("Plant,Pots,Price,Bed", [
        ["Tomato", 24, "2.50", 2],
        ["Basil", 18, "2.00", 2],
        ["Dahlia", 12, "4.50", 4],
        ["Courgette", 15, "2.50", 1],
        ["Runner bean", 30, "1.50", 1],
        ["Salad leaves", 20, "1.80", 5],
        ["Sunflower", 25, "1.50", 4],
        ["Garlic chives", 10, "2.20", 3],
      ]),
    ],
    ["Little Lantern/Pictures/Dahlia.jpg", 12.1, photo("dahlia")],
    ["Little Lantern/Pictures/First tomatoes.jpg", 12.1, photo("tomatoes")],
    ["Little Lantern/Pictures/Greenhouse.jpg", 12.0, photo("greenhouse")],
    ["Little Lantern/Pictures/Onion rows.jpg", 12.0, photo("onions")],
    ["Little Lantern/Pictures/Poppies.jpg", 11.9, photo("poppies")],

    [`Receipts/Train to Ghent ${BOOKINGS.ghentTrain}.pdf`, 27.5, sample("receipt-train.pdf")],
    ["Receipts/Paint for the hall.pdf", 8.6, sample("receipt-paint.pdf")],
    ["Receipts/Seeds and bulbs.pdf", 15.7, sample("receipt-seeds.pdf")],
    [
      "Receipts/Receipts.csv",
      8.5,
      csv("Shop,What,Amount,Claim it back", [
        ["Example Rail", "Train to Ghent", "228.00", "No"],
        ["Fernway Seeds", "Seeds and bulbs", "52.47", "Little Lantern"],
        ["Mill Lane Hardware", "Paint for the hall", "45.75", "No"],
        ["Merewick Print", "Map test prints", "18.60", "Northbank Studio"],
      ]),
    ],

    ["Home/Floor plan.svg", 61.2, sample("floor-plan.svg")],
    ["Home/Home insurance.pdf", 74.8, sample("home-insurance.pdf")],
    [
      "Home/Meter readings.csv",
      6.9,
      csv("Reading,Electricity (kWh),Gas (m³),Water (m³)", [
        ["First", 5120, 1841, 402],
        ["Second", 5318, 1932, 408],
        ["Third", 5502, 2007, 415],
        ["Fourth", 5661, 2051, 421],
        ["Fifth", 5803, 2074, 428],
        ["Latest", 5936, 2085, 436],
      ]),
    ],
    [
      "Home/Boiler.md",
      33.3,
      lines(
        "# Boiler",
        "",
        "If it stops, look at the dial first.",
        "",
        "1. The needle should be between **1** and **1.5**.",
        "2. If it is lower, open the tap underneath until it moves, then close it.",
        "3. Hold the button with the flame for five seconds.",
        "",
        "If that doesn't work, ask downstairs: theirs is the same.",
      ),
    ],

    ["Photos/Belfry in Ghent.jpg", 24.4, photo("ghent-belfry")],
    ["Photos/Coffee with Carol.jpg", 24.2, photo("coffee")],
    ["Photos/Ice rink at dusk.jpg", 24.1, photo("ghent-skating")],
    ["Photos/Waffle on the way.jpg", 24.3, photo("ghent-waffle")],
    [
      "Photos/Where these were taken.md",
      23.5,
      lines(
        "# Ghent",
        "",
        `${shortDay(ghent.start)} to ${shortDay(ghent.end)}, with Carol. The rest are in Photos.`,
      ),
    ],

    ["Work/Report.pdf", 2.1, sample("studio-report.pdf")],
    [
      "Work/Budget 2026.csv",
      9.2,
      csv("Category,Planned,Actual", [
        ["Travel", 1200, 980],
        ["Equipment", 800, 1020],
        ["Training", 600, 450],
        ["Software", 1440, 1440],
        ["Printing", 350, 288],
        ["Studio rent", 9600, 9600],
        ["Insurance", 720, 705],
        ["Photography", 1500, 1350],
      ]),
    ],
    [
      "Archive/Library signs/Hand-over notes.md",
      48.7,
      lines(
        "# Library signs",
        "",
        "Nine signs, all up. The artwork is with the library.",
        "",
        "- The blue is a little darker than the first proof.",
        "- Sign 4 is fixed with screws, not tape: the wall is damp.",
      ),
    ],
  ];
}

/** Who can open what: a folder's people can open everything in it. */
const SHARES: readonly (readonly [path: string, shares: readonly SeedShare[]])[] = [
  [
    "Harbour Map/",
    [
      { with: PEOPLE.bob.webId, edit: true },
      { with: PEOPLE.sam.webId, edit: true },
    ],
  ],
  [
    "Lisbon/",
    [
      { with: PEOPLE.bob.webId, edit: true },
      { with: PEOPLE.maya.webId, edit: true },
    ],
  ],
  ["Little Lantern/", [{ with: PEOPLE.dana.webId, edit: true }]],
  ["Work/", [{ with: PEOPLE.bob.webId }]],
  ["Photos/Waffle on the way.jpg", [{ with: "link" }]],
];

const address = (path: string) => `drive/${path.split("/").map(encodeURIComponent).join("/")}`;

export async function driveFiles(now: number): Promise<DemoSeedFile[]> {
  const Day = 86_400_000;
  const contents = files(now).map(([path, ago, body]): DemoSeedFile => {
    const extension = path.slice(path.lastIndexOf(".") + 1);
    return {
      path: address(path),
      body,
      contentType: TYPES[extension] ?? "application/octet-stream",
      modified: now - Math.round(ago * Day),
    };
  });
  const access = SHARES.map(([path, shares]) =>
    shareDocument(address(path), DEMO_ROOT, DEMO_WEBID, shares, now - 14 * Day),
  );
  return [...contents, ...(await Promise.all(access))];
}

/** The addresses of the files, for the demo's search. */
export const drivePaths = (now: number): readonly { path: string; modified: number }[] =>
  files(now).map(([path, ago]) => ({
    path: address(path),
    modified: now - Math.round(ago * 86_400_000),
  }));
