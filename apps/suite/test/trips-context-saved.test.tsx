// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, assert, beforeEach, expect, it, vi, onTestFinished as whenDone } from "vitest";
import { BookingEditor, TripEditor } from "../src/apps/trips/components/editors";
import { StorageNotice } from "../src/apps/trips/components/storage-notice";
import { tripChangesKey } from "../src/apps/trips/lib/data/offline-key";
import { openTrips } from "../src/apps/trips/lib/data/open";
import { savedStore, savedTripsKey } from "../src/apps/trips/lib/data/saved";
import { SPARE_FOR, ticketCopies, ticketUploads } from "../src/apps/trips/lib/data/tickets";
import {
  TripsProvider,
  usePodAway,
  useReadOnly,
  useTrips,
  useWaiting,
} from "../src/apps/trips/state/trips-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { appQueueItems } from "../src/shell/lib/app-queues";
import { countKeptChanges, keptChangesMessage } from "../src/shell/lib/settings-offline";
import { ConnectionContext } from "../src/shell/sync/connection-state";

vi.mock("../src/apps/trips/lib/data/open", () => ({ openTrips: vi.fn() }));
const watch = vi.hoisted(() =>
  vi.fn((_session: unknown, _url: string, _changed: () => void) => vi.fn()),
);
vi.mock("../src/lib/session/watch-live", () => ({ watchLive: watch }));
const chosen = vi.hoisted((): { settings: unknown } => ({ settings: null }));
vi.mock("../src/shell/settings/preferences", () => ({
  useOptionalPreferences: () => chosen.settings,
}));
const toasts = vi.hoisted(() => ({ error: vi.fn(), dismiss: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: toasts,
}));

const session = {
  mode: "solid",
  webId: "https://ana.example/card#me",
  storageUrl: "https://ana.example/",
  fetch: globalThis.fetch,
  displayName: "Ana",
} as unknown as PodSession;
const key = savedTripsKey(session.webId, session.storageUrl);
const trip = {
  id: "https://ana.example/trips/a.ttl#it",
  name: "Porto",
  startDate: "2027-01-01",
  endDate: "2027-01-03",
  reservations: ["https://ana.example/trips/reservations/r.ttl#it"],
};
const booking = { id: trip.reservations[0], kind: "FoodEstablishmentReservation", title: "Lunch" };
type Opened = Awaited<ReturnType<typeof openTrips>>;
const opened = (name = "Porto") =>
  ({
    store: {
      saveTrip: vi.fn(async (value: object) => ({ ...value })),
      updateReservation: vi.fn(async (item: object, input: object) => ({ ...item, ...input })),
      readers: () => undefined,
      ownsTicket: () => true,
      readTicket: vi.fn(async () => new Blob(["seat"], { type: "application/pdf" })),
      removeUnusedTickets: vi.fn(async () => []),
    },
    snapshot: { trips: [{ ...trip, name, etag: "1" }], reservations: [booking] },
  }) as unknown as Opened;
const gone = new TypeError("fetch failed");

const host = document.createElement("div");
document.body.append(host);
let root: ReturnType<typeof createRoot>;
let connection: "online" | "offline" = "online";
const listeners = new Set<() => void>();
const setConnection = (next: typeof connection) =>
  act(async () => {
    connection = next;
    for (const listener of listeners) listener();
  });
const context = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  getSnapshot: () => connection,
};
function Shown() {
  const { trips, savedAt, retry, state, missing } = useTrips();
  const { disabled } = useReadOnly();
  const away = usePodAway();
  const waiting = useWaiting();
  return (
    <>
      <p>{`${trips.map(({ name }) => name)} ${savedAt === undefined ? "live" : "saved"} ${disabled ? "read" : "edit"}`}</p>
      <output>{`${away.disabled ? "away" : "there"} ${waiting ? "waiting" : "saved"}`}</output>
      {missing && (
        <button type="button" onClick={missing.discard}>
          Discard missing
        </button>
      )}
      <button type="button" onClick={() => state.removeTrip(trip.id)}>
        Delete
      </button>
      <button type="button" onClick={retry}>
        Again
      </button>
      <button type="button" onClick={() => state.edit(trip.id, { name: "Faro" })}>
        Rename
      </button>
      <button
        type="button"
        onClick={() =>
          state.editBooking(booking.id as string, {
            kind: "FoodEstablishmentReservation",
            title: "Tea",
          })
        }
      >
        Rebook
      </button>
    </>
  );
}
type Settings = { ready: boolean; preferences: { offline: boolean } };
const show = (settings?: Settings) =>
  act(async () => {
    chosen.settings = settings ?? null;
    root.render(
      <ConnectionContext value={context}>
        <TripsProvider
          session={session}
          fallback={(failed) => <p>{failed ? "Failed" : "Loading"}</p>}
        >
          <Shown />
        </TripsProvider>
      </ConnectionContext>,
    );
  });
