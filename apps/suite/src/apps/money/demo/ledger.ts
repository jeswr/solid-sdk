// AUTHORED-BY Claude Opus 5.6
/**
 * What the demo persona spends: plain rows for the months up to today, worked out from the date
 * alone, so a retry gives the same rows. Every shop and company is fictional.
 */
import { addDays, storyDates } from "@/lib/demo-pod/story/facts";

export type SampleAccount = "current" | "card";
export interface SampleRow {
  readonly day: string;
  readonly account: SampleAccount;
  readonly description: string;
  /** Pence; negative for money out. */
  readonly pence: number;
  /** The label of its category; none for the few left to file. */
  readonly category?: string;
}
export interface SampleTransfer {
  readonly day: string;
  readonly from: SampleAccount;
  readonly to: SampleAccount | "savings";
  readonly pence: number;
}

/** Whole months in the sample, counting this one. */
const MONTHS = 6;
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const monthOf = (day: string) => day.slice(0, 7);

/** The first day of the sample: the first of the month, five months ago. */
export function sampleStart(today: string): string {
  const date = new Date(`${monthOf(today)}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - (MONTHS - 1));
  return date.toISOString().slice(0, 10);
}

/** An even spread of whole numbers below `size` that depends only on the day and a name. */
function pick(day: string, name: string, size: number): number {
  let hash = 2166136261;
  for (const character of `${name}:${day}`) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) % size;
}
const between = (day: string, name: string, low: number, high: number) =>
  low + pick(day, name, high - low + 1);

/** Payments on the same date each month: [day, who, pence, category]. */
const MONTHLY: readonly (readonly [number, string, number, string])[] = [
  [1, "Northbank Studio · Salary", 276_000, "Salary"],
  [1, "Willow Court · Rent", -110_000, "Rent"],
  [2, "Kite & Co Gym", -3_200, "Health"],
  [3, "Songbird Music", -999, "Subscriptions"],
  [5, "Merewick Council · Council tax", -13_800, "Council tax"],
  [8, "Fibrewren Broadband", -2_900, "Phone"],
  [12, "Mobile plan", -1_800, "Phone"],
  [15, "Merewick Water", -2_860, "Utilities"],
  [19, "Lumen Stream", -1_099, "Subscriptions"],
  [24, "Cloudberry Storage", -249, "Subscriptions"],
  [27, "Bright Home Insurance", -1_425, "Utilities"],
];
/** Warmer months cost less. */
const ENERGY = [9_640, 9_420, 8_910, 8_260, 7_780, 7_520, 7_480, 7_510, 7_900, 8_480, 9_050, 9_510];

const EATING_OUT = ["The Corner Kitchen", "Saffron & Salt", "Noodle Barn", "Tin Roof Pizza"];
const FUN = ["Weekend cinema", "Paper Lane Books", "The Anchor Social", "Merewick Arts Centre"];
const SHOPS = ["Fern & Field Home", "Thimble Clothing", "Merewick Hardware", "Northgate Supplies"];

function everyday(day: string): SampleRow[] {
  const rows: SampleRow[] = [];
  const spend = (account: SampleAccount, description: string, pence: number, category: string) =>
    rows.push({ day, account, description, pence: -pence, category });
  const week = weekday(day);
  if (week === 6)
    spend("card", "Green Lane Market", between(day, "shop", 4_120, 5_980), "Groceries");
  if (week === 3) spend("card", "Mill Road Grocer", between(day, "mid", 1_340, 2_260), "Groceries");
  if (week === 1 && pick(day, "corner", 4) > 0)
    spend("current", "Harbour Corner Shop", between(day, "corner-cost", 310, 890), "Groceries");
  if (week > 0 && week < 6) {
    if (pick(day, "coffee", 5) < 2)
      spend(
        "card",
        "Pilot Light Coffee",
        [340, 360, 410, 685][pick(day, "cup", 4)] as number,
        "Coffee",
      );
    if (pick(day, "tram", 5) < 3)
      spend(
        "current",
        "City Transport",
        [280, 560, 420][pick(day, "fare", 3)] as number,
        "Transport",
      );
    if (pick(day, "lunch", 9) === 0)
      spend("card", "Bao Street Lunch", between(day, "lunch-cost", 780, 1_120), "Eating out");
  }
  if (week === 5 && pick(day, "dinner", 4) > 0)
    spend(
      "card",
      EATING_OUT[pick(day, "place", EATING_OUT.length)] as string,
      between(day, "dinner-cost", 1_450, 2_990),
      "Eating out",
    );
  if (week === 0 && pick(day, "fun", 5) < 3)
    spend(
      "card",
      FUN[pick(day, "venue", FUN.length)] as string,
      between(day, "fun-cost", 850, 1_850),
      "Fun",
    );
  if (week === 6 && pick(day, "train", 4) === 0)
    spend("current", "Harbour Trains", between(day, "train-cost", 1_120, 1_980), "Transport");
  if (pick(day, "shopping", 17) === 0)
    spend(
      "card",
      SHOPS[pick(day, "store", SHOPS.length)] as string,
      between(day, "shopping-cost", 1_290, 4_250),
      "Shopping",
    );
  if (pick(day, "chemist", 31) === 0)
    spend("current", "Merewick Pharmacy", between(day, "chemist-cost", 420, 1_280), "Health");
  if (pick(day, "gift", 37) === 0)
    spend("card", "Marigold Flowers", between(day, "gift-cost", 1_600, 2_800), "Gifts");
  return rows;
}

/** What the story's trips and plans cost. Later days are not in the ledger yet. */
function story(now: number): SampleRow[] {
  const { today, ghent } = storyDates(now);
  const row = (
    day: string,
    description: string,
    pence: number,
    category: string,
    account: SampleAccount = "card",
  ): SampleRow => ({ day, account, description, pence: -pence, category });
  return [
    row(addDays(ghent.start, -14), "Example Rail · Ghent return", 11_800, "Travel"),
    row(ghent.start, "Canal House Rooms, Ghent", 16_400, "Travel"),
    row(ghent.start, "Supper by the canal, Ghent", 3_820, "Eating out"),
    row(addDays(ghent.start, 1), "Gravensteen castle, Ghent", 2_200, "Fun"),
    row(addDays(ghent.start, 1), "The Blue Bicycle, Ghent", 1_460, "Eating out"),
    row(addDays(today, -10), "Little Lantern garden · Seeds and pots", 2_745, "Fun"),
    row(
      addDays(today, -6),
      "Example Air · Lisbon return, three people",
      40_800,
      "Travel",
      "current",
    ),
    row(addDays(today, -3), "Example Stays · Lisbon flat", 33_000, "Travel", "current"),
  ];
}

/** The latest card payments, still as the bank writes them, for the person to file. */
const UNFILED = [
  [1, "SQ *PILOT LIGHT 4471", 385],
  [2, "Paper Lane Books", 1_299],
  [4, "MWK PARKING 0023", 460],
  [8, "NORTHGATE*8841 ONLINE", 2_150],
] as const;

export function sampleLedger(now: number): { rows: SampleRow[]; transfers: SampleTransfer[] } {
  const { today } = storyDates(now);
  const start = sampleStart(today);
  const rows: SampleRow[] = [];
  const transfers: SampleTransfer[] = [];
  const told = story(now).filter((row) => row.day >= start && row.day <= today);
  const unfiled = UNFILED.map(([ago, description, pence]) => ({
    day: addDays(today, -ago),
    account: "card" as const,
    description,
    pence: -pence,
  }));
  for (let day = start; day <= today; day = addDays(day, 1)) {
    const date = Number(day.slice(8));
    for (const [on, description, pence, category] of MONTHLY)
      if (on === date) rows.push({ day, account: "current", description, pence, category });
    if (date === 12)
      rows.push({
        day,
        account: "current",
        description: "Bright Energy",
        pence: -(ENERGY[Number(day.slice(5, 7)) - 1] as number),
        category: "Utilities",
      });
    if (date === 23 && monthOf(day) !== monthOf(today) && Number(day.slice(5, 7)) % 2 === 0)
      rows.push({
        day,
        account: "current",
        description: "Poster design for Dana Finch",
        pence: 18_000,
        category: "Freelance",
      });
    // A weekend away replaces that day's usual spending.
    if (!told.some((row) => row.day === day && row.description.endsWith("Ghent")))
      rows.push(...everyday(day));
    rows.push(
      ...told.filter((row) => row.day === day),
      ...unfiled.filter((row) => row.day === day),
    );
    if (date === 4) transfers.push({ day, from: "current", to: "savings", pence: 55_000 });
    if (date === 20) {
      // The card is paid off each month: everything spent on it by the end of the month before.
      const owed = rows.reduce(
        (sum, row) =>
          row.account === "card" && monthOf(row.day) < monthOf(day) ? sum - row.pence : sum,
        0,
      );
      const paid = transfers.reduce((sum, row) => (row.to === "card" ? sum + row.pence : sum), 0);
      const due = owed + CARD_OPENING - paid;
      if (due > 0) transfers.push({ day, from: "current", to: "card", pence: due });
    }
  }
  return { rows, transfers };
}

/** What the card already owed when the sample starts. */
export const CARD_OPENING = 21_460;

/** The same plan every month, a little above what the months usually come to. */
export const SAMPLE_BUDGET: readonly (readonly [category: string, amount: string])[] = [
  ["Rent", "1100"],
  ["Council tax", "138"],
  ["Utilities", "140"],
  ["Phone", "47"],
  ["Subscriptions", "24"],
  ["Groceries", "340"],
  ["Eating out", "140"],
  ["Coffee", "50"],
  ["Transport", "75"],
  ["Travel", "250"],
  ["Fun", "80"],
  ["Shopping", "90"],
  ["Health", "50"],
  ["Gifts", "35"],
];

export const SAMPLE_CATEGORIES: readonly (readonly [string, readonly string[]])[] = [
  ["Income", ["Salary", "Freelance"]],
  ["Bills", ["Rent", "Council tax", "Utilities", "Phone", "Subscriptions"]],
  ["Food", ["Groceries", "Eating out", "Coffee"]],
  ["Transport", []],
  ["Travel", []],
  ["Fun", []],
  ["Shopping", []],
  ["Health", []],
  ["Gifts", []],
];
