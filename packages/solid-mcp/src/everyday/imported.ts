// AUTHORED-BY Claude Opus 5.6
/**
 * Calendars copied in from Google, which the Calendar app shows beside the person's own. An
 * import keeps a whole calendar in one document and replaces it next time, so nothing in one is
 * ever changed here.
 */
import {
  type CalendarDate,
  type CalendarEvent,
  EventDoc,
  fromWallClock,
  type ModelNode,
  readEvent,
} from "@jeswr/solid-scheduling/events";
import { NS, termsEqual } from "@jeswr/suite-vocab";
import type { Store } from "n3";
import type { PodPort } from "../pod-port.js";
import type { AppReader } from "./reader.js";
import { line } from "./text.js";
import { FRESH } from "./writer.js";

const EVENT = `${NS.SCHEMA}Event`;
/** A log of what was done in Google Calendar, not appointments. */
const LOG = /\/google-calendar-activity[^/]*\.ttl$/;

function title(url: string): string {
  if (!url.includes("/google-takeout/")) return "Google Calendar";
  let name = url.slice(url.lastIndexOf("/") + 1, -".ttl".length);
  try {
    // The importer writes "%" as "~", and Google adds an address to names of shared calendars.
    name = decodeURIComponent(name.replaceAll("~", "%"));
  } catch {
    // Not a name the importer wrote: shown as it is.
  }
  return (
    line(name.replace(/\.ics$/i, "").replace(/_[^_]*@[a-z.]*calendar\.google\.com$/, "")) ||
    "Google Calendar"
  );
}

/** The imported calendars, by the document that holds each. */
export async function readImports(
  pod: PodPort,
  reader: AppReader,
): Promise<{ url: string; name: string }[]> {
  const imports = new URL("integrations/", pod.root).href;
  const folders = new Set(
    (await reader.registrations(EVENT)).flatMap(({ container }) =>
      container?.startsWith(imports) ? [container] : [],
    ),
  );
  const files = await Promise.all([...folders].map((folder) => reader.files(folder)));
  return [...new Set(files.flat())]
    .filter((url) => url.endsWith(".ttl") && !LOG.test(url))
    .map((url) => ({ url, name: title(url) }));
}

/** Dates taken out of a series are written as clock times in the zone of its rule. */
function ruleDates(rule: ModelNode, name: string): CalendarDate[] {
  const zone = rule.text(`${NS.SCHEMA}scheduleTimezone`);
  return rule.values(name, (term) => {
    const written = term.value;
    if (zone && /T[\d:.]+$/.test(written))
      try {
        return fromWallClock(new Date(`${written}Z`), zone);
      } catch {
        // An unknown zone, or a time its clocks skip: read as it stands.
      }
    return rule.dateValue(term);
  });
}

/** The events of one imported calendar; `unreadable` hears of each that makes no sense. */
export function importedEvents(
  dataset: Store,
  unreadable: (error: unknown) => void,
): { id: string; event: CalendarEvent }[] {
  const ids = new Set<string>();
  for (const { subject, object } of dataset.match(null, FRESH.namedNode(`${NS.RDF}type`), null))
    if (subject.termType === "NamedNode" && termsEqual(object.value, EVENT)) ids.add(subject.value);
  return [...ids].flatMap((id) => {
    try {
      const doc = new EventDoc(id, dataset, FRESH);
      // Looser than the Calendar app's own events: no title, or an end that is also the start.
      if (!doc.name?.trim()) doc.name = "(no title)";
      const { start, end } = doc;
      if (start !== undefined && end !== undefined && +new Date(start) === +new Date(end))
        doc.end = undefined;
      const event = readEvent(id, dataset);
      const [rule] = doc.nodes(`${NS.SCHEDULING}recurrence`);
      if (event?.recurrence && rule)
        event.recurrence = {
          ...event.recurrence,
          until: ruleDates(rule, `${NS.SCHEDULING}until`)[0],
          exceptDate: ruleDates(rule, `${NS.SCHEMA}exceptDate`),
        };
      return event ? [{ id, event }] : [];
    } catch (error) {
      unreadable(error);
      return [];
    }
  });
}
