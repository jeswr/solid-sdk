// AUTHORED-BY Claude Opus 5.5
/**
 * The capability flags Home and Permissions label and gate on (03-home-permissions §6).
 *
 * `grantExpiry` and `grantPurpose` stay `undefined` when nothing says what the storage supports
 * (the built-in demo pod, or discovery still running or failed): the labels then show what the
 * grant records say, exactly as before capabilities were known. A known `false` makes the label
 * honest about the storage instead: access on plain WAC lasts until revoked whatever a consent
 * receipt recorded, and a purpose the storage can't attach to a grant falls back to "Used by".
 */

type Flag = "serverSearch" | "grantExpiry" | "grantPurpose";
export type CapFlags = Partial<Record<Flag, boolean | undefined>>;

export interface HomeCaps {
  /** A search service runs the domain search box; otherwise it filters loaded cards. */
  serverSearch: boolean;
  grantExpiry?: boolean;
  grantPurpose?: boolean;
}

/** Explicit overrides (`SUITE_TEST_CAPS`) win over the flags derived from the storage. */
export function homeCaps(derived: CapFlags | undefined, overrides: CapFlags = {}): HomeCaps {
  const pick = (flag: Flag) => overrides[flag] ?? derived?.[flag];
  const caps: HomeCaps = { serverSearch: pick("serverSearch") === true };
  const grantExpiry = pick("grantExpiry");
  const grantPurpose = pick("grantPurpose");
  if (grantExpiry !== undefined) caps.grantExpiry = grantExpiry;
  if (grantPurpose !== undefined) caps.grantPurpose = grantPurpose;
  return caps;
}

export const EXPIRY_UNAVAILABLE = "Expiring access isn't available on this storage";
export const DURATION_CHANGE_UNAVAILABLE =
  "Changing how long access lasts isn't available here yet";

/**
 * Why a line's "Change duration" can't be used, or "" when it can. `undefined` means the control
 * isn't shown at all: the storage's support is unknown (as on the demo pod).
 */
export function durationChangeBlocked(
  caps: Pick<HomeCaps, "grantExpiry"> | undefined,
  canWrite: boolean,
): string | undefined {
  if (caps?.grantExpiry === undefined) return undefined;
  if (!caps.grantExpiry) return EXPIRY_UNAVAILABLE;
  return canWrite ? "" : DURATION_CHANGE_UNAVAILABLE;
}
