// AUTHORED-BY Claude Opus 5.6
import { isDemoAddress } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";
import { agreedFetch } from "./agreements";

const anonymous: typeof fetch = (input, init) =>
  fetch(input, { ...init, credentials: "omit", referrerPolicy: "no-referrer" });
/**
 * How files in another person's pod are read and saved. A signed-in session sends nothing that
 * identifies the reader until they agree to it for that exact address (`agreements.ts` keeps what
 * they agreed to on this device); every other session never does.
 */
export function sharedTransport(session: PodSession): typeof fetch {
  if (session.mode === "solid") return agreedFetch(session);
  if (session.mode === "extension") return session.publicFetch;
  return (input, init) =>
    isDemoAddress(input instanceof Request ? input.url : String(input))
      ? session.fetch(input, init)
      : anonymous(input, init);
}
