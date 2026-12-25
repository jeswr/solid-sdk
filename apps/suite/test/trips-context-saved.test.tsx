// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StorageNotice } from "../src/apps/trips/components/storage-notice";
import { openTrips } from "../src/apps/trips/lib/data/open";
import { savedStore, savedTripsKey } from "../src/apps/trips/lib/data/saved";
import { TripsProvider, useReadOnly, useTrips } from "../src/apps/trips/state/trips-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { ConnectionContext } from "../src/shell/sync/connection-state";

vi.mock("../src/apps/trips/lib/data/open", () => ({ openTrips: vi.fn() }));
const chosen = vi.hoisted((): { settings: unknown } => ({ settings: null }));
vi.mock("../src/shell/settings/preferences", () => ({
  useOptionalPreferences: () => chosen.settings,
}));
const toasts = vi.hoisted(() => ({ error: vi.fn() }));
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
  const { trips, savedAt, retry, state } = useTrips();
  const { disabled } = useReadOnly();
  return (
    <>
      <p>{`${trips.map(({ name }) => name)} ${savedAt === undefined ? "live" : "saved"} ${disabled ? "read" : "edit"}`}</p>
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
  expect(text()).toBe("Porto saved read");
  // A change made all the same is refused and told, and never sent.
  await press("Rename");
  expect(text()).toBe("Porto saved read");
  expect(toasts.error).toHaveBeenCalledOnce();
  // The copy stays on screen while another try fails.
  await press("Again");
  expect(text()).toBe("Porto saved read");

  vi.mocked(openTrips).mockResolvedValue(opened("Braga"));
  await setConnection("online");
  expect(text()).toBe("Braga live edit");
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
