// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { calendarDay, shiftDay } from "@jeswr/suite-insights";
import type { Source } from "./sources";

/** The normal read includes today. The longer Trends read covers 365 complete days before it. */
export const startOfHistory = (today: string, year = false) => shiftDay(today, year ? -365 : -149);

/** Reuse a longer read without changing the sample used to look for links or weekly changes. */
export function recentSources(sources: Source[], now: Date, zone: string): Source[] {
  const start = startOfHistory(calendarDay(now, zone));
  return sources.map((source): Source => {
    if (source.status !== "found") return source;
    const days = new Set<string>();
    const series = source.series.map((s) => ({
      ...s,
      points: s.points.filter((p) => {
        const day = calendarDay(p.at, zone);
        if (day < start) return false;
        days.add(day);
        return true;
      }),
    }));
    return {
      ...source,
      series,
      days: days.size,
      status: days.size || series.some((s) => s.suppressed) ? "found" : "empty",
    };
  });
}
