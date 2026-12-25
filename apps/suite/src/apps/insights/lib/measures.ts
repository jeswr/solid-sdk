// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { Series } from "@jeswr/suite-insights";

/** The same names and units for online and offline charts. No labels come from a saved copy. */
const FIXED: Record<string, [string, string, Series["aggregation"]]> = {
  "health.steps": ["Steps", "steps", "sum"],
  "health.sleep": ["Sleep", "min", "sum"],
  "health.heartRate": ["Heart rate", "bpm", "mean"],
  "health.weight": ["Weight", "kg", "last"],
  "music.listens": ["Music listens", "plays", "sum"],
  "calendar.events": ["Calendar events", "events", "sum"],
  "tasks.completed": ["Tasks completed", "tasks", "sum"],
  "journal.mood": ["Mood", "out of 5", "mean"],
};
export function measure(id: string): Omit<Series, "points"> {
  const fixed = FIXED[id];
  if (fixed) {
    const [label, unit, aggregation] = fixed;
    return { id, label, unit, aggregation };
  }
  const currency = /^money\.spending\.([A-Z]{3})$/.exec(id)?.[1];
  if (!currency) throw new TypeError("Unknown measure");
  return { id, label: `Spending (${currency})`, unit: currency, aggregation: "sum" };
}
