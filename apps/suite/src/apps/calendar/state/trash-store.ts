// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createPodScopedFetch, podScopedUrl } from "@jeswr/guarded-fetch";
import { serializeDataset } from "@jeswr/solid-scheduling/events";
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { containerExists } from "@/lib/existing-container";
import { readAudience } from "@/lib/folder-access";
import { createConcurrentMapper } from "@/lib/parallel";
import { ownerOnlyContainers } from "@/lib/private-container";
// Contacts keeps what is deleted in the same way: the item's own statements and a record of when.
import {
  isExpired,
  TrashRecord,
  trashDocument,
  trashedPerson as trashedStatements,
} from "../../contacts/lib/model/trash";
import {
  type CalendarEvent,
  CalendarHttpError,
  calendarIO,
  isEntryDocument,
  parseEvent,
  versionEntry,
} from "../lib/model";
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
    async set(url: string): Promise<void> {
      const response = await send(url, {
        method: "PUT",
        redirect: "error",
        headers: { "Content-Type": "text/turtle" },
        body: "",
      });
      if (!response.ok) throw new CalendarHttpError(response.status, null);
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
    /** The pod's own clock: when it last wrote each document of a folder, as far as it says. */
    async written(folder: string): Promise<Map<string, number>> {
      const { dataset } = await fetchRdf(folder, {
        fetch: send,
        headers: { "Cache-Control": "no-cache" },
      });
      const times = new Map<string, number>();
      for (const item of new Container(folder, dataset, DataFactory).contains) {
        const at = Number(item.lastModified ?? Number.NaN);
        if (!Number.isNaN(at)) times.set(item.id, at);
      }
      return times;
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
/** What an event is called, for a message about it. */
export const nameOf = async (account: CalendarAccount, url: string): Promise<string | undefined> =>
  (await pod(account).io.loadEvent(url))?.data.name;
/** Who can see Trash now: `unknown` when the pod's answer doesn't tell, `failed` without one. */
export async function trashAudience(
  account: CalendarAccount,
): Promise<"owner" | "others" | "unknown" | "failed"> {
  const audience = await readAudience(
    { ...account, mode: account.mode ?? "solid" },
    trashFolder(account.storageUrl),
  );
  if (audience.state === "unknown") return audience.failed ? "failed" : "unknown";
  return audience.state === "private" ? "owner" : "others";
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
  /** The folder of the calendar it was in. */
  container: string;
  /** What that calendar's document may be: beside the folder, or what the event itself says. */
  calendars: string[];
  deletedAt: Date;
  event: CalendarEvent;
}
/** Undefined for something that is no event of the person's pod. */
function readDeleted(
  { storageUrl }: CalendarAccount,
  url: string,
  dataset: DatasetCore,
): DeletedEvent | undefined {
  const { originalDocument: original, deletedAt } = new TrashRecord(url, dataset, DataFactory);
  if (!original || !deletedAt || Number.isNaN(+deletedAt)) return undefined;
  // A calendar can be anywhere in the pod.
  if (!podScopedUrl(storageUrl, original, { allowRoot: false })) return undefined;
  if (original.endsWith("/") || original.startsWith(trashFolder(storageUrl))) return undefined;
  const event = parseEvent(original, dataset);
  const container = new URL(".", original).href;
  return (
    event && {
      url,
      original,
      container,
      calendars: [`${container.slice(0, -1)}.ttl`, event.inCalendar?.split("#")[0] ?? ""],
      deletedAt,
      event,
    }
  );
}
/** Written to learn what time it is on the pod, where a page is seldom told. */
const CLOCK = "clock.ttl";
/** Those of these copies that the pod too has had for longer than events are kept. */
async function longThere(
  account: CalendarAccount,
  items: readonly DeletedEvent[],
): Promise<DeletedEvent[]> {
  if (!items.length) return [];
  const { set, written, remove } = pod(account);
  const folder = trashFolder(account.storageUrl);
  const clock = `${folder}${CLOCK}`;
  try {
    await set(clock);
    const times = await written(folder);
    const now = times.get(clock);
    return items.filter(({ url }) => {
      const at = times.get(url);
      return now !== undefined && at !== undefined && isExpired(new Date(at), now);
    });
  } catch {
    return [];
  } finally {
    await remove(clock).catch(() => undefined);
  }
}
/**
 * What is in Trash, the latest first. Events that have been there too long go for good, each only
 * after it was read, and when this device's clock and the pod's agree: either can be wrong.
 * `incomplete`: some couldn't be read, and are left alone.
 */
export async function loadTrash(
  account: CalendarAccount,
): Promise<{ items: DeletedEvent[]; incomplete: boolean }> {
  const { io, read, remove } = pod(account);
  let listed: string[];
  try {
    listed = (await io.listResources(trashFolder(account.storageUrl))).filter(
      (url) => !url.endsWith(`/${CLOCK}`),
    );
  } catch (error) {
    if (isGone(error)) return { items: [], incomplete: false };
    throw error;
  }
  let incomplete = false;
  const found = await createConcurrentMapper(AT_ONCE)(listed, async (url) => {
    try {
      const item = readDeleted(account, url, await read(url));
      if (!item) incomplete = true;
      return item;
    } catch (error) {
      if (!isGone(error)) incomplete = true;
    }
    return undefined;
  });
  const items = found.filter((item) => item !== undefined);
  const old = await longThere(
    account,
    items.filter(({ deletedAt }) => isExpired(deletedAt)),
  );
  const gone = new Set<DeletedEvent>();
  // Still there after a refusal: it is shown, and tried again next time.
  await createConcurrentMapper(AT_ONCE)(old, (item) =>
    remove(item.url).then(
      () => void gone.add(item),
      () => undefined,
    ),
  );
  return {
    items: items
      .filter((item) => !gone.has(item))
      .sort((a, b) => +b.deletedAt - +a.deletedAt || a.url.localeCompare(b.url)),
    incomplete,
  };
}

/**
 * Puts an event back in a calendar and then takes it out of Trash. In its own calendar it is just
 * as it was; elsewhere it is moved as any event is. It has the access that calendar gives now:
 * what the event itself had is not kept, so it can't come back.
 */
export async function restoreEvent(
  account: CalendarAccount,
  { url, original, container: before }: Pick<DeletedEvent, "url" | "original" | "container">,
  { url: calendar, container }: Pick<CalendarInfo, "url" | "container">,
): Promise<void> {
  const { io, read, create, remove } = pod(account);
  const event = trashedStatements(url, await read(url));
  const elsewhere = async () => {
    const data = {
      ...(parseEvent(original, event) as CalendarEvent),
      inCalendar: `${calendar}#it`,
      retainFrom: original,
    };
    // Named after its copy: trying again after a lost answer finds it, and makes no second one.
    const target = new URL(url.slice(url.lastIndexOf("/") + 1), container).href;
    try {
      await io.saveEvent(target, data, { create: true }, { stored: async () => event });
    } catch (error) {
      if (!(error instanceof CalendarHttpError && error.status === 412)) throw error;
      if (!(await io.stored(target))) throw error;
    }
  };
  if (container !== before) await elsewhere();
  else if (isEntryDocument(original)) {
    const version = crypto.randomUUID();
    versionEntry(original, event, version);
    if ((await create(original, event)) === "taken") {
      // A matching event might still be about to go. Retire that version before
      // releasing its backup, without overwriting an edit made since.
      let same = false;
      await io.editDocument(original, (there) => {
        versionEntry(original, there, version);
        same = isomorphic([...there], [...event]);
        return same;
      });
      if (!same) await elsewhere();
    }
  } else if ((await create(original, event)) === "taken") {
    const there = await io.stored(original);
    if (!there || !isomorphic([...there], [...event])) await elsewhere();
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
