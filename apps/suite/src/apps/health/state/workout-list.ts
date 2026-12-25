// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useCallback, useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { createRouteMaps, type RouteMap, type RouteMaps } from "../lib/data/route-maps";
import type { WorkoutSummary } from "../lib/model";
import { useHealth } from "./health-context";

/** Workouts shown at first, and with each "Show more". */
export const WORKOUTS_AT_ONCE = 30;
interface Kept {
  maps?: RouteMaps;
  shown: number;
}
// By session, so that coming back from a workout finds the list as it was, and nothing of one
// account is there for the next.
const sessions = new WeakMap<PodSession, Kept>();
function keptFor(session: PodSession): Kept {
  const kept = sessions.get(session) ?? { shown: WORKOUTS_AT_ONCE };
  sessions.set(session, kept);
  return kept;
}
/** How many workouts the list shows, and what shows more of them. */
export function useShownWorkouts(): [number, () => void] {
  const { session } = useHealth();
  const [shown, setShown] = useState(() => keptFor(session).shown);
  const more = useCallback(() => {
    const kept = keptFor(session);
    kept.shown += WORKOUTS_AT_ONCE;
    setShown(kept.shown);
  }, [session]);
  return [shown, more];
}
/**
 * The map of a workout's route, once `element` is near the screen: undefined until it is there,
 * null when it couldn't be read. A failed one is tried again when Health's data is refreshed.
 */
export function useRouteMap(
  workout: WorkoutSummary,
  element: RefObject<Element | null>,
): RouteMap | null | undefined {
  const { session, store, revision } = useHealth();
  const { gpx } = workout;
  const kept = keptFor(session);
  kept.maps ??= createRouteMaps(store, session.fetch);
  const { maps } = kept;
  const known = gpx === undefined ? undefined : maps.known(gpx);
  const [near, setNear] = useState(false);
  const [failed, setFailed] = useState(false);
  const [, setArrived] = useState<RouteMap>();
  const wanted = gpx !== undefined && !known;
  useEffect(() => {
    if (!wanted) return;
    // Without it, every row that is listed asks at once, and they still take turns.
    if (typeof IntersectionObserver === "undefined" || !element.current) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)?.isIntersecting === true),
      { rootMargin: "300px" },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [wanted, element]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address says which route it is, and a new revision retries it
  useEffect(() => {
    if (!wanted || !near) return;
    return maps.ask({ ...workout, gpx }, (map) => {
      setFailed(!map);
      if (map) setArrived(map);
    });
  }, [maps, gpx, wanted, near, revision]);
  return known ?? (failed ? null : undefined);
}
