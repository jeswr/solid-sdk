// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type TripsRegistration, type TripsStore, TypeIndexSetupError } from "@jeswr/solid-trips";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";

type Store = Pick<TripsStore, "registration" | "sharedFolders" | "retryRegistration"> &
  Partial<Pick<TripsStore, "registered">>;

/**
 * What the store knows about its own folders: a folder that is shared (so private writes refuse
 * and its bookings read as unverified) and a Type Index registration that failed or was skipped.
 * A new account has no Type Index until an app that makes one is used. There is nothing to do about
 * that, and Trips registers the next time it opens, so it isn't mentioned.
 * Trips never changes sharing itself; the user fixes it in Drive, then retries here.
 */
export function StorageNotice({ store }: { store: Store }) {
  const [registration, setRegistration] = useState<TripsRegistration>(store.registration);
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  // Trips opens before its registration finishes.
  useEffect(() => {
    let live = true;
    void store.registered?.then((outcome) => {
      if (live) setRegistration(outcome);
    });
    return () => {
      live = false;
    };
  }, [store]);
  // Read on every render: each load refreshes the store's view of its folders.
  const shared = store.sharedFolders;
  const unregistered =
    (registration.status === "failed" &&
      !(registration.cause instanceof TypeIndexSetupError && registration.cause.missing)) ||
    registration.status === "skipped"
      ? registration
      : null;
  if (!shared.length && !unregistered) return null;
  function retry() {
    setRetrying(true);
    setRetryFailed(false);
    void store
      .retryRegistration()
      .then(setRegistration, () => setRetryFailed(true))
      .finally(() => setRetrying(false));
  }
  return (
    <div className="tr-notice" role="status">
      {shared.length > 0 && (
        <p>
          {shared.length === 1 ? "A Trips folder is" : "Some Trips folders are"} shared with others,
          so Trips won't save private trips or bookings there and treats the bookings in it as
          unverified. Trips hasn't changed its sharing. Bookings read while a folder was shared stay
          unverified until you reopen Trips.
        </p>
      )}
      {unregistered && (
        <p>
          {unregistered.message}{" "}
          <Button variant="outline" size="sm" onClick={retry} disabled={retrying}>
            {retrying ? "Trying again…" : "Try again"}
          </Button>
        </p>
      )}
      {retryFailed && <p>Trips still couldn't reach your Type Index. Try again later.</p>}
    </div>
  );
}
