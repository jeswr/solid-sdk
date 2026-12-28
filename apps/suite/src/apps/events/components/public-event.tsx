// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Invitation } from "@jeswr/solid-events";
import { Button, EmptyState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { remember } from "../lib/invitations";
import { eventsHref } from "../lib/links";
import { GuestInvitation } from "./guest-invitation";
import "./events.css";

function PublicInvitation() {
  const query = useSearchParams();
  const url = query.get("event");
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  // An invitation answered from its link is kept with the others, on this device only.
  const replied = useCallback(
    (event: Invitation) => {
      if (session && event.organizer !== session.webId) remember(session.webId, event);
    },
    [session],
  );
  return (
    <div className="ev-public">
      <header>
        <Link href="/events">Events</Link>
        {state.status === "signed-out" && (
          <Link href={`/signin?next=${encodeURIComponent(`/events/view?${query}`)}`}>Sign in</Link>
        )}
      </header>
      <main id="main-content" tabIndex={-1}>
        {!url ? (
          <EmptyState
            headingLevel={2}
            title="This link is incomplete"
            body="Open the whole link that your host sent, or ask them to send it again."
          />
        ) : state.status === "loading" ? (
          <LoadingSkeleton preset="list" />
        ) : (
          <GuestInvitation
            key={`${url}:${session?.webId ?? "anonymous"}`}
            url={url}
            session={session}
            onReplied={replied}
            signIn={
              <Button asChild>
                <Link href={`/signin?next=${encodeURIComponent(`/events/view?${query}`)}`}>
                  Sign in
                </Link>
              </Button>
            }
            notice={(event) =>
              session?.webId === event.organizer && (
                <p className="ev-notice">
                  This is what your guests see.{" "}
                  <Link href={eventsHref({ view: "upcoming", event: event.url })}>
                    Manage the event
                  </Link>
                </p>
              )
            }
          />
        )}
      </main>
      <Toaster />
    </div>
  );
}
export function PublicEventPage() {
  return (
    <PodSessionProvider>
      <Suspense
        fallback={
          <main id="main-content" tabIndex={-1}>
            <LoadingSkeleton preset="list" />
          </main>
        }
      >
        <PublicInvitation />
      </Suspense>
    </PodSessionProvider>
  );
}
