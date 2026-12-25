// AUTHORED-BY Claude Opus 5.6
// Trips on a pod in memory that keeps access rules, opened as a signed-in account.
import type { ReservationInput, Trip } from "@jeswr/solid-trips";
import { vi } from "vitest";
import { openTrips } from "../src/apps/trips/lib/data/open";
import { tripAccess } from "../src/apps/trips/lib/sharing";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import type { Unsaved } from "../src/shell/lib/unsaved";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";

export const ANNA = "https://anna.example/profile#me";
export const BEN = "https://ben.example/profile#me";
export const MAIL = `${DEMO_ROOT}mail/trips/flight.ttl#it`;
export const documentOf = (id: string) => id.split("#")[0] as string;
export const stay: ReservationInput = {
  kind: "LodgingReservation",
  title: "Casa Azul",
  start: "2027-01-08",
  end: "2027-01-11",
  reservationNumber: "HOTEL7",
};
export const dinner: ReservationInput = { kind: "FoodEstablishmentReservation", title: "Marisol" };
export const lisbon: Trip = {
  id: "pending:lisbon",
  name: "Lisbon",
  startDate: "2027-01-08",
  endDate: "2027-01-11",
  reservations: [],
};

export async function tripsPod() {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  /** What stands between the app and the pod: a test can make some requests fail. */
  const wire: { refuse?: ((method: string, url: string) => Response | undefined) | undefined } = {};
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push(`${request.method} ${request.url}`);
    return wire.refuse?.(request.method, request.url) ?? pod.fetch(request);
  };
  const session = {
    mode: "solid",
    webId: DEMO_WEBID,
    displayName: "Example",
    storageUrl: DEMO_ROOT,
    fetch,
    publicFetch: fetch,
    subscribe: pod.subscribe,
  } as PodSession;
  const { store, snapshot } = await openTrips(session);
  const files = new VerifiedWacSharingAdapter(session);
  const failure = vi.fn<(message: string) => void>();
  const lost: Unsaved[] = [];
  const idle = Promise.withResolvers<void>();
  let waiting = idle;
  let busy = false;
  const state = createTripsState(
    store,
    snapshot,
    failure,
    (next) => {
      busy = next;
      if (!next) waiting.resolve();
      else waiting = Promise.withResolvers();
    },
    (unsaved) => lost.push(unsaved),
    tripAccess(session),
  );
  const settle = async () => {
    while (busy) await waiting.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const load = (id: string) => files.load(documentOf(id), new AbortController().signal);
  /** As someone would in Drive, or on another device. */
  const allow = async (id: string, webId: string, role: "viewer" | "editor" | null = "viewer") => {
    await load(id);
    await files.setPerson(documentOf(id), webId, role);
  };
  const open = async (id: string, on = true) => {
    await load(id);
    await files.setGeneral(
      documentOf(id),
      on ? { mode: "link", role: "viewer" } : { mode: "restricted" },
    );
  };
  /** Who else the pod lets open a document, read from its rules. */
  const who = async (id: string) => {
    const { people, general } = await load(id);
    return [
      ...people.filter(({ role }) => role !== "owner").map(({ webId }) => webId),
      ...(general.mode === "restricted" ? [] : ["link"]),
    ].sort();
  };
  const trip = (id: string) => {
    const found = state.getSnapshot().trips.find((entry) => entry.id === state.resolveId(id));
    if (!found) throw new Error("No such trip");
    return found;
  };
  const booking = (title: string, on: string) =>
    state
      .getSnapshot()
      .reservations.find((item) => item.title === title && trip(on).reservations.includes(item.id));
  /** A saved trip with these bookings, all of them private. */
  const make = async (name: string, inputs: readonly ReservationInput[]) => {
    const id = `pending:${name}`;
    state.add({ ...lisbon, id, name });
    if (inputs.length) state.addBookings(id, inputs);
    await settle();
    return state.resolveId(id);
  };
  return {
    pod,
    wire,
    calls,
    session,
    store,
    state,
    files,
    failure,
    lost,
    settle,
    allow,
    open,
    who,
    trip,
    booking,
    make,
  };
}