const press = (name: string) =>
  act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === name)?.click(),
  );
const text = () => host.querySelector("p")?.textContent;

beforeEach(() => {
  root = createRoot(host);
  connection = "online";
  localStorage.clear();
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.clearAllMocks();
});

it("shows the trips last read when the pod can't be reached, until it can", async () => {
  vi.mocked(openTrips).mockResolvedValueOnce(opened());
  await show();
  expect(text()).toBe("Porto live edit");
  await act(() => root.unmount());

  root = createRoot(host);
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  expect(text()).toBe("Porto saved edit");
  // The copy stays on screen while another try fails.
  await press("Again");
  expect(text()).toBe("Porto saved edit");

  vi.mocked(openTrips).mockResolvedValue(opened("Braga"));
  await setConnection("online");
  expect(text()).toBe("Braga live edit");
});
const changes = tripChangesKey(session.webId, session.storageUrl);
const saved = (name = "Porto") =>
  localStorage.setItem(
    key,
    JSON.stringify({ at: 1, trips: [{ ...trip, name, etag: "1" }], reservations: [booking] }),
  );
it.each([
  "trip",
  "booking",
] as const)("keeps a %s form and its draft if a reconnect with an empty queue brought new notes", async (what) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  whenDone(() => void vi.unstubAllGlobals());
  saved();
  connection = "offline";
  const close = vi.fn();
  const live = opened();
  const notes = "New notes on another device";
  if (what === "trip")
    live.snapshot.trips = live.snapshot.trips.map((value) => ({ ...value, notes }));
  else
    live.snapshot.reservations = live.snapshot.reservations.map((value) => ({ ...value, notes }));
  vi.mocked(openTrips).mockRejectedValueOnce(gone).mockResolvedValue(live);
  await act(async () => {
    root.render(
      <ConnectionContext value={context}>
        <TripsProvider session={session} fallback={() => null}>
          {what === "trip" ? (
            <TripEditor trip={trip} close={close} />
          ) : (
            <BookingEditor
              trip={trip}
              booking={{
                ...booking,
                id: booking.id as string,
                kind: "FoodEstablishmentReservation",
              }}
              close={close}
            />
          )}
        </TripsProvider>
      </ConnectionContext>,
    );
  });
  const form = document.querySelector("form");
  assert.isNotNull(form);
  const input = form.querySelector<HTMLInputElement>(
    what === "trip" ? '[name="name"]' : 'input[type="text"], input:not([type])',
  );
  assert.isNotNull(input);
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "My draft",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(localStorage.getItem(changes)).toBeNull();
  await setConnection("online");
  expect(openTrips).toHaveBeenCalledTimes(2);
  await act(async () =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(live.store.saveTrip).not.toHaveBeenCalled();
  expect(live.store.updateReservation).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(form.textContent).toContain("was changed somewhere else");
  expect(input.value).toBe("My draft");
});
it("keeps a change made with no connection, also when closed, and saves it once back", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await press("Rename");
  expect(text()).toBe("Faro saved edit");
  expect(appQueueItems()).toMatchObject([{ label: "Change the name of “Faro”", where: "Trips" }]);
  await act(() => root.unmount());
  expect(appQueueItems()).toEqual([]);

  root = createRoot(host);
  await show();
  expect(text()).toBe("Faro saved edit");
  const live = opened();
  vi.mocked(openTrips).mockResolvedValue(live);
  await setConnection("online");
  await act(async () => {});
  expect(text()).toBe("Faro live edit");
  expect(live.store.saveTrip).toHaveBeenCalledOnce();
  expect(localStorage.getItem(changes)).toBeNull();
  expect(appQueueItems()).toEqual([]);
  expect(toasts.error).not.toHaveBeenCalled();
});
it("shows the pod's version where both changed, and saves the person's if they choose it", async () => {
  for (const choice of ["action", "cancel"] as const) {
    saved();
    connection = "offline";
    vi.mocked(openTrips).mockRejectedValue(gone);
    await show();
    await press("Rename");
    const live = opened("Braga");
    vi.mocked(openTrips).mockResolvedValue(live);
    await setConnection("online");
    await act(async () => {});
    expect(text()).toBe("Braga live edit");
    expect(localStorage.getItem(changes)).not.toBeNull();
    const [message, options] = toasts.error.mock.lastCall ?? [];
    expect(message).toBe(
      "While you were offline, the name of “Braga” changed somewhere else too. That version is shown now.",
    );
    await act(async () => options[choice].onClick());
    await act(async () => {});
    expect(text()).toBe(`${choice === "action" ? "Faro" : "Braga"} live edit`);
    expect(localStorage.getItem(changes)).toBeNull();
    await act(() => root.unmount());
    root = createRoot(host);
  }
  expect(toasts.dismiss).toHaveBeenCalled();
});
it("tells of changes to what was deleted somewhere else, and of ones the pod refused", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await press("Rename");
  await press("Rebook");
  const live = opened();
  vi.mocked(openTrips).mockResolvedValue({
    ...live,
    snapshot: { trips: live.snapshot.trips, reservations: [] },
  } as Opened);
  vi.mocked(live.store.saveTrip).mockRejectedValue(new Error("No"));
  await setConnection("online");
  await act(async () => {});
  const told = toasts.error.mock.calls.map(([message]) => message).join("\n");
  expect(told).toContain("was deleted somewhere else: the booking “Tea”.");
  expect(told).toContain("aren't in your pod yet: the name of “Porto”.");
  expect(localStorage.getItem(changes)).toContain("Faro");
});
it("keeps a change that couldn't be sent when the connection drops while Trips is open", async () => {
  const live = opened();
  vi.mocked(live.store.saveTrip).mockRejectedValue(gone);
  vi.mocked(openTrips).mockResolvedValue(live);
  await show();
  await press("Rename");
  expect(text()).toBe("Faro saved edit");
  expect(localStorage.getItem(changes)).toContain("Faro");
  expect(toasts.error).not.toHaveBeenCalled();
});
it("says what needs the pod, and what is still to go to it", async () => {
  const status = () => host.querySelector("output")?.textContent;
  vi.mocked(openTrips).mockResolvedValue(opened());
  await show();
  expect(status()).toBe("there saved");
  await setConnection("offline");
  expect(status()).toBe("away saved");
  await press("Rename");
  expect(status()).toBe("away waiting");
  // One tab at a time sends them.
  const request = vi.fn((_name: string, run: () => Promise<void>) => run());
  vi.stubGlobal("navigator", { ...navigator, locks: { request } });
  await setConnection("online");
  await act(async () => {});
  vi.unstubAllGlobals();
  expect(request).toHaveBeenCalledOnce();
  expect(status()).toBe("there saved");
});
it("asks again about a deleted trip that changed there, if deleting it anyway fails", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await press("Delete");
  const live = opened("Braga");
  Object.assign(live.store, { deleteTrip: vi.fn().mockRejectedValue(new Error("No")) });
  vi.mocked(openTrips).mockResolvedValue(live);
  await setConnection("online");
  await act(async () => {});
  expect(text()).toBe("Braga live edit");
  const options = toasts.error.mock.lastCall?.[1];
  expect(options.action.label).toBe("Delete anyway");
  await act(async () => options.action.onClick());
  await act(async () => {});
  expect(text()).toBe("Braga live edit");
  expect(localStorage.getItem(changes)).not.toBeNull();
});
it("goes on from this device when the connection drops while changes are being saved", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await press("Rename");
  const live = opened();
  vi.mocked(live.store.saveTrip).mockRejectedValue(gone);
  vi.mocked(openTrips).mockResolvedValue(live);
  await setConnection("online");
  await act(async () => {});
  expect(text()).toBe("Faro saved edit");
  expect(appQueueItems()).toHaveLength(1);
  expect(toasts.error).not.toHaveBeenCalled();
});
it("keeps nothing here when the device is full, and says the change wasn't saved", async () => {
  const live = opened();
  vi.mocked(live.store.saveTrip).mockRejectedValue(gone);
  vi.mocked(openTrips).mockResolvedValue(live);
  await show();
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  await press("Rename");
  full.mockRestore();
  expect(text()).toBe("Porto live edit");
  expect(toasts.error).toHaveBeenCalledOnce();
});
it("takes changes from this device as soon as the connection has gone", async () => {
  const live = opened();
  let settle: (value: object) => void = () => {};
  vi.mocked(live.store.saveTrip).mockImplementationOnce(
    () => new Promise((done) => (settle = done as typeof settle)) as never,
  );
  vi.mocked(openTrips).mockResolvedValue(live);
  await show();
  await press("Rename");
  await setConnection("offline");
  expect(text()).toBe("Faro live read");
  await act(async () => settle({ ...trip, name: "Faro", etag: "2" }));
  expect(text()).toBe("Faro saved edit");
  await press("Rebook");
  expect(localStorage.getItem(changes)).toContain("Tea");
});
it("takes no changes offline with Settings > Offline off", async () => {
  vi.mocked(openTrips).mockResolvedValue(opened());
  await show({ ready: true, preferences: { offline: false } });
  await setConnection("offline");
  expect(text()).toBe("Porto live read");
  // Setting it off while saved trips are on screen: a change is refused and told.
  await act(() => root.unmount());
  root = createRoot(host);
  saved();
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await show({ ready: true, preferences: { offline: false } });
  expect(text()).toBe("Porto saved read");
  await press("Rename");
  expect(text()).toBe("Porto saved read");
  expect(toasts.error).toHaveBeenCalledOnce();
  toasts.error.mockClear();
  vi.mocked(openTrips).mockResolvedValue({
    ...opened(),
    store: { ...opened().store, saveTrip: vi.fn().mockRejectedValue(gone) },
  } as Opened);
  await act(() => root.unmount());
  root = createRoot(host);
  connection = "online";
  await show({ ready: true, preferences: { offline: false } });
  await press("Rename");
  expect(text()).toBe("Porto live edit");
  expect(toasts.error).toHaveBeenCalledOnce();
  expect(localStorage.getItem(changes)).toBeNull();
});
it("shows the page's notice about folders, with nothing in it, beside saved trips", async () => {
  await act(() => root.render(<StorageNotice store={savedStore(session.storageUrl)} />));
  expect(host.innerHTML).toBe("");
});
it("keeps up with what is saved, and not with what isn't yet", async () => {
  const live = opened();
  let settle: (value: object) => void = () => {};
  vi.mocked(live.store.saveTrip).mockImplementation(
    () => new Promise((done) => (settle = done as typeof settle)) as never,
  );
  vi.mocked(openTrips).mockResolvedValue(live);
  await show();
  await press("Rename");
  expect(text()).toBe("Faro live edit");
  expect(localStorage.getItem(key)).toContain("Porto");
  await act(async () => settle({ ...trip, name: "Faro", etag: "2" }));
  expect(localStorage.getItem(key)).toContain("Faro");
});
it("keeps up with a booking that is changed while its trip stays as it is", async () => {
  vi.mocked(openTrips).mockResolvedValue(opened());
  await show();
  expect(localStorage.getItem(key)).toContain("Lunch");
  await press("Rebook");
  expect(localStorage.getItem(key)).toContain("Tea");
  expect(localStorage.getItem(key)).not.toContain("Lunch");
});
it("shows no copy when the pod answers with a refusal", async () => {
  vi.mocked(openTrips).mockResolvedValueOnce(opened()).mockRejectedValue(new Error("403"));
  await show();
  await act(() => root.unmount());
  root = createRoot(host);
  await show();
  expect(text()).toBe("Failed");
});
it("keeps nothing on the device when Offline is turned off in Settings", async () => {
  vi.mocked(openTrips).mockResolvedValue(opened());
  const off = { offline: false };
  localStorage.setItem(key, "{}");
  await show({ ready: false, preferences: off });
  expect(localStorage.getItem(key)).toBe("{}");
  await show({ ready: true, preferences: off });
  expect(localStorage.getItem(key)).toBeNull();
  await show({ ready: true, preferences: { offline: true } });
  expect(localStorage.getItem(key)).toContain("Porto");
});

