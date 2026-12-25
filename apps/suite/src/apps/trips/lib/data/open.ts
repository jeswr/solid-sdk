// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { openTripsStore } from "@jeswr/solid-trips";
import { lendFirstLoad } from "@/lib/lend-first-load";
import type { PodSession } from "@/lib/session/pod-session";
import { ensureSample } from "../../demo/sample";
export async function openTrips(session: PodSession, now = new Date()) {
  const trips = await openTripsStore(
    session.fetch,
    session.storageUrl,
    session.webId,
    session.mode === "demo",
  );
  // The demo loads through its sample check instead.
  const first = await trips.initialise({
    deferRegistration: true,
    load: session.mode !== "demo",
  });
  const { store, take } = lendFirstLoad(trips, "load");
  await ensureSample(session, store, now);
  return { store: trips, snapshot: first ?? (await take()) };
}
