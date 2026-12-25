// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSearchParams } from "next/navigation";
import { type ComponentProps, useCallback, useMemo } from "react";
import { parseRoute, type RecipesRoute, routeHref } from "../lib/address";

export type Go = (change: Partial<RecipesRoute>, options?: { replace?: boolean }) => void;
/**
 * The address is the state: Back, reload and shared links all work. Next.js keeps
 * `useSearchParams` in step with the history API, so a change of view needs no request and
 * works offline, where a router navigation would fail in a kitchen without signal.
 */
export function useRecipesRoute(path = "/recipes"): [RecipesRoute, Go] {
  const params = useSearchParams();
  const route = useMemo(() => parseRoute(params), [params]);
  const go = useCallback<Go>(
    (change, { replace = false } = {}) => {
      const route = { ...parseRoute(new URLSearchParams(location.search)), ...change };
      const href = routeHref(route, path);
      if (replace) history.replaceState(null, "", href);
      else history.pushState(null, "", href);
    },
    [path],
  );
  return [route, go];
}

/** A real link, so it can be opened in a new tab, that changes the view in place when clicked. */
export function RouteLink({
  route,
  to,
  go,
  ...props
}: Omit<ComponentProps<"a">, "href" | "onClick"> & {
  route: RecipesRoute;
  to: Partial<RecipesRoute>;
  go: Go;
}) {
  return (
    <a
      {...props}
      href={routeHref({ ...route, ...to })}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(to);
      }}
    />
  );
}