it("keeps upcoming tickets for the right account, opens them offline and clears copies when switched off", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { IDBFactory } = createRequire(resolve("../../packages/solid-offline/package.json"))(
    "fake-indexeddb",
  ) as { IDBFactory: new () => IDBFactory };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("Blob", NodeBlob);
  const ticket = { name: "Seat", url: new URL("trips/tickets/seat.pdf", session.storageUrl).href };
  const data = opened();
  assert.isDefined(data.snapshot.trips[0]);
  assert.isDefined(data.snapshot.reservations[0]);
  data.snapshot.trips[0].endDate = "2099-01-01";
  data.snapshot.reservations[0].tickets = [ticket];
  vi.mocked(openTrips).mockResolvedValueOnce(data).mockRejectedValue(gone);
  const preferences = { offline: true };
  await show({ ready: false, preferences });
  expect(data.store.readTicket).not.toHaveBeenCalled();
  await show({ ready: true, preferences });
  const copies = ticketCopies(session.webId, session.storageUrl);
  await vi.waitFor(async () => expect(await (await copies.get(ticket.url))?.text()).toBe("seat"));
  copies.close();
  const other = ticketCopies("https://someone.example/#me", session.storageUrl);
  expect(await other.get(ticket.url)).toBeUndefined();
  other.close();
  await setConnection("offline");
  const openedFile = vi.fn();
  function Inspect() {
    const { tickets } = useTrips();
    return (
      <button
        type="button"
        onClick={() =>
          void tickets
            ?.open(ticket)
            .then((file) => file.text())
            .then(openedFile)
        }
      >
        Open ticket
      </button>
    );
  }
  await act(async () => root.unmount());
  connection = "offline";
  root = createRoot(host);
  await act(async () =>
    root.render(
      <ConnectionContext value={context}>
        <TripsProvider session={session} fallback={() => null}>
          <Inspect />
        </TripsProvider>
      </ConnectionContext>,
    ),
  );
  await press("Open ticket");
  await vi.waitFor(() => expect(openedFile).toHaveBeenCalledWith("seat"));
  expect(data.store.readTicket).toHaveBeenCalledOnce();
  await show({ ready: true, preferences: { offline: false } });
  await vi.waitFor(async () =>
    expect((await indexedDB.databases()).some(({ name }) => name?.includes(session.webId))).toBe(
      false,
    ),
  );
});

