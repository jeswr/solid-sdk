// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * The times and limits of the trust-roots profile (TA-1, TA-7, TA-8, TA-18, TA-19), in one place.
 *
 * A key or an acceptance that was withdrawn can be honoured for at most `reuseSeconds` after it was
 * last looked up, an outage included.
 */
import type { KeyAlg } from "../../mechanisms/jws.js";

export interface RootProfile {
  readonly id: string;
  readonly version: string;
  /**
   * The most signed replies in one lookup, from the root's delegation to the answer about the
   * party. It is part of the profile, so `tightened` does not take it (TA-1).
   */
  readonly replies: number;
  readonly algorithms: readonly KeyAlg[];
  /** After this time the gate asks again before it uses an entry. */
  readonly askAgainSeconds: number;
  /** After this time an entry is over, whatever happens to the lookup. */
  readonly reuseSeconds: number;
  /** One whole lookup, and one fetch within it. */
  readonly lookupMs: number;
  readonly fetchMs: number;
  /** The fetches in one period: in all, for one declared sender, and to one host. */
  readonly periodMs: number;
  readonly fetches: number;
  readonly fetchesPerSender: number;
  readonly fetchesPerHost: number;
  readonly maxBytes: number;
  /** How long a party is remembered after its key was last verified (TA-18). */
  readonly continuityDays: number;
}

export const REGISTER_REPLY_LIMIT = 3;

export const ROOT_PROFILE: RootProfile = Object.freeze<RootProfile>({
  id: "trust-roots-webid",
  version: "0.1",
  replies: REGISTER_REPLY_LIMIT,
  algorithms: Object.freeze(["EdDSA"] as const),
  askAgainSeconds: 300,
  reuseSeconds: 3600,
  lookupMs: 8_000,
  fetchMs: 5_000,
  periodMs: 60_000,
  fetches: 60,
  fetchesPerSender: 6,
  fetchesPerHost: 6,
  maxBytes: 64 * 1024,
  continuityDays: 365,
});

const TIGHTER = [
  "askAgainSeconds",
  "reuseSeconds",
  "lookupMs",
  "fetchMs",
  "fetches",
  "fetchesPerSender",
  "fetchesPerHost",
  "maxBytes",
] as const;
export type TighterLimits = Partial<Pick<RootProfile, (typeof TIGHTER)[number]>>;

/** A configuration or a domain profile may lower a limit and never raise one (TA-7). */
export function tightened(limits: TighterLimits, profile: RootProfile = ROOT_PROFILE): RootProfile {
  const lower = Object.fromEntries(
    TIGHTER.flatMap((name) => {
      const value = limits[name];
      if (value === undefined) return [];
      if (!Number.isFinite(value) || value <= 0)
        throw new RangeError(`${name} must be a positive number`);
      return [[name, Math.min(value, profile[name], ROOT_PROFILE[name])]];
    }),
  );
  return Object.freeze({ ...profile, ...lower });
}

/** Only the times and limits can be tightened in this profile. */
export function boundedProfile(profile: RootProfile = ROOT_PROFILE): RootProfile {
  return tightened(profile);
}

/** What the domain profile in force permits. Each is off unless it says otherwise. */
export interface DomainRules {
  /** TA-8: reuse a current entry while a lookup is down. */
  readonly reuseInOutage?: boolean;
  /** A regulated question needs a register, even for a direct party. */
  readonly requiresRegister?: boolean;
  /** CORE-IN-19: the principal may decide about an unknown sender or a changed key. */
  readonly principalDecides?: boolean;
}
