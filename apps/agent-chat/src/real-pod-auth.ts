// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-anypod)
import { createPodAuth, type Identity, type PodAuthOptions } from "@jeswr/pod-auth";
import { resolveLoginTarget } from "@jeswr/pod-auth/directory";

export interface RealPodIdentity {
  readonly webId: string;
  readonly storage: string;
}

function oidcPin() {
  return URL.parse(import.meta.env.VITE_ERRAND_OIDC_ORIGIN ?? "")?.origin;
}

function storagePin() {
  return URL.parse(import.meta.env.VITE_ERRAND_POD_ORIGIN ?? "")?.origin ?? oidcPin();
}

export function allowsRealPodIssuer(issuer: string): boolean {
  const url = URL.parse(issuer);
  const pod = storagePin();
  return !!url && (!pod || url.origin === pod || url.origin === oidcPin());
}

export function realPodIdentity(identity: Identity): RealPodIdentity | null {
  const [storage] = identity.storages;
  if (
    identity.protocol !== "solid-oidc" ||
    !identity.webId ||
    !storage ||
    identity.storages.length !== 1 ||
    !allowsRealPodIssuer(identity.issuer)
  )
    return null;
  return { webId: identity.webId, storage };
}

export function createRealPodLogin(options: Omit<PodAuthOptions, "boundary">) {
  const publicFetch = globalThis.fetch;
  const pin = storagePin();
  const services = [
    new URL(import.meta.env.VITE_ERRAND_SHOP_ORIGIN ?? ""),
    new URL(import.meta.env.VITE_ERRAND_RPC_URL ?? ""),
    URL.parse(import.meta.env.VITE_ERRAND_MODEL_PROXY ?? ""),
  ];
  const auth = createPodAuth({
    ...options,
    boundary: {
      // Pod-auth still requires a verified WebID storage root. A profile cannot grant Errand's
      // services access to the Solid token, even if it names a DNS spelling with a trailing dot.
      eligible: (url) =>
        (!pin || url.origin === pin) &&
        !services.some(
          (service) =>
            service &&
            url.protocol === service.protocol &&
            url.port === service.port &&
            url.hostname.replace(/\.$/, "") === service.hostname.replace(/\.$/, ""),
        ),
    },
  });
  return {
    auth,
    async login(address: string, signal: AbortSignal, selection: "address" | "issuer" = "address") {
      const target =
        selection === "issuer"
          ? { kind: "issuer" as const, issuer: address }
          : await resolveLoginTarget(address, {
              fetch: publicFetch,
              allowInsecureLoopback: options.allowInsecureLoopback,
              signal,
            });
      if (target.kind === "issuer" && !allowsRealPodIssuer(target.issuer))
        throw new Error("Use the configured Solid identity provider.");
      return auth.login(
        target.kind === "issuer" ? { issuer: target.issuer } : { webId: target.webId },
        { signal },
      );
    },
  };
}
