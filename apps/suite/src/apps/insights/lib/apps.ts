// AUTHORED-BY Claude Opus 5.6

/** Each app Insights reads: where it opens, and what starts giving it something to go on. */
export const APPS: Record<string, { label: string; href: string; start: string; task: string }> = {
  health: {
    label: "Health",
    href: "/health",
    start: "/health/import",
    task: "Import steps, sleep or weight",
  },
  money: { label: "Money", href: "/money", start: "/money/import", task: "Import a statement" },
  journal: {
    label: "Journal",
    href: "/journal",
    start: "/journal",
    task: "Write an entry and pick a mood",
  },
  music: { label: "Music", href: "/music", start: "/music/import", task: "Import what you play" },
  tasks: { label: "Tasks", href: "/tasks", start: "/tasks", task: "Tick off what you finish" },
  calendar: { label: "Calendar", href: "/calendar", start: "/calendar", task: "Add your events" },
};

/** Where the records behind a series are kept, at the day itself in the apps that can open one. */
export function recordsLink(seriesId: string, day?: string) {
  const id = seriesId.slice(0, seriesId.indexOf("."));
  const { label, href } = APPS[id] ?? { label: "Home", href: "/home" };
  if (id === "health") return { label, day: false, href: `/health/m/${seriesId.slice(7)}` };
  if (id === "music") return { label, day: false, href: "/music/history" };
  if (id === "tasks") return { label, day: false, href: "/tasks/completed" };
  if (day && id === "money")
    return {
      label,
      day: true,
      href: `/money/transactions?${new URLSearchParams({ period: "custom", from: day, to: day })}`,
    };
  if (day && id === "calendar") return { label, day: true, href: `/calendar/day?d=${day}` };
  return { label, day: false, href };
}
