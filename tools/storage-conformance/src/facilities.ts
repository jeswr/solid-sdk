// AUTHORED-BY Claude Opus 5.5
import { StorageError } from "@jeswr/storage-client";
import type { RunningTarget, TargetFacility } from "./types.js";

/** A WebID no fixed-owner target can serve; a real second principal is a separate account. */
export const SECOND_IDENTITY = "https://identity.example/conformance-second#me";

/**
 * Whether the target provides a harness facility. `false` is returned only with a witness:
 * - authentication: an uncredentialed request to the private root succeeds (no challenge exists);
 * - secondIdentity: `authFetchFor` refuses another WebID with a structured `unsupported` error.
 *   This witness is weak by construction: it asks for a fabricated WebID every server refuses,
 *   so it cannot detect a target that has a real second principal but does not declare it;
 * - restart/deployment: declared by the target harness (no server-side witness is possible).
 * A target that hides a facility it has (a 401 without `auth`, or a working second identity
 * without `secondIdentity`) returns `true`, which the harness reports as a missing declaration.
 * Unexpected responses or errors propagate and fail the check closed.
 */
export async function facilityPresent(
  facility: TargetFacility,
  target: RunningTarget,
): Promise<boolean> {
  switch (facility) {
    case "authentication": {
      if (target.auth) return true;
      // Never the owner's session: an authenticated read succeeds whatever the server does.
      const response = await target.anonymousFetch(target.root, { redirect: "manual" });
      await response.body?.cancel();
      if (response.ok) return false;
      if (response.status === 401 || response.status === 403) return true;
      throw new Error("Unexpected authentication witness response");
    }
    case "secondIdentity": {
      if (target.secondIdentity) return true;
      try {
        await target.authFetchFor(SECOND_IDENTITY);
      } catch (error) {
        if (error instanceof StorageError && error.code === "unsupported") return false;
        throw error;
      }
      return true;
    }
    case "restart":
      return target.restart !== undefined;
    case "deployment":
      return target.deployment !== undefined;
  }
}
