// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
//
// A workout as Apple Health exports it. What it needs besides its own attributes is in the
// elements inside it, so it is only complete once its element ends.
import { convertUnit, type HealthUnit } from "../units";
import { parseAppleDate } from "./apple-health.js";
import type { ActivityType } from "./model.js";

export interface AppleWorkout {
  /** The same in every export, however that one writes its times or distances. */
  identity: string;
  activity: ActivityType;
  /** What it was, when `activity` has no word for it. */
  name: string | undefined;
  start: Date;
  end: Date;
  /** In metres. */
  distance: number | undefined;
  /** Active energy, in kilocalories. */
  calories: number | undefined;
  /** File references in export order. Neither these nor the energy affect identity. */
  routes: string[];
  source: string;
}
export type AppleAttributes = Readonly<Record<string, string | undefined>>;

const NAME_LENGTH = 200;
const ACTIVITIES = new Map<string, ActivityType>([
  ["Running", "Run"],
  ["Walking", "Walk"],
  ["Hiking", "Hike"],
  ["Cycling", "Ride"],
]);
/** Names that Health already uses for a kind, or that Apple's own word doesn't give in English. */
const NAMES = new Map<string, string>([
  ["Soccer", "Football"],
  ["AmericanFootball", "American football"],
  ["AustralianFootball", "Australian football"],
  ["Dance", "Dancing"],
  ["CardioDance", "Dancing"],
  ["SocialDance", "Dancing"],
  ["DanceInspiredTraining", "Dancing"],
  ["TraditionalStrengthTraining", "Strength training"],
  ["FunctionalStrengthTraining", "Strength training"],
  ["HighIntensityIntervalTraining", "High-intensity interval training"],
  ["CrossCountrySkiing", "Cross-country skiing"],
  ["TrackAndField", "Athletics"],
  ["SwimBikeRun", "Multisport"],
]);
/** "HKWorkoutActivityTypeStairClimbing" is "Stair climbing", also for kinds Apple adds later. */
function kindOf(type: string): Pick<AppleWorkout, "activity" | "name"> {
  const word = type.replace(/^HKWorkoutActivityType/, "");
  const activity = ACTIVITIES.get(word);
  if (activity) return { activity, name: undefined };
  // "Other" is no name, and neither is the number of a kind that the phone had no word for.
  if (word === "Other" || !/^[A-Z][A-Za-z0-9]*$/.test(word))
    return { activity: "Other", name: undefined };
  const words = word.replace(/([a-z\d])([A-Z])/g, "$1 $2");
  const name = NAMES.get(word) ?? words.charAt(0) + words.slice(1).toLowerCase();
  return { activity: "Other", name: name.slice(0, NAME_LENGTH) };
}

const LENGTHS = new Map<string, HealthUnit>([
  ["km", "km"],
  ["m", "m"],
  ["cm", "cm"],
  ["mi", "[mi_i]"],
  ["yd", "[yd_i]"],
  ["ft", "[ft_i]"],
]);
const TIMES = new Map<string, HealthUnit>([
  ["s", "s"],
  ["min", "min"],
  ["hr", "h"],
  ["h", "h"],
]);
/** Apple's "Cal" is a kilocalorie. */
const ENERGIES = new Map<string, HealthUnit>([
  ["kcal", "kcal"],
  ["Cal", "kcal"],
  ["kJ", "kJ"],
  ["J", "J"],
]);
const KEPT_IN = { length: "m", duration: "s", energy: "kcal" } as const;
/** An amount in the unit Health keeps it in; undefined when there is none, or none that Health can convert. */
function amount(
  value: string | undefined,
  unit: string | undefined,
  units: ReadonlyMap<string, HealthUnit>,
  measure: keyof typeof KEPT_IN,
): number | undefined {
  const code = units.get(unit ?? "");
  const number = Number(value);
  if (!code || !(number > 0) || !Number.isFinite(number)) return undefined;
  // Twelve figures, so that 5.1 km is 5100 m and not 5099.999999999999.
  return Number(convertUnit(number, code, KEPT_IN[measure], measure).toPrecision(12));
}

const DISTANCE = "HKQuantityTypeIdentifierDistance";
const TRAVELLED: Partial<Record<ActivityType, string>> = {
  Run: `${DISTANCE}WalkingRunning`,
  Walk: `${DISTANCE}WalkingRunning`,
  Hike: `${DISTANCE}WalkingRunning`,
  Ride: `${DISTANCE}Cycling`,
};
/**
 * How far. Older exports say so on the workout, newer ones in its statistics. A ride can have the
 * steps taken in it as well, so only a workout of several sports adds its distances up.
 */
function distanceOf(
  { totalDistance, totalDistanceUnit, workoutActivityType }: AppleAttributes,
  statistics: readonly AppleAttributes[],
  activity: ActivityType,
): number | undefined {
  const total = amount(totalDistance, totalDistanceUnit, LENGTHS, "length");
  if (total !== undefined) return total;
  const found = statistics.flatMap(({ type, sum, unit }) => {
    const metres = type?.startsWith(DISTANCE) && amount(sum, unit, LENGTHS, "length");
    return metres ? [{ type, metres }] : [];
  });
  if (!found.length) return undefined;
  const all = found.map(({ metres }) => metres);
  if (workoutActivityType === "HKWorkoutActivityTypeSwimBikeRun")
    return all.reduce((sum, metres) => sum + metres, 0);
  return found.find(({ type }) => type === TRAVELLED[activity])?.metres ?? Math.max(...all);
}

/** Energy burned. Older exports say so on the workout, newer ones in its statistics. */
function caloriesOf(
  { totalEnergyBurned, totalEnergyBurnedUnit }: AppleAttributes,
  statistics: readonly AppleAttributes[],
): number | undefined {
  const active = statistics.find(
    ({ type }) => type === "HKQuantityTypeIdentifierActiveEnergyBurned",
  );
  return (
    amount(totalEnergyBurned, totalEnergyBurnedUnit, ENERGIES, "energy") ??
    amount(active?.sum, active?.unit, ENERGIES, "energy")
  );
}

/** Reads one workout, given the statistics directly inside it. Throws when it has no usable time. */
export function appleWorkout(
  attributes: AppleAttributes,
  statistics: readonly AppleAttributes[],
  routes: string[] = [],
): AppleWorkout {
  const type = attributes.workoutActivityType ?? "";
  const start = parseAppleDate(attributes.startDate ?? "");
  // Apple's length leaves the breaks out, and Health keeps a length as a start and an end.
  const seconds = amount(attributes.duration, attributes.durationUnit, TIMES, "duration");
  const finish = attributes.endDate ? parseAppleDate(attributes.endDate) : undefined;
  const end = seconds === undefined ? finish : new Date(start.getTime() + seconds * 1000);
  if (!end || !(end > start)) throw new TypeError("Missing Apple Health workout length");
  // A year is part of the address it is kept at.
  if (![start, end].every((at) => /^\d{4}-/.test(at.toISOString())))
    throw new TypeError("Invalid Apple Health date");
  const source = attributes.sourceName?.trim() || "Apple Health";
  const kind = kindOf(type);
  return {
    // Not all the attributes: the same workout has other ones in an older export, and its times
    // are written in the time zone the phone was in when the file was made.
    identity: JSON.stringify([type, source, start.toISOString(), (finish ?? end).toISOString()]),
    ...kind,
    start,
    end,
    distance: distanceOf(attributes, statistics, kind.activity),
    calories: caloriesOf(attributes, statistics),
    routes,
    source,
  };
}
