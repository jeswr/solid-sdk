// AUTHORED-BY Claude Opus 5.5
import { StorageError } from "@jeswr/storage-client";
import type { TypeIndex } from "./types.js";

const UNUSABLE = ["not-found", "scope", "forbidden", "unsupported", "invalid-response", "not-rdf"];
const DEGRADED = ["forbidden", "invalid-response", "not-rdf"];

/**
 * A definite "no usable index" outcome (absent, out-of-scope, forbidden, unsupported or
 * malformed). Anything else (network, timeout, abort, 5xx, unknown) is transient: callers must
 * surface it, never create or register a second collection because of it.
 */
export function isIndexUnusable(error: unknown): boolean {
  return error instanceof StorageError && UNUSABLE.includes(error.code);
}

/** An unusable lookup that may have missed an existing registration (unreadable or malformed). */
export function isIndexDegraded(error: unknown): boolean {
  return error instanceof StorageError && DEGRADED.includes(error.code);
}

/** The result of {@link findTolerant}. */
export interface TolerantLookup {
  /** Registered locations, as `find` returns them. */
  locations: string[];
  /**
   * Set (to the lookup error's code) when the lookup may have missed a registration. The
   * caller must then register nothing in this session, so no second collection is indexed.
   */
  degraded?: string;
}

/**
 * `find` for an app collection that is registered in the private index (or found by LWS
 * search). A definite "no usable index" failure yields no locations; a transient failure is
 * rethrown. When the full lookup is degraded (for example a forbidden or malformed public
 * index), the private index and LWS search are read alone, so a collection registered there is
 * still found and content is not written to an unregistered duplicate. The result stays
 * `degraded`, because the failing index may still hold another registration.
 */
export async function findTolerant(
  index: TypeIndex | undefined,
  classIri: string,
  options: { signal?: AbortSignal } = {},
): Promise<TolerantLookup> {
  if (!index) return { locations: [] };
  const signal = options.signal ? { signal: options.signal } : {};
  try {
    return { locations: await index.find(classIri, signal) };
  } catch (error) {
    if (!isIndexUnusable(error)) throw error;
    if (!isIndexDegraded(error)) return { locations: [] };
    const degraded = (error as StorageError).code;
    try {
      const sources = ["private", "lws-search"] as const;
      return {
        locations: await index.find(classIri, { sources: [...sources], ...signal }),
        degraded,
      };
    } catch (retry) {
      if (!isIndexUnusable(retry)) throw retry;
      return { locations: [], degraded };
    }
  }
}