it("waits for an earlier save to finish before reopening and never adds the trip twice", async () => {
  const created = {
    ...trip,
    id: "https://ana.example/trips/new.ttl#it",
    created: "2027-01-01T08:00:00.000Z",
    name: "Dover",
    reservations: [],
  };
  const empty = { trips: [], reservations: [] };
  localStorage.setItem(
    changes,
    JSON.stringify({ base: empty, now: { trips: [created], reservations: [] }, at: 1 }),
  );
  const gate = Promise.withResolvers<void>();
  let stored = false;
  const save = vi.fn(async () => {
    await gate.promise;
    stored = true;
    return { ...created, etag: "1" };
  });
  vi.mocked(openTrips).mockImplementation(async () => {
    const live = opened();
    return {
      ...live,
      snapshot: { ...empty, trips: stored ? [{ ...created, etag: "1" }] : [] },
      store: { ...live.store, saveTrip: save },
    };
  });
  await show();
  expect(save).toHaveBeenCalledOnce();
  await act(() => root.unmount());
  root = createRoot(host);
  await show();
  expect(save).toHaveBeenCalledOnce();
  expect(openTrips).toHaveBeenCalledOnce();
  await act(async () => gate.resolve());
  expect(text()).toEqual("Dover live edit");
  expect(localStorage.getItem(changes)).toBeNull();
  expect(save).toHaveBeenCalledOnce();
});
it("retries a refused offline change from the notice without leaving Trips", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await press("Rename");
  const live = opened();
  vi.mocked(live.store.saveTrip).mockRejectedValueOnce(new Error("No"));
  vi.mocked(openTrips).mockResolvedValue(live);
  await setConnection("online");
  const offer = toasts.error.mock.calls.find(([message]) =>
    message.includes("aren't in your pod yet"),
  );
  expect(offer?.[1]?.action?.label).toBe("Try again");
  expect(localStorage.getItem(changes)).toContain("Faro");
  await act(async () => offer?.[1].action.onClick());
  expect(localStorage.getItem(changes)).toBeNull();
  expect(live.store.saveTrip).toHaveBeenCalledTimes(2);
  expect(text()).toBe("Faro live edit");
});
it("tries again when a lost connection comes back without a browser offline event", async () => {
  const live = opened();
  vi.mocked(live.store.saveTrip).mockRejectedValueOnce(gone);
  vi.mocked(openTrips).mockResolvedValue(live);
  await show();
  await press("Rename");
  expect(text()).toBe("Faro saved edit");
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(text()).toBe("Faro live edit");
  expect(localStorage.getItem(changes)).toBeNull();
});

