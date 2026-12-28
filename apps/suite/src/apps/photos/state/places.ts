// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { useEffect, useMemo, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import type { LibraryPhoto } from "../lib/data/library";
import { children, collect, statusOf } from "../lib/data/shared";
import { type CityData, type NamedPoint, type PhotoPlace, placeNamer } from "../lib/geo/places";

let cities: Promise<CityData> | undefined;
/** City names ship with the app, so no map service learns where a photo was taken. */
function loadCities(): Promise<CityData> {
  cities ??= import("../lib/geo/cities.json").then(
    (module) => module.default as CityData,
    (error: unknown) => {
      cities = undefined;
      throw error;
    },
  );
  return cities;
}
const own = new WeakMap<PodSession, Promise<readonly NamedPoint[]>>();
/** The places that the person saved in the Places app. Only read, and only when it is needed. */
function ownPlaces(session: PodSession): Promise<readonly NamedPoint[]> {
  let found = own.get(session);
  if (!found) {
    const root = new URL("places/", session.storageUrl).href;
    const fetch = createPodScopedFetch(root, { fetch: session.fetch });
    found = (async () => {
      const urls = await children(
        {
          root,
          list: async (url) => {
            const { dataset } = await fetchRdf(url, { fetch });
            return [...new Container(url, dataset, DataFactory).contains].map(({ id }) => id);
          },
        },
        "places/",
      );
      if (!urls.length) return [];
      const { entities } = await import("@jeswr/solid-places");
      const { items } = await collect(urls, async (url): Promise<NamedPoint[]> => {
        const { dataset } = await fetchRdf(url, { fetch });
        const place = entities.Place.parse(url, dataset);
        return place ? [{ name: place.name, lat: place.latitude, long: place.longitude }] : [];
      });
      return items;
    })().catch((error: unknown) => {
      own.delete(session);
      if (statusOf(error) === 403) return [];
      throw error;
    });
    own.set(session, found);
  }
  return found;
}
const NO_PLACES: readonly NamedPoint[] = [];
function countries(): (code: string) => string | undefined {
  try {
    const names = new Intl.DisplayNames(undefined, { type: "region" });
    return (code) => names.of(code);
  } catch {
    return () => undefined;
  }
}

/** The place of every photo that has a location, by the photo's reference. */
export type PlaceMap = ReadonlyMap<string, PhotoPlace>;
export function usePlaceNames(
  session: PodSession,
  photos: readonly LibraryPhoto[],
  wanted = true,
): { status: "loading" | "ready"; places: PlaceMap } {
  const located = useMemo(
    () => (wanted ? photos.filter(({ exif }) => exif.location) : []),
    [photos, wanted],
  );
  const [loaded, setNames] = useState<{
    session: PodSession;
    data: CityData;
    own: readonly NamedPoint[];
  }>();
  const names = loaded?.session === session ? loaded : undefined;
  const needed = located.length > 0;
  useEffect(() => {
    if (!needed) return;
    let live = true;
    void loadCities()
      .catch((): CityData => ({}))
      .then(async (data) => {
        if (!live) return;
        // Most photos are in a known city; the person's own places are read only for the rest.
        const name = placeNamer(data, [], undefined, session);
        let unnamed = false;
        let started = performance.now();
        for (const [i, { exif }] of located.entries()) {
          const at = exif.location;
          if (at && name(at.lat, at.long).key.startsWith("at:")) unnamed = true;
          // Fill the location cache in short turns so the person can keep typing.
          if ((i + 1) % 100 === 0 && performance.now() - started >= 8) {
            await new Promise((resolve) => setTimeout(resolve));
            if (!live) return;
            started = performance.now();
          }
        }
        const mine = unnamed ? await ownPlaces(session).catch(() => NO_PLACES) : NO_PLACES;
        // Nothing is named again when neither the cities nor the person's places changed.
        if (live)
          setNames((names) =>
            names?.session === session && names.data === data && names.own === mine
              ? names
              : { session, data, own: mine },
          );
      });
    return () => {
      live = false;
    };
  }, [needed, located, session]);
  const places = useMemo(() => {
    const map = new Map<string, PhotoPlace>();
    if (!names) return map;
    const name = placeNamer(names.data, names.own, countries(), session);
    for (const { ref, exif } of located)
      if (exif.location) map.set(ref, name(exif.location.lat, exif.location.long));
    return map;
  }, [names, located, session]);
  return { status: needed && !names ? "loading" : "ready", places };
}
