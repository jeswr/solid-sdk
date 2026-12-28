// AUTHORED-BY Claude Opus 5.5
"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { CREATE_PARAM, withoutCreateParam } from "./lib/registry";

/**
 * Act on a launcher or palette create request (`?create=<action>`, sst-239c). Each handler
 * returns false while the app is not ready yet (no folder open, say), and is retried when the
 * handlers change; once one runs, the request is removed from the address. An action this app
 * has no handler for is removed at once, so it is not retried on every render or reload. `details`
 * names what else belongs to the request and goes with it.
 */
const NO_DETAILS: readonly string[] = [];
export function useCreateIntent(
  handlers: Readonly<Record<string, () => boolean>>,
  details: readonly string[] = NO_DETAILS,
) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const action = params.get(CREATE_PARAM);
  const done = useRef<string | null>(null);
  const search = params.toString();
  useEffect(() => {
    if (!action) {
      done.current = null;
      return;
    }
    const handler = Object.hasOwn(handlers, action) ? handlers[action] : undefined;
    if (done.current === search || (handler && !handler())) return;
    done.current = search;
    const rest = new URLSearchParams(search);
    for (const name of details) rest.delete(name);
    router.replace(withoutCreateParam(pathname, rest.toString()));
  }, [action, details, handlers, pathname, router, search]);
}
