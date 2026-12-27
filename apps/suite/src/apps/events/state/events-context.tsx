// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
"use client";
import { createEventsRepository } from "@jeswr/solid-events";
import { Button, toast } from "@jeswr/suite-ui";
import { DataFactory } from "n3";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { reloadOnChange } from "@/lib/pod-reloads";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { Opening } from "../components/opening";
import { ensureEventsSample } from "../demo/sample";
import { sessionGuard } from "../lib/reply-session";
import { EventsController, explain } from "./controller";
import { ownCalendar } from "./own-calendar";

const Context = createContext<{ session: PodSession; controller: EventsController } | null>(null);
export function EventsProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const controller = useMemo(() => {
    const follow = ownCalendar(session);
    const active = sessionGuard(session);
    const warn = (message: string) => {
      if (active()) toast.warning(message);
    };
    const fail = (message: string) => {
      if (active()) toast.error(message);
    };
    return new EventsController(
      createEventsRepository({
        fetch: session.fetch,
        storageRoot: session.storageUrl,
        owner: session.webId,
        demo: session.mode === "demo",
        factory: DataFactory,
        onAccessRemoved: () =>
          warn(
            "Other people had access to this draft. Drafts are private, so their access was removed.",
          ),
        onInvalidInvitation: () =>
          fail(
            "Some events couldn't be read just now, so they may be missing or out of date.",
          ),
      }),
      (error) => fail(explain(error)),
      warn,
      (now, before) => void follow(now, before),
    );
  }, [session]);
  useEffect(() => {
    controller.activate();
    return () => controller.dispose();
  }, [controller]);
  const [attempt, setAttempt] = useState(0);
  const [bootError, setBootError] = useState(false);
  // Making the samples changes the pod event by event. Nothing is read, and no count is shown,
  // until they are all there.
  const opened = useRef<EventsController>(undefined);
  useEffect(() => {
    let live = true;
    setBootError(false);
    // The sample check reads the same invitations. Read beside it, so that the session joins the
    // requests, and use the result unless the check found nothing and made the samples.
    const first = session.mode === "demo" ? controller.repository.list() : undefined;
    // `refresh` reads again if this failed; a failed sample check shows its own error.
    first?.catch(() => {});
    void ensureEventsSample(session).then(
      () => {
        if (!live) return;
        opened.current = controller;
        void controller.refresh(first);
      },
      () => {
        if (live) setBootError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [session, controller]);
  // Retrying a seed failure uses the same bounded controller and session.
  useEffect(() => {
    if (!attempt) return;
    let live = true;
    void ensureEventsSample(session).then(
      () => {
        if (!live) return;
        opened.current = controller;
        setBootError(false);
        void controller.refresh();
      },
      () => {
        if (live) setBootError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, session, controller]);
  useEffect(() => {
    const ready = () => opened.current === controller && !controller.snapshot().saving;
    const refresh = () => {
      if (ready()) void controller.refresh();
    };
    const stop = reloadOnChange(session, async () => ready() && controller.refresh(), ready);
    window.addEventListener("online", refresh);
    return () => {
      stop();
      window.removeEventListener("online", refresh);
    };
  }, [session, controller]);
  return (
    <Context value={{ session, controller }}>
      {bootError ? (
        <Opening>
          <div role="alert">
            <p>Couldn't prepare your events.</p>
            <Button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        </Opening>
      ) : (
        children
      )}
    </Context>
  );
}
export function useEvents() {
  useDateRefresh();
  const value = useContext(Context);
  if (!value) throw new Error("EventsProvider is required");
  const state = useSyncExternalStore(
    value.controller.subscribe,
    value.controller.snapshot,
    value.controller.snapshot,
  );
  return { ...value, ...state };
}
