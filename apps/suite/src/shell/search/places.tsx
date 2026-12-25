// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { AppGlyph } from "@jeswr/suite-ui";
import { Bell, Settings } from "lucide-react";
import { useMemo } from "react";
import { useSuiteEnvironment } from "../environment";
import { createLinks } from "../lib/registry";
import {
  findPlaces,
  type PlaceMatch,
  type SearchPlace,
  searchCreates,
  searchPlaces,
} from "../lib/search-places";
import { visibleApps } from "../registry";

export const PLACES_LABEL = "Apps and settings";
export const CREATES_LABEL = "Create";

export const isSettingsPage = ({ id }: SearchPlace) => id.startsWith("settings:");

export function usePlaces(): SearchPlace[] {
  const t = useT();
  const { NEXT_PUBLIC_SHOW_BACKLOG_APPS: showBacklog } = useSuiteEnvironment();
  return useMemo(() => {
    const places = searchPlaces(t, visibleApps(showBacklog));
    // A phone's menus leave out what only a keyboard can use (`.shell-for-keyboards`).
    const phone = globalThis.matchMedia?.("(max-width: 767px) and (pointer: coarse)").matches;
    return phone ? places.filter(({ id }) => id !== "settings:shortcuts") : places;
  }, [t, showBacklog]);
}

/** The apps and pages of Settings that match what is typed. */
export function useMatchingPlaces(query: string, limit?: number): PlaceMatch[] {
  const places = usePlaces();
  return useMemo(() => findPlaces(places, query, limit), [places, query, limit]);
}

const creates = searchCreates(createLinks);
/** What can be made that matches. For phones: elsewhere the command palette has these. */
export function useMatchingCreates(query: string, phone: boolean): PlaceMatch[] {
  return useMemo(() => (phone ? findPlaces(creates, query, 4) : []), [query, phone]);
}

/** Looks like a search result: a picture, the name, and what kind of place it is. */
export function PlaceRow({ place }: { place: SearchPlace }) {
  const t = useT();
  const Icon = place.id === "notifications" ? Bell : Settings;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3 py-1">
      {place.app ? (
        <AppGlyph app={place.app} />
      ) : (
        <Icon className="shrink-0" aria-hidden="true" size={20} strokeWidth={1.75} />
      )}
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium">{place.names[0]}</span>
        {isSettingsPage(place) && (
          <span className="truncate text-xs text-muted-foreground">{t("settings.title")}</span>
        )}
        {place.id.startsWith("app:") && (
          <span className="truncate text-xs text-muted-foreground">App</span>
        )}
      </span>
    </span>
  );
}
