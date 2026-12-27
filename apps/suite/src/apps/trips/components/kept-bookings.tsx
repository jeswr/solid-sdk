// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { bookingName } from "@jeswr/solid-trips";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  toast,
} from "@jeswr/suite-ui";
import type { KeptBookings } from "../state/trips-state";

/** A trip can point at an independent file. Show it before asking the owner to remove it. */
export function KeptBookingNotice({ kept, busy }: { kept: KeptBookings; busy: boolean }) {
  return (
    <section className="tr-notice tr-sharing" aria-label="Kept bookings">
      <div>
        <p role="status">
          Kept {kept.count} {kept.count === 1 ? "booking" : "bookings"} from “{kept.name}” in Drive,
          in trips/reservations.
        </p>
        <Button size="sm" variant="outline" onClick={kept.dismiss} disabled={busy}>
          Dismiss
        </Button>
      </div>
      {kept.unused.length > 0 && (
        <div>
          <p>No other trip uses {kept.unused.length === 1 ? "this booking" : "these bookings"}.</p>
          <ul>
            {kept.unused.map((item) => {
              const name = bookingName(item);
              const detail = [item.provider, item.start, item.reservationNumber]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={item.id}>
                  <span>
                    {name}
                    {detail && (
                      <span className="tr-hint">
                        <br />
                        {detail}
                      </span>
                    )}
                  </span>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        aria-label={`Delete ${name}`}
                      >
                        Delete
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete “{name}”?</AlertDialogTitle>
                        <AlertDialogDescription>
                          {detail && (
                            <>
                              {detail}
                              <br />
                            </>
                          )}
                          This removes the booking file from your pod. Trips will check again that
                          no other trip uses it.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Keep booking</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          onClick={async () => {
                            if (await kept.remove(item.id)) toast.success(`Deleted '${name}'`);
                          }}
                        >
                          Delete booking
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
