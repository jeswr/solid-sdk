// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Starred places and manual additions for one WebID at one storage root. */
import {
  CATEGORIES,
  type PlaceData,
  PlacesChangedError,
  type PlacesRepository,
  type RecordValue,
} from "@jeswr/solid-places";
import { NEW_PLACES_PREFIX, SAVED_PLACES_PREFIX } from "./offline-key";

export interface PlaceMode {
  keep: boolean;
  offline: boolean;
  active: boolean;
}
type Place = RecordValue<PlaceData>;
export type Addition = {
  key: string;
  /** A previous request reached the pod, but its place has been edited since. */
  conflict?: true;
  /** A different creation key only after the owner chooses to save a separate place. */
  separate?: string;
  created: Date;
  data: Omit<PlaceData, "created" | "modified">;
};
export type Choice = "discard" | "separate";
export const onDevice = (url: string) => url.startsWith("urn:uuid:");
export const localPlace = ({ key, data, created }: Addition): Place => ({
  url: "urn:uuid:" + key,
  etag: null,
  data: { ...data, created, modified: created },
});
const usable = (data: PlaceData) =>
  data?.saved === true &&
  typeof data.name === "string" &&
  data.name.trim().length > 0 &&
  CATEGORIES.includes(data.category) &&
  Number.isFinite(data.latitude) &&
  Math.abs(data.latitude) <= 90 &&
  Number.isFinite(data.longitude) &&
  Math.abs(data.longitude) <= 180 &&
  (data.lists === undefined ||
    (Array.isArray(data.lists) && data.lists.every((name) => typeof name === "string"))) &&
  [data.notes, data.address, data.externalId, data.importKey].every(
    (text) => text === undefined || typeof text === "string",
  );

/** Different tabs may be bringing the same account back online. */
const turns = new Map<string, Promise<void>>();
async function inTurn(scope: string, work: () => Promise<void>) {
  const previous = turns.get(scope) ?? Promise.resolve();
  const next = previous.then(() =>
    navigator.locks ? navigator.locks.request(scope, work) : work(),
  );
  const done = next.catch(() => {});
  turns.set(scope, done);
  try {
    await next;
  } finally {
    if (turns.get(scope) === done) turns.delete(scope);
  }
}
export function placeCopies(
  { webId, storageUrl }: { webId: string; storageUrl: string },
  mode: () => PlaceMode,
  storage = () => localStorage,
) {
  const scope = webId + "\u0000" + storageUrl;
  const cache = SAVED_PLACES_PREFIX + scope;
  const newPlace = NEW_PLACES_PREFIX + scope + "\u0000";
  const root = new URL("places/places/", storageUrl).href;
  const forget = () => {
    try {
      storage().removeItem(cache);
    } catch {
      /* The browser can deny access to device storage. */
    }
  };
  function keep(places: Place[]) {
    if (!mode().active) return;
    if (!mode().keep) return forget();
    try {
      // Nothing from the visit or journey history is kept here.
      const saved = places.filter(({ data }) => data.saved).map(({ url, data }) => ({ url, data }));
      storage().setItem(cache, JSON.stringify(saved));
    } catch {
      // Old locations must not appear current after a failed refresh.
      forget();
    }
  }
  function recall(): Place[] {
    if (!mode().active || !mode().keep) return [];
    try {
      const records: Place[] = JSON.parse(storage().getItem(cache) ?? "[]");
      return records
        .filter(
          (record) =>
            typeof record?.url === "string" && record.url.startsWith(root) && usable(record.data),
        )
        .map(({ url, data }) => ({
          url,
          etag: null,
          data: {
            ...data,
            ...(data.created && { created: new Date(data.created) }),
            ...(data.modified && { modified: new Date(data.modified) }),
          },
        }));
    } catch {
      return [];
    }
  }
  // A full device may not have room even for the conflict flag.
  const blocked = new Set<string>();
  function waiting(): Addition[] {
    const additions: Addition[] = [];
    if (!mode().active) return additions;
    try {
      const db = storage();
      for (let i = 0; i < db.length; i++) {
        const name = db.key(i);
        if (!name?.startsWith(newPlace)) continue;
        try {
          const { created, data, conflict, separate } = JSON.parse(db.getItem(name) as string);
          if (
            !usable(data) ||
            !Number.isFinite(Date.parse(created)) ||
            data.importKey !== undefined
          )
            continue;
          const key = name.slice(newPlace.length);
          const other = typeof separate === "string" && separate;
          additions.push({
            key,
            created: new Date(created),
            data,
            ...(other && { separate: other }),
            ...((conflict === true || blocked.has(other || key)) && { conflict: true }),
          });
        } catch {
          /* A broken entry stays on the device and does not hide the others. */
        }
      }
    } catch {
      /* Device storage unavailable. */
    }
    return additions.sort((a, b) => a.created.getTime() - b.created.getTime());
  }
  function add(addition: Addition) {
    if (!mode().active || !mode().keep) throw new Error("Offline storage is off");
    const { key, data, created } = addition;
    if (!usable(data) || data.importKey !== undefined || !Number.isFinite(created.getTime()))
      throw new Error("This place cannot be kept offline.");
    storage().setItem(newPlace + key, JSON.stringify({ data, created }));
    return localPlace(addition);
  }
  /** Change just this local copy under the same lock as replay. An older dialog must
   * not discard a separate save already requested in another tab. */
  async function decide(addition: Addition, choice: Choice) {
    let changed = false;
    await inTurn(newPlace, async () => {
      const current = waiting().find((item) => item.key === addition.key);
      if (!current?.conflict || current.separate !== addition.separate) return;
      const { key, data, created } = current;
      if (choice === "discard") storage().removeItem(newPlace + key);
      else
        storage().setItem(
          newPlace + key,
          JSON.stringify({ data, created, separate: crypto.randomUUID() }),
        );
      blocked.delete(current.separate ?? key);
      changed = true;
    });
    return changed;
  }
  async function send(
    repo: PlacesRepository,
    active: () => boolean,
    sent: (before: string, after: Place) => void,
  ) {
    await inTurn(newPlace, async () => {
      for (const addition of waiting()) {
        if (!active() || mode().offline || !mode().active) break;
        if (addition.conflict) continue;
        const { data, key, created, separate } = addition;
        // Settings can discard local work while a request is still on its way.
        const offered = storage().getItem(newPlace + key);
        if (!offered) continue;
        const current = () => storage().getItem(newPlace + key) === offered;
        let result: Place;
        try {
          result = await repo.addPlace(data, { key: separate ?? key, created });
        } catch (error) {
          if (!(error instanceof PlacesChangedError)) throw error;
          if (!mode().active) break;
          if (!current()) continue;
          try {
            storage().setItem(
              newPlace + key,
              JSON.stringify({ data, created, separate, conflict: true }),
            );
          } catch {
            blocked.add(separate ?? key);
          }
          continue;
        }
        if (!mode().active) break;
        if (!current()) continue;
        storage().removeItem(newPlace + key);
        sent(localPlace(addition).url, result);
      }
    });
  }
  return { mode, forget, keep, recall, waiting, add, send, decide };
}
export type PlaceCopies = ReturnType<typeof placeCopies>;
