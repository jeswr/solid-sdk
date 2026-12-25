// AUTHORED-BY Claude Opus 5.6
/** Where in Health something that is kept in its folder opens. */
import { encodeRef } from "@/lib/refs";

const RECORDS = new Set(["conditions", "immunisations", "medications"]);
/** The pages of what Health measures, by the end of the address Health gives a reading. */
const PAGES: Readonly<Record<string, string>> = {
  steps: "steps",
  heartRate: "heartRate",
  sleep: "sleep",
  weight: "weight",
  systolic: "blood-pressure",
  diastolic: "blood-pressure",
  glucose: "glucose",
  temperature: "temperature",
  oxygen: "oxygen",
  height: "height",
};
export const recordHref = (kind: string, iri: string) => `/health/${kind}?open=${encodeRef(iri)}`;
export const workoutHref = (iri: string) => `/health/w/${encodeRef(iri)}`;
/** A meal or symptom is known by its document. */
export const diaryHref = (url: string) => `/health/diary?open=${encodeRef(url)}`;

/** The page for an address below `folder`, Health's own. Health's first page when it has none. */
export function healthHref(iri: string, folder: string): string {
  const [url, fragment] = iri.split("#") as [string, string?];
  const [section, item, file] = url.slice(folder.length).split("/") as [string, string?, string?];
  // A link to only the document means what the document is about.
  const about = fragment === undefined ? `${url}#it` : iri;
  // A year of workouts from Apple Health is about all of them.
  if (section === "workouts" && /^apple-\d{4}\.ttl$/.test(item ?? "") && fragment === undefined)
    return "/health/workouts";
  if (section === "workouts" && item)
    return workoutHref(
      // An imported workout is a folder, which holds its route as well.
      file === undefined || fragment !== undefined
        ? about
        : `${folder}workouts/${item}/index.ttl#it`,
    );
  // Other apps may keep all of theirs in one document.
  if (/^(?:workouts|activities)\.ttl$/.test(section))
    return fragment === undefined ? "/health/workouts" : workoutHref(iri);
  if (RECORDS.has(section)) return item ? recordHref(section, about) : `/health/${section}`;
  if (section === "diary") return item && file ? diaryHref(url) : "/health/diary";
  const kind = /-([A-Za-z]+)$/.exec((section === "observations" && fragment) || "")?.[1];
  const page = kind !== undefined && Object.hasOwn(PAGES, kind) ? PAGES[kind] : undefined;
  return page ? `/health/m/${page}` : "/health";
}
