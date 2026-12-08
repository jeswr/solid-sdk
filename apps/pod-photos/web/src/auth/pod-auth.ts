// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Fable 5.2 (verifiedStorages, for discovery reads)
import { createAppPodAuth, type LegacyKeys } from "@jeswr/app-session";

export const getPodAuth = createAppPodAuth({
  base: import.meta.env.BASE_URL,
  dev: import.meta.env.DEV,
});

// Before pod-auth, SessionProvider wrote the refresh store, account pointer and loop guard;
// WebIdDPoPTokenProvider wrote the full-page flow. Keep other apps' keys and our theme.
export const legacyCredentials: LegacyKeys = {
  indexedDb: ["pod-photos:sessions"],
  localStorage: ["pod-photos:remembered-account"],
  sessionStorage: ["pod-photos:pss.autologin.flow", "pod-photos:autologin-attempted"],
};

/** What {@link verifiedStorages} needs of the sign-in core. */
type IdentitySource = () => Promise<{
  identity(): Promise<{ webId: string | null; storages: readonly string[] } | null>;
}>;

/**
 * The storages the sign-in core has verified for `webId`, as the core reports them now: the only
 * roots inside which discovery may read a profile-named document (a Type Index) with the session
 * fetch. The public profile's own `pim:storage` claims are never consulted, and the session's pod
 * root counts only when the core lists it. None when the core cannot be asked, or now holds
 * another account (or nobody).
 */
export async function verifiedStorages(
  webId: string,
  podAuth: IdentitySource = getPodAuth,
): Promise<string[]> {
  const identity = await podAuth()
    .then((auth) => auth.identity())
    .catch(() => null);
  return identity?.webId === webId ? [...identity.storages] : [];
}
