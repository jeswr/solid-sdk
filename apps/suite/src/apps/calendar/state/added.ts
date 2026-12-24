// AUTHORED-BY Claude Opus 5.6
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { ModelNode } from "@jeswr/solid-scheduling/events";
import { NS, termsEqual } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { cleanName } from "@/lib/profile/display-name";
import { ensureTypeRegistrations } from "../../docs/lib/model/type-index";
import { CALENDAR_CLASS, calendarIO } from "../lib/model";
import { type CalendarAccount, calendarDocument, calendarFetch } from "./repository";
import { calendarColour } from "./view";

/**
 * Other people's calendars that this person added to their own. Each is a registration in their
 * private Type Index, which Calendar reads anyway when it opens: the list follows them to every
 * device, only they can read it, and it costs no further request. Whether one is hidden is
 * kept with the account's settings (`pod-settings.ts`), as it is for their own calendars.
 */
export interface AddedCalendar {
  url: string;
  /** Kept with the address, so that the list has names before anyone else's pod has answered. */
  title: string;
  /** The name the other pod gave its owner when the calendar was added. */
  owner?: string;
  colour: string;
  /** The indexes that list it, which is where it is changed and removed. */
  indexes: readonly string[];
}
/** The most calendars from other people that are listed and loaded. */
export const MAX_ADDED = 50;
const REGISTRATION = `${NS.SOLID}TypeRegistration`;
const INSTANCE = `${NS.SOLID}instance`;
const NAME = `${NS.RDFS}label`;
const OWNER = `${NS.DC}creator`;
const COLOUR = `${NS.SCHEMA}color`;

function registrations(dataset: DatasetCore): ModelNode[] {
  return [
    ...dataset.match(
      null,
      DataFactory.namedNode(`${NS.RDF}type`),
      DataFactory.namedNode(REGISTRATION),
    ),
  ]
    .map(({ subject }) => new ModelNode(subject, dataset, DataFactory))
    .filter((node) => termsEqual(node.iri(`${NS.SOLID}forClass`) ?? "", CALENDAR_CLASS));
}
/** The document a registration leads to, when it is one that was added from someone else's pod. */
function addedAt(node: ModelNode, storageUrl: string): string | undefined {
  const instance = node.iri(INSTANCE);
  // One without a name was registered by another app, for its own purposes.
  if (!instance || node.text(NAME) === undefined || !URL.canParse(instance)) return undefined;
  const { protocol } = new URL(instance);
  if (protocol !== "https:" && protocol !== "http:") return undefined;
  return podScopedUrl(storageUrl, instance) ? undefined : calendarDocument(instance);
}
/** The calendars one index lists from outside the person's own storage. */
export function readAdded(
  dataset: DatasetCore,
  storageUrl: string,
  index: string,
): AddedCalendar[] {
  return registrations(dataset).flatMap((node) => {
    const url = addedAt(node, storageUrl);
    if (!url) return [];
    const owner = cleanName(node.text(OWNER) ?? "");
    return [
      {
        url,
        title: cleanName(node.text(NAME) as string) ?? "Calendar",
        ...(owner ? { owner } : {}),
        colour: calendarColour(url, node.text(COLOUR)),
        indexes: [index],
      },
    ];
  });
}
/** One list from every index, by name; a calendar that two indexes list is one calendar. */
export function mergeAdded(lists: readonly AddedCalendar[]): AddedCalendar[] {
  const found = new Map<string, AddedCalendar>();
  for (const entry of lists) {
    const known = found.get(entry.url);
    found.set(
      entry.url,
      known ? { ...known, indexes: [...new Set([...known.indexes, ...entry.indexes])] } : entry,
    );
  }
  return [...found.values()]
    .sort((a, b) => a.title.localeCompare(b.title) || a.url.localeCompare(b.url))
    .slice(0, MAX_ADDED);
}
type Details = Pick<AddedCalendar, "title" | "owner" | "colour">;
function describe(node: ModelNode, { title, owner, colour }: Details) {
  node.setText(NAME, title);
  node.setText(OWNER, owner);
  node.setText(COLOUR, colour);
}
const open = (account: CalendarAccount) => calendarIO(calendarFetch(account), account.storageUrl);

/** Adds a calendar to the person's list, or brings what the list says about it up to date. */
export async function addCalendar(
  account: CalendarAccount,
  { url, ...details }: Details & { url: string },
): Promise<void> {
  // Makes the private index when there is none, and proves that nobody else can read it.
  const { indexUrl } = await ensureTypeRegistrations({
    webId: account.webId,
    podRoot: account.storageUrl,
    registrations: [],
    fetchImpl: calendarFetch(account),
  });
  await open(account).editDocument(indexUrl, (dataset) => {
    const known = registrations(dataset).filter(
      (node) => addedAt(node, account.storageUrl) === url,
    );
    const node = known[0] ?? new ModelNode(DataFactory.blankNode(), dataset, DataFactory);
    node.types.add(REGISTRATION);
    node.setIri(`${NS.SOLID}forClass`, CALENDAR_CLASS);
    node.setIri(INSTANCE, `${url}#it`);
    describe(node, details);
    return true;
  });
}
/** Runs `edit` on every registration of a calendar, in each index that lists it. */
async function editAdded(
  account: CalendarAccount,
  { url, indexes }: Pick<AddedCalendar, "url" | "indexes">,
  edit: (node: ModelNode, dataset: DatasetCore) => void,
): Promise<void> {
  for (const index of indexes)
    await open(account).editDocument(index, (dataset) => {
      const nodes = registrations(dataset).filter(
        (node) => addedAt(node, account.storageUrl) === url,
      );
      for (const node of nodes) edit(node, dataset);
      return nodes.length > 0;
    });
}
export const updateAdded = (
  account: CalendarAccount,
  added: AddedCalendar,
  changes: Partial<Details>,
) => editAdded(account, added, (node) => describe(node, { ...added, ...changes }));
/** Takes a calendar off the list. The calendar itself, and the access to it, stay as they are. */
export const removeAdded = (account: CalendarAccount, added: AddedCalendar) =>
  editAdded(account, added, (node, dataset) => {
    for (const quad of [...dataset.match(node as never)]) dataset.delete(quad);
  });
