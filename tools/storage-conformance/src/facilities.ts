// AUTHORED-BY Claude Opus 5.5
import { StorageError } from "@jeswr/storage-client";
import type { RunningTarget, TargetFacility } from "./types.js";

/** A WebID no fixed-owner target can serve; a real second principal is a separate account. */
export const SECOND_IDENTITY = "https://identity.example/conformance-second#me";

/**
 * Whether the target provides a harness facility. `false` is returned only with a witness:
 * - authentication: an uncredentialed request to the private root succeeds (no challenge exists);
 * - secondIdentity: `authFetchFor` refuses another WebID with a structured `unsupported` error;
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
      const response = await target.fetch(target.root, { redirect: "manual" });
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
