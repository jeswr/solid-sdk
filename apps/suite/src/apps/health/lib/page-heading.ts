// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { CATALOGUE } from "./data/metrics";

const HEADINGS: Record<string, string> = {
  "/health": "Summary",
  "/health/diary": "Diary",
  "/health/diary/patterns": "Patterns",
  "/health/workouts": "Workouts",
  "/health/medications": "Medicines",
  "/health/conditions": "Conditions",
  "/health/immunisations": "Immunisations",
  "/health/import": "Import",
  "/health/export": "Export",
  "/health/search": "Search",
  "/health/knowledge": "Assistant knowledge",
};
/** What a page is called, known from its address before anything on it has loaded. */
export function pageHeading(path: string): string {
  const pathname = path.replace(/(?<=.)\/$/, "");
  const metric = /^\/health\/m\/([^/]+)$/.exec(pathname)?.[1];
  return (
    HEADINGS[pathname] ??
    CATALOGUE.find(({ id }) => id === metric)?.label ??
    (pathname.startsWith("/health/w/") ? "Workout" : "Health")
  );
}
