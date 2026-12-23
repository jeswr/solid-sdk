// AUTHORED-BY Claude Sonnet 5.5

export type ExposureState = "private" | "exposed" | "unknown";

/**
 * Reports whether `containerUrl` can be read by the public or by agents other than the owner.
 * It must be read-only: this package never writes `.acl` or `.acr` and never widens access.
 */
export type ExposureCheck = (
  containerUrl: string,
  signal?: AbortSignal,
  options?: ExposureQuestion,
) => Promise<ExposureState>;

export interface ExposureQuestion {
  /**
   * True when the store asks about the storage root only to decide whether to create the library
   * in it. The answer may then be about what a new container there would inherit, rather than
   * about the root's own listing, which many servers make public. The new library is asked about
   * itself before anything is written into it. A check that ignores this stays safe: it refuses
   * under a publicly listed root.
   */
  readonly forNewMember?: boolean;
}

/** The structural subset of `@jeswr/pod-access` `checkOwnerOnly`'s result that is used here. */
export type OwnerOnlyLike =
  | { readonly private: true }
  | {
      readonly private: false;
      readonly reasons: readonly { readonly reason: string; readonly subject?: string }[];
    };

/**
 * Adapt `@jeswr/pod-access` `checkOwnerOnly` to an {@link ExposureCheck}:
 *
 * ```ts
 * exposure: exposureFromOwnerOnly((url, signal, question) =>
 *   checkOwnerOnly({ storage, url, ownerWebId, acpDialect, signal, ...question }))
 * ```
 *
 * An explicit non-owner grant is "exposed"; every inconclusive outcome of a check that
 * COMPLETED (unknown policy, unrepresentable rule, LWS, root not provable) is "unknown", never
 * "private". A check that throws or rejects (network down, 5xx, a token refresh) is NOT
 * "unknown": the error is rethrown so the store treats the probe as failed, which no
 * `allowUnknownExposureFor` override can lift. Only "cannot tell" may be overridden.
 */
export function exposureFromOwnerOnly(
  check: (
    containerUrl: string,
    signal?: AbortSignal,
    options?: ExposureQuestion,
  ) => Promise<OwnerOnlyLike>,
): ExposureCheck {
  return async (containerUrl, signal, options) => {
    const result = await check(containerUrl, signal, options);
    if (result.private) return "private";
    return result.reasons.some((entry) => entry.reason === "non-owner") ? "exposed" : "unknown";
  };
}
