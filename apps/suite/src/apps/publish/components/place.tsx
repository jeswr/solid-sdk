// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSearchParams } from "next/navigation";
import { type ComponentProps, type MouseEvent, useCallback, useMemo } from "react";
import { type PublishPlace, placeHref, readPlace } from "../lib/address";

/** Move without leaving the page: Next keeps `useSearchParams` in step with the history calls. */
export function goTo(place: PublishPlace, how: "push" | "replace" = "push") {
  if (how === "push") {
    window.history.pushState(null, "", placeHref(place));
    window.scrollTo({ top: 0 });
  } else window.history.replaceState(null, "", placeHref(place));
}
export function usePlace(): PublishPlace {
  const query = useSearchParams();
  return useMemo(() => readPlace(query), [query]);
}
/** A real link, so it can be opened in another tab, that otherwise moves in place. */
export function PlaceLink({ to, onClick, ...props }: { to: PublishPlace } & ComponentProps<"a">) {
  const follow = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      goTo(to);
    },
    [to, onClick],
  );
  return <a href={placeHref(to)} {...props} onClick={follow} />;
}
