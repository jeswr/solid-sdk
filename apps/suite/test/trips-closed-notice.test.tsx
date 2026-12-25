// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { openTrips } from "../src/apps/trips/lib/data/open";
import { TripsProvider, useTrips } from "../src/apps/trips/state/trips-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { ownUnsaved } from "../src/shell/lib/unsaved";
import { clearMessages, messages, tryAgain } from "./unsaved-toasts";

vi.mock("../src/apps/trips/lib/data/open", () => ({ openTrips: vi.fn() }));
afterEach(() => {
  cleanup();
  clearMessages();
});
const session = {
  webId: "https://pod.example/card#me",
  storageUrl: "https://pod.example/",
} as PodSession;
const trip = {
  id: "https://pod.example/trips/a#it",
  name: "Lisbon",
  startDate: "2026-12-01",
  endDate: "2026-12-05",
  etag: '"1"',
  reservations: [],
};
function Edit() {
  const { state } = useTrips();
  return (
    <button type="button" onClick={() => state.edit(trip.id, { name: "Lisboa" })}>
      Edit
    </button>
  );
}

it("says that a trip wasn't saved after leaving Trips, until it is or the account ends", async () => {
  const signOut = ownUnsaved(() => session);
  const snapshot = { trips: [trip], reservations: [] };
  const saveTrip = vi.fn(async () => trip);
  vi.mocked(openTrips).mockResolvedValue({
    store: { load: async () => snapshot, saveTrip, readers: () => undefined },
    snapshot,
  } as unknown as Awaited<ReturnType<typeof openTrips>>);
  const loseOne = async () => {
    const answer = Promise.withResolvers<typeof trip>();
    saveTrip.mockReturnValueOnce(answer.promise);
    const page = render(
      <TripsProvider session={session} fallback={() => null}>
        <Edit />
      </TripsProvider>,
    );
    (await screen.findByRole("button", { name: "Edit" })).click();
    page.unmount();
    expect(messages()).toEqual([]);
    answer.reject(new Error("offline"));
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your trip Lisbon."]));
  };
  await loseOne();
  tryAgain("trip Lisbon");
  await vi.waitFor(() => expect(messages()).toEqual(["Saved your trip Lisbon"]));
  expect(saveTrip).toHaveBeenLastCalledWith({ ...trip, name: "Lisboa" });
  clearMessages();
  ownUnsaved(() => session);
  await loseOne();
  signOut();
  expect(messages()).toEqual([]);
});