it("keeps a ticket with an offline booking through a reopen and retries a refused upload", async ({
  onTestFinished,
}) => {
  onTestFinished(() => void vi.unstubAllGlobals());
  const { IDBFactory } = createRequire(resolve("../../packages/solid-offline/package.json"))(
    "fake-indexeddb",
  ) as { IDBFactory: new () => IDBFactory };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("Blob", NodeBlob);
  const url = new URL("trips/tickets/pass.pdf", session.storageUrl).href;
  const data = opened();
  const upload = vi
    .fn(async (file: Blob) => {
      expect(await file.text()).toBe("%PDF-1.7 seat 12");
      return { url, name: "Ticket" };
    })
    .mockRejectedValueOnce(new Error("No upload this time"));
  data.store.addTicket = upload;
  saved();
  connection = "offline";
  vi.mocked(openTrips)
    .mockRejectedValueOnce(gone)
    .mockRejectedValueOnce(gone)
    .mockResolvedValue(data);
  let page!: ReturnType<typeof useTrips>;
  function Booking() {
    page = useTrips();
    return (
      <button type="button" onClick={page.retry}>
        Retry
      </button>
    );
  }
  const renderBooking = () =>
    act(async () => {
      chosen.settings = { ready: true, preferences: { offline: true } };
      root.render(
        <ConnectionContext value={context}>
          <TripsProvider session={session} fallback={() => null}>
            <Booking />
          </TripsProvider>
        </ConnectionContext>,
      );
    });
  await renderBooking();
  assert.isDefined(page.tickets);
  const ticket = await page.tickets.add(
    Object.assign(new NodeBlob(["%PDF-1.7 seat 12"]), {
      name: "Window seat.pdf",
    }) as unknown as File,
  );
  expect(ticket.name).toBe("Window seat");
  await act(async () =>
    page.state.editBooking(booking.id as string, {
      kind: "FoodEstablishmentReservation",
      title: "Tea",
      tickets: [ticket],
    }),
  );
  expect(page.tickets.owns(ticket)).toBe(true);
  expect(upload).not.toHaveBeenCalled();
  const changes = tripChangesKey(session.webId, session.storageUrl);
  expect(localStorage.getItem(changes)).toContain("Window seat");
  await act(() => root.unmount());
  root = createRoot(host);
  await renderBooking();
  expect(page.reservations[0]?.tickets).toEqual([ticket]);
  assert.isDefined(page.tickets);
  expect(await (await page.tickets.open(ticket)).text()).toBe("%PDF-1.7 seat 12");
  await setConnection("online");
  await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
  expect(data.store.updateReservation).not.toHaveBeenCalled();
  expect(localStorage.getItem(changes)).toContain("Window seat");
  await press("Retry");
  await vi.waitFor(() =>
    expect(data.store.updateReservation).toHaveBeenCalledWith(
      expect.objectContaining({ id: booking.id }),
      expect.objectContaining({ title: "Tea", tickets: [{ name: "Window seat", url }] }),
    ),
  );
  expect(upload).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(changes)).toBeNull();
});

