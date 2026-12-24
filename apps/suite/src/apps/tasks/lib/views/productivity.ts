// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/**
 * Productivity stats (06-tasks §1 parity "productivity stats"): pure counts over the
 * completed tasks already in the view projection. Nothing new is written to the pod.
 */
import { addDays, localDayKey, shortDayLabel, startOfWeek, type WeekStart } from "./days";
import { taskDayKey } from "./today";
import type { TaskView } from "./types";

export interface ProductivityDay {
  readonly dayKey: string;
  readonly label: string;
  readonly count: number;
}
export interface ProductivityProject {
  readonly projectUrl: string;
  readonly title: string;
  readonly count: number;
}
export interface ProductivityStats {
  readonly today: number;
  readonly thisWeek: number;
  /** Completions last week up to the same weekday, so the two weeks compare like with like. */
  readonly lastWeekByNow: number;
  /** Open tasks due today or earlier. */
  readonly dueToday: number;
  /** Open tasks due in the six days after today. */
  readonly dueNext: number;
  /** Consecutive days with at least one completion, ending today (or yesterday). */
  readonly streak: number;
  /** The last `days` days, oldest first, ending today. */
  readonly days: readonly ProductivityDay[];
  readonly busiest: number;
  /** Completions since the start of this week by project, most first. */
  readonly projects: readonly ProductivityProject[];
}

export function productivityStats(
  views: readonly TaskView[],
  now: Date,
  weekStart: WeekStart,
  days = 7,
): ProductivityStats {
  const perDay = new Map<string, number>();
  const todayKey = localDayKey(now);
  const weekKey = localDayKey(startOfWeek(now, weekStart));
  const lastWeekStart = localDayKey(addDays(startOfWeek(now, weekStart), -7));
  const lastWeekEnd = localDayKey(addDays(now, -7));
  const nextEnd = localDayKey(addDays(now, 6));
  const projects = new Map<string, ProductivityProject>();
  let thisWeek = 0;
  let lastWeekByNow = 0;
  let dueToday = 0;
  let dueNext = 0;
  for (const task of views) {
    if (task.state === "open") {
      const due = taskDayKey(task);
      if (due && due <= todayKey) dueToday += 1;
      else if (due && due <= nextEnd) dueNext += 1;
    }
    if (task.state !== "closed" || !task.completedAt) continue;
    const key = localDayKey(task.completedAt);
    if (key > todayKey) continue;
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
    if (key >= lastWeekStart && key <= lastWeekEnd) lastWeekByNow += 1;
    if (key < weekKey) continue;
    thisWeek += 1;
    const project = projects.get(task.projectUrl);
    projects.set(task.projectUrl, {
      projectUrl: task.projectUrl,
      title: task.projectTitle || "Project",
      count: (project?.count ?? 0) + 1,
    });
  }
  const recent = Array.from({ length: days }, (_, index) => {
    const date = addDays(now, index - days + 1);
    const dayKey = localDayKey(date);
    return { dayKey, label: shortDayLabel(date), count: perDay.get(dayKey) ?? 0 };
  });
  let streak = 0;
  // A day without completions yet does not break yesterday's streak.
  let cursor = perDay.has(todayKey) ? now : addDays(now, -1);
  while (perDay.has(localDayKey(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return {
    today: perDay.get(todayKey) ?? 0,
    thisWeek,
    lastWeekByNow,
    dueToday,
    dueNext,
    streak,
    days: recent,
    busiest: Math.max(0, ...recent.map((day) => day.count)),
    projects: [...projects.values()].sort(
      (a, b) => b.count - a.count || a.title.localeCompare(b.title),
    ),
  };
}
