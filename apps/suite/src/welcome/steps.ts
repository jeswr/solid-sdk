// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import type { AppSlug } from "@jeswr/suite-ui";

import type { guide } from "./guide";

type GuideTask = Extract<keyof typeof guide.english, `try${string}`>;

export interface WalkthroughStep {
  id: AppSlug | "photos-music-money" | "feedback";
  tasks: readonly GuideTask[];
  destinations: readonly { app?: AppSlug; href: string }[];
}

const destination = (app: AppSlug) => ({ app, href: `/${app}` });
const single = (id: AppSlug, ...tasks: GuideTask[]): WalkthroughStep => ({
  id,
  tasks,
  destinations: [destination(id)],
});

// The shell needs the stable IDs and routes for progress, but no guide copy until a guide is open.
export const walkthroughSteps: readonly WalkthroughStep[] = [
  single("home", "tryHome", "tryRecent"),
  single("drive", "tryFolder", "tryUpload"),
  single("docs", "tryEdit", "tryDocument"),
  single("tasks", "tryTask", "tryDue"),
  single("calendar", "tryWeek", "tryEvent"),
  single("contacts", "tryContact", "tryDetails"),
  {
    id: "photos-music-money",
    tasks: ["tryPhotos", "tryMusic", "tryMoney"],
    destinations: [destination("photos"), destination("music"), destination("money")],
  },
  single("permissions", "tryAccess", "trySharing"),
  { id: "feedback", tasks: ["tryReflect", "tryFeedback"], destinations: [{ href: "/feedback" }] },
];

/** The untried step for the page that is open, or else the first untried one; and what follows. */
export function stepsFor(pathname: string, done: readonly string[]) {
  const remaining = walkthroughSteps.filter((step) => !done.includes(step.id));
  const open = remaining.findIndex((step) =>
    step.destinations.some(({ href }) => pathname === href || pathname.startsWith(`${href}/`)),
  );
  const index = Math.max(open, 0);
  return { current: remaining[index], next: remaining[index + 1] ?? remaining[index - 1] };
}