it.each([
  "action",
  "cancel",
])("asks before sending offline changes to newly shared records (%s)", async (choice) => {
  const before = opened();
  const after = opened();
  const viewer = { people: ["https://guest.example/#me"], editors: [], link: false };
  before.store.readers = () => ({ people: [], editors: [], link: false });
  after.store.readers = () => viewer;
  vi.mocked(openTrips).mockResolvedValueOnce(before).mockResolvedValue(after);
  await show();
  await setConnection("offline");
  await press("Rename");
  await press("Rebook");
  await setConnection("online");
  expect(after.store.saveTrip).not.toHaveBeenCalled();
  expect(after.store.updateReservation).not.toHaveBeenCalled();
  const offers = toasts.error.mock.calls.filter(([message]) => message.includes("can now open"));
  expect(offers).toHaveLength(2);
  expect(localStorage.getItem(changes)).toContain("Faro");
  for (const [, offer] of offers) await act(async () => offer[choice].onClick());
  expect(localStorage.getItem(changes)).toBeNull();
  expect(after.store.saveTrip).toHaveBeenCalledTimes(choice === "action" ? 1 : 0);
  expect(after.store.updateReservation).toHaveBeenCalledTimes(choice === "action" ? 1 : 0);
});

it("resumes after a cold reopen with the same or fewer readers and restores no access", async () => {
  const online = opened();
  const viewer = { people: ["https://guest.example/#me"], editors: [], link: false };
  online.store.readers = () => viewer;
  vi.mocked(openTrips).mockResolvedValueOnce(online).mockRejectedValueOnce(gone);
  await show();
  await act(() => root.unmount());
  root = createRoot(host);
  connection = "offline";
  await show();
  await press("Rename");
  await press("Rebook");
  const back = opened();
  back.store.readers = (id) => (id === trip.id ? viewer : { people: [], editors: [], link: false });
  vi.mocked(openTrips).mockResolvedValue(back);
  await setConnection("online");
  expect(back.store.saveTrip).toHaveBeenCalledOnce();
  expect(back.store.updateReservation).toHaveBeenCalledOnce();
  expect(localStorage.getItem(changes)).toBeNull();
  expect(toasts.error).not.toHaveBeenCalled();
});

it("keeps text for copying when the booking was deleted before the device reconnected", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValueOnce(gone);
  await show();
  await press("Rebook");
  const back = opened();
  back.snapshot.reservations = [];
  vi.mocked(openTrips).mockResolvedValue(back);
  await setConnection("online");
  expect(back.store.updateReservation).not.toHaveBeenCalled();
  expect(localStorage.getItem(changes)).toContain("Tea");
  await press("Again");
  expect(localStorage.getItem(changes)).toContain("Tea");
  await press("Discard missing");
  expect(localStorage.getItem(changes)).toBeNull();
  expect(appQueueItems()).toEqual([]);
});

it("retries a refused save when the tab regains focus, keeping an open form mounted", async () => {
  const first = opened();
  const retry = Promise.withResolvers<Opened>();
  vi.mocked(first.store.saveTrip).mockRejectedValueOnce(new Error("Temporary refusal"));
  vi.mocked(openTrips)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(first)
    .mockReturnValue(retry.promise);
  await show();
  await setConnection("offline");
  await press("Rename");
  await setConnection("online");
  expect(first.store.saveTrip).toHaveBeenCalledOnce();
  const original = host.querySelector("p");
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(openTrips).toHaveBeenCalledTimes(3);
  expect(host.querySelector("p")).toBe(original);
  await act(async () => retry.resolve(first));
  expect(host.querySelector("p")).toBe(original);
  expect(first.store.saveTrip).toHaveBeenCalledTimes(2);
  expect(text()).toBe("Faro live edit");
});

