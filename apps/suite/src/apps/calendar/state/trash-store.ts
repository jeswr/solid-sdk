// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createPodScopedFetch, podScopedUrl } from "@jeswr/guarded-fetch";
import { ModelNode, serializeDataset } from "@jeswr/solid-scheduling/events";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore, Term } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { containerExists } from "@/lib/existing-container";
import { createConcurrentMapper } from "@/lib/parallel";
import { ownerOnlyContainers } from "@/lib/private-container";
// Contacts keeps what is deleted in the same way: the item's own statements and a record of when.
import {
  isExpired,
  TrashRecord,
  trashDocument,
  trashedPerson as trashedStatements,
} from "../../contacts/lib/model/trash";
import { type CalendarEvent, CalendarHttpError, calendarIO, parseEvent } from "../lib/model";
import { isGone } from "./first-calendar";
import type { CalendarAccount } from "./repository";
import { trashFolder } from "./trash";
import type { CalendarInfo } from "./view";

const AT_ONCE = 6;
const CREATE = { "Content-Type": "text/turtle", "If-None-Match": "*" };

function pod(account: CalendarAccount) {
  const send = createPodScopedFetch(account.storageUrl, { fetch: account.fetch });
  return {
    io: calendarIO(account.fetch, account.storageUrl),
    async create(url: string, dataset: DatasetCore): Promise<"created" | "taken"> {
      const response = await send(url, {
        method: "PUT",
        redirect: "error",
        headers: CREATE,
        body: await serializeDataset(dataset),
      });
      if (response.ok) return "created";
      if (response.status === 412) return "taken";
      throw new CalendarHttpError(response.status, null);
    },
    /** The folder, made for the owner alone, or shown to be so still. */
    async privateFolder(folder: string, address: string): Promise<void> {
      const response = await send(folder, {
        method: "PUT",
        redirect: "error",
        headers: { ...CREATE, Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
        body: "",
      });
      if (!response.ok && !containerExists(response))
        throw new CalendarHttpError(response.status, null);
      const privacy = ownerOnlyContainers(
        { ...account, mode: account.mode ?? "solid" },
        "Calendar",
      );
      if (response.ok) await privacy.require(folder, true);
      else await privacy.beforeWrite(address);
    },
    async remove(url: string): Promise<void> {
      const response = await send(url, { method: "DELETE", redirect: "error" });
      if (!response.ok && !isGone(response)) throw new CalendarHttpError(response.status, null);
    },
    read: (url: string) =>
      fetchRdf(url, { fetch: send, headers: { "Cache-Control": "no-cache" } }).then(
        ({ dataset }) => dataset,
      ),
  };
}

/**
 * Puts a copy of an event in Trash, for its owner alone whoever could see the event. Rejects,
 * having written nothing about it, when that can't be shown. Doing it again changes nothing.
 */
export async function keepCopy(
  account: CalendarAccount,
  url: string,
  address: string,
): Promise<void> {
  const { io, privateFolder, create } = pod(account);
  const dataset = await io.stored(url);
  // Gone already, as when the answer to this same deletion was lost: its copy was made then.
  if (!dataset) return;
  await privateFolder(trashFolder(account.storageUrl), address);
  await create(
    address,
    trashDocument(
      address,
      { url, dataset },
      { deletedAt: new Date(), deletedBy: account.webId, labels: [] },
    ),
  );
}
/** Takes a copy out of Trash; one that is gone already is no failure. */
export const dropCopy = (account: CalendarAccount, address: string) => pod(account).remove(address);
/** Takes the copy out again when the event was not deleted after all, and only then. */
export async function dropUnused(
  account: CalendarAccount,
  url: string,
  address: string,
): Promise<void> {
  if (await pod(account).io.stored(url)) await dropCopy(account, address);
}

/** An event in Trash. */
export interface DeletedEvent {
  /** The copy's own address. */
  url: string;
  /** Where the event was. */
  original: string;
  /** The document of the calendar it was in. */
  calendar: string;
  deletedAt: Date;
  event: CalendarEvent;
}
/** The document of the calendar whose folder an event is in. */
const calendarOf = (event: string) => `${new URL(".", event).href.slice(0, -1)}.ttl`;
/** Undefined for something that is no event of the person's calendars. */
function readDeleted(
  { storageUrl }: CalendarAccount,
  url: string,
  dataset: DatasetCore,
): DeletedEvent | undefined {
  const { originalDocument: original, deletedAt } = new TrashRecord(url, dataset, DataFactory);
  if (!original || !deletedAt || Number.isNaN(+deletedAt)) return undefined;
  const folder = new URL("calendar/", storageUrl).href;
  const place = podScopedUrl(folder, original, { allowRoot: false })?.slice(folder.length);
  if (!place || !/^[^./][^/]*\/[^/]+$/.test(place)) return undefined;
  const event = parseEvent(original, dataset);
  return (
    event && {
      url,
      original,
      calendar: calendarOf(original),
      deletedAt,
      event,
    }
  );
}
/**
 * What is in Trash, the latest first. Events that have been there too long go for good, each
 * only after it was read and said so. `incomplete`: some couldn't be read, and are left alone.
 */
export async function loadTrash(
  account: CalendarAccount,
): Promise<{ items: DeletedEvent[]; incomplete: boolean }> {
  const { io, read, remove } = pod(account);
  let listed: string[];
  try {
    listed = await io.listResources(trashFolder(account.storageUrl));
  } catch (error) {
    if (isGone(error)) return { items: [], incomplete: false };
    throw error;
  }
  let incomplete = false;
  const found = await createConcurrentMapper(AT_ONCE)(listed, async (url) => {
    try {
      const item = readDeleted(account, url, await read(url));
      if (!item) incomplete = true;
      else if (!isExpired(item.deletedAt)) return item;
      // Still there after a refusal: it is shown, and tried again next time.
      else
        return await remove(url).then(
          () => undefined,
          () => item,
        );
    } catch (error) {
      if (!isGone(error)) incomplete = true;
    }
    return undefined;
  });
  return {
    items: found
      .filter((item) => item !== undefined)
      .sort((a, b) => +b.deletedAt - +a.deletedAt || a.url.localeCompare(b.url)),
    incomplete,
  };
}

/** The statements of one document as another one's. */
function moved(dataset: DatasetCore, from: string, to: string): Store {
  const at = <T extends Term>(term: T): T =>
    term.termType === "NamedNode" && (term.value === from || term.value.startsWith(`${from}#`))
      ? (DataFactory.namedNode(to + term.value.slice(from.length)) as unknown as T)
      : term;
  return new Store(
    [...dataset].map(({ subject, predicate, object }) =>
      DataFactory.quad(at(subject) as never, predicate as never, at(object) as never),
    ),
  );
}
/**
 * Puts an event back in a calendar, just as it was, and then takes it out of Trash. It has the
 * access that calendar gives now: what the event itself had is not kept, so it can't come back.
 */
export async function restoreEvent(
  account: CalendarAccount,
  { url, original }: Pick<DeletedEvent, "url" | "original">,
  { url: calendar, container }: Pick<CalendarInfo, "url" | "container">,
): Promise<void> {
  const { io, read, create, remove } = pod(account);
  const event = trashedStatements(url, await read(url));
  const named = (name: string) => {
    const target = new URL(name, container).href;
    const dataset = moved(event, original, target);
    if (calendar !== calendarOf(original))
      new ModelNode(`${target}#it`, dataset, DataFactory).setIri(
        `${NS.SCHEDULING}inCalendar`,
        `${calendar}#it`,
      );
    return { target, dataset };
  };
  const first = named(original.slice(original.lastIndexOf("/") + 1));
  if ((await create(first.target, first.dataset)) === "taken") {
    const there = await io.stored(first.target);
    // The event never went, or was put back before: its copy is all there is to deal with.
    if (!there || !isomorphic([...there], [...first.dataset])) {
      const other = named(`${crypto.randomUUID()}.ttl`);
      if ((await create(other.target, other.dataset)) === "taken")
        throw new CalendarHttpError(412, null);
    }
  }
  // It is back. Should its copy stay, restoring it again only takes the copy away.
  await remove(url).catch(() => undefined);
}
/** Deletes events in Trash for good; returns how many are still there. */
export async function deleteForever(
  account: CalendarAccount,
  items: readonly Pick<DeletedEvent, "url">[],
): Promise<number> {
  const { remove } = pod(account);
  const left = await createConcurrentMapper(AT_ONCE)(items, ({ url }) =>
    remove(url).then(
      () => false,
      () => true,
    ),
  );
  return left.filter(Boolean).length;
}
