// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { CATALOGUE, type MetricId } from "./data/metrics";

/** What people call each measure, besides the name Health gives it. */
const ALSO_CALLED: Record<MetricId, string> = {
  steps: "walking step count",
  heartRate: "pulse beats per minute",
  sleep: "hours slept",
  weight: "body weight",
  "blood-pressure": "bp systolic diastolic",
  glucose: "blood sugar",
  temperature: "fever",
  oxygen: "spo2 oxygen saturation",
  height: "how tall",
};
/** The page of each measure, as a search finds it. */
export const MEASURE_PAGES = [
  ...CATALOGUE.map(({ id, label }) => ({
    id,
    name: label,
    text: ALSO_CALLED[id],
    href: `/health/m/${id}`,
  })),
  { id: "goals", name: "Goals", text: "targets", href: "/health?open=goals" },
  {
    id: "import",
    name: "Import",
    text: "restore Apple Health CSV GPX FHIR",
    href: "/health/import",
  },
  { id: "export", name: "Export", text: "download FHIR", href: "/health/export" },
  {
    id: "appointment",
    name: "Summary for an appointment",
    text: "doctor visit print PDF share",
    href: "/health/export#appointment",
  },
];
/** The same for the suggestions while somebody types, which look in the storage otherwise. */
export const measureSuggestions = (owner: string) =>
  MEASURE_PAGES.map(({ name, text, href }) => ({
    id: href,
    title: name,
    body: text,
    href,
    type: "data" as const,
    app: "health" as const,
    owner,
  }));