it("waits for a decision again if the chosen change cannot be saved", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValueOnce(gone);
  await show();
  await press("Rename");
  const live = opened("Braga");
  vi.mocked(live.store.saveTrip).mockRejectedValueOnce(new Error("Refused"));
  vi.mocked(openTrips).mockResolvedValue(live);
  await setConnection("online");
  const [, notice] = toasts.error.mock.lastCall ?? [];
  await act(async () => notice.action.onClick());
  expect(openTrips).toHaveBeenCalledTimes(3);
  expect(localStorage.getItem(changes)).toContain("Faro");
  const [, again] = toasts.error.mock.lastCall ?? [];
  expect(again.action.label).toBe("Use mine");
  await act(async () => again.action.onClick());
  expect(text()).toBe("Faro live edit");
});

it("waits to open the pod until the browser grants the lock, and ignores an abandoned attempt", async () => {
  let grant!: () => Promise<void>;
  const held = Promise.withResolvers<void>();
  const request = vi.fn((_key: string, op: () => Promise<void>) => {
    grant = op;
    return held.promise;
  });
  const mock = vi
    .spyOn(navigator, "locks", "get")
    .mockReturnValue({ request } as unknown as LockManager);
  try {
    saved();
    connection = "offline";
    vi.mocked(openTrips).mockRejectedValueOnce(gone);
    await show();
    await press("Rename");
    await setConnection("online");
    expect(request).toHaveBeenCalledOnce();
    await act(() => root.unmount());
    root = createRoot(host);
    await grant();
    held.resolve();
    expect(openTrips).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(changes)).toContain("Faro");
  } finally {
    mock.mockRestore();
  }
});

it("follows shared trips only while editors are active and releases their subscriptions", async () => {
  const live = opened();
  let editors = ["https://friend.example/#me"];
  live.store.readers = () => ({ people: editors, editors, link: false });
  live.store.load = vi.fn(async () => live.snapshot);
  vi.mocked(openTrips).mockResolvedValue(live);
  await show();
  expect(watch).toHaveBeenCalledOnce();
  const [account, url, changed] = watch.mock.calls[0] as [unknown, string, () => void];
  expect(account).toBe(session);
  expect(url).toBe(trip.id.split("#")[0]);
  const stop = watch.mock.results[0]?.value;
  editors = [];
  await act(async () => changed());
  expect(stop).toHaveBeenCalledOnce();
  expect(live.store.load).toHaveBeenCalledOnce();
  editors = ["https://other.example/#me"];
  await press("Rename");
  expect(watch).toHaveBeenCalledTimes(2);
  const end = watch.mock.results[1]?.value;
  await setConnection("offline");
  expect(end).toHaveBeenCalledOnce();
});

it("reports a failure to get the browser lock without discarding any change", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await press("Rename");
  await act(() => root.unmount());
  root = createRoot(host);
  connection = "online";
  const request = vi.fn(async () => {
    throw new Error("Blocked");
  });
  vi.stubGlobal("navigator", { ...navigator, locks: { request } });
  try {
    await show();
    expect(text()).toBe("Failed");
    expect(localStorage.getItem(changes)).toContain("Faro");
    const gate = Promise.withResolvers<void>();
    request.mockImplementationOnce(async () => {
      await gate.promise;
      throw new Error("Blocked");
    });
    await act(() => root.unmount());
    root = createRoot(host);
    await show();
    await act(() => root.unmount());
    root = createRoot(host);
    gate.resolve();
    await act(async () => {});
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("treats the demo pod as unavailable offline and shows only confirmed or queued changes", async () => {
  const demo = { ...session, mode: "demo" as const, reset: async () => {} };
  vi.mocked(openTrips).mockResolvedValueOnce(opened());
  await act(async () => {
    chosen.settings = { ready: true, preferences: { offline: true } };
    root.render(
      <ConnectionContext value={context}>
        <TripsProvider session={demo} fallback={() => null}>
          <Shown />
        </TripsProvider>
      </ConnectionContext>,
    );
  });
  expect(text()).toBe("Porto live edit");
  await setConnection("offline");
  expect(text()).toBe("Porto saved edit");
  await press("Rename");
  expect(host.querySelector("output")?.textContent).toBe("away waiting");
  const remote = opened();
  vi.mocked(openTrips).mockResolvedValueOnce(remote);
  await setConnection("online");
  expect(text()).toBe("Faro live edit");
  expect(remote.store.saveTrip).toHaveBeenCalledTimes(1);
  expect(host.querySelector("output")?.textContent).toBe("there saved");
});

it("does not retry an abandoned conflict decision", async () => {
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValueOnce(gone);
  await show();
  await press("Rename");
  const remote = opened("Braga");
  const reply = Promise.withResolvers<never>();
  vi.mocked(remote.store.saveTrip).mockImplementationOnce(() => reply.promise);
  vi.mocked(openTrips).mockResolvedValue(remote);
  await setConnection("online");
  const [, choice] = toasts.error.mock.lastCall ?? [];
  await act(async () => choice.action.onClick());
  await act(() => root.unmount());
  root = createRoot(host);
  await act(async () => reply.reject(new Error("Refused")));
  expect(openTrips).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(changes)).toContain("Faro");
});
it("waits for an active save before a focus retry, including browsers without Web Locks", async ({
  onTestFinished,
}) => {
  onTestFinished(() => void vi.unstubAllGlobals());
  vi.stubGlobal("navigator", { ...navigator, locks: undefined });
  const remote = opened();
  vi.mocked(openTrips).mockResolvedValue(remote);
  const reply = Promise.withResolvers<never>();
  vi.mocked(remote.store.saveTrip)
    .mockRejectedValueOnce(new Error("Refused"))
    .mockImplementationOnce(() => reply.promise);
  await show();
  await setConnection("offline");
  await press("Rename");
  await setConnection("online");
  expect(openTrips).toHaveBeenCalledTimes(2);
  await press("Rename");
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(openTrips).toHaveBeenCalledTimes(2);
  await act(async () => reply.reject(new Error("Offline")));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(openTrips).toHaveBeenCalledTimes(3);
});
it.each([
  true,
  false,
])("removes old unattached uploads and keeps the ones still queued (%s)", async (waiting) => {
  whenDone(() => void vi.unstubAllGlobals());
  const { IDBFactory } = createRequire(resolve("../../packages/solid-offline/package.json"))(
    "fake-indexeddb",
  ) as { IDBFactory: new () => IDBFactory };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("Blob", NodeBlob);
  const files = ticketUploads(session.webId, session.storageUrl);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() - SPARE_FOR - 60_000);
  const file = Object.assign(new NodeBlob(["%PDF-1.7 pass"]), {
    name: "Pass.pdf",
  }) as unknown as File;
  const loose = await files.add(file);
  const named = await files.add(file);
  clock.mockRestore();
  if (waiting) {
    const base = { trips: [trip], reservations: [booking] };
    localStorage.setItem(
      changes,
      JSON.stringify({
        base,
        now: { trips: [trip], reservations: [{ ...booking, tickets: [named] }] },
        at: 1,
      }),
    );
  }
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValue(gone);
  await show();
  await vi.waitFor(async () => expect(await files.open(loose.url).catch(() => null)).toBeNull());
  if (waiting) expect(await (await files.open(named.url)).text()).toBe("%PDF-1.7 pass");
  else
    await vi.waitFor(async () => expect(await files.open(named.url).catch(() => null)).toBeNull());
  files.close();
});

it("reports only changes the pod still lacks when clearing copies or signing out", async () => {
  const notice = () => keptChangesMessage(countKeptChanges([session.webId], localStorage));
  const one = "1 change to your trips is still waiting to be saved and will stay on this device.";
  saved();
  connection = "offline";
  vi.mocked(openTrips).mockRejectedValueOnce(gone);
  await show();
  expect(notice()).toBe("");
  await press("Rename");
  expect(notice()).toBe(one);
  await press("Rebook");
  expect(notice()).toBe(
    "2 changes to your trips are still waiting to be saved and will stay on this device.",
  );
  await act(() => root.unmount());
  expect(countKeptChanges([session.webId], localStorage).trips).toBe(2);
  const live = opened();
  vi.mocked(live.store.updateReservation).mockRejectedValueOnce(new Error("Refused"));
  vi.mocked(openTrips).mockResolvedValue(live);
  connection = "online";
  root = createRoot(host);
  await show();
  expect(notice()).toBe(one);
  await press("Again");
  expect(notice()).toBe("");
});

it("keeps a previously shared trip's bookings after access was withdrawn and the page reloaded twice", async () => {
  const prior = opened();
  const editor = "https://editor.example/card#me";
  const privateReaders = { people: [], editors: [], link: false };
  Object.assign(prior.store, {
    readers: (id: string) =>
      id === trip.id ? { people: [editor], editors: [editor], link: false } : privateReaders,
  });
  vi.mocked(openTrips).mockResolvedValueOnce(prior);
  await show();
  expect(localStorage.getItem(key)).toContain(editor);
  const privateAgain = opened();
  const remove = vi.fn().mockResolvedValue(undefined);
  const deleted = vi.fn().mockResolvedValue(undefined);
  Object.assign(privateAgain.store, {
    readers: () => privateReaders,
    owns: () => true,
    deleteTrip: deleted,
    bookingsInUse: async () => ({ complete: true, ids: new Set() }),
    removeReservation: remove,
  });
  for (let i = 0; i < 2; i++) {
    await act(() => root.unmount());
    root = createRoot(host);
    vi.mocked(openTrips).mockResolvedValueOnce(privateAgain);
    await show();
    expect(text()).toBe("Porto live edit");
    expect(localStorage.getItem(key)).not.toContain(editor);
  }
  await press("Delete");
  expect(deleted).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();
});
