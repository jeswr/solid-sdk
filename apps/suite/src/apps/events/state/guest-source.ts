// AUTHORED-BY GPT-6.3 Astra
import {
  hostedTarget,
  isHostingAddress,
  publicEventFetch,
  readHostedInvitation,
  verifyHostedOwner,
} from "@jeswr/solid-events";
import { PEOPLE } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";
import { HOST_ROOT } from "../demo/dates";
import { sessionGuard } from "../lib/reply-session";

const denied = () => new Error("Can’t check the host of this invitation.");
const consent = () => Object.assign(denied(), { status: 403 });

/** The legacy invitation reader is unchanged. For named team events, first
 * discover ownership without the account, then restrict the lifetime of
 * the two account grants to this page. Never infer permission from a URL. */
export function guestSource(
  session: PodSession | undefined,
  url: string,
  fetch: typeof globalThis.fetch,
) {
  if (!isHostingAddress(url)) return;
  const target = hostedTarget(url);
  const active = sessionGuard(session);
  const handles: { revoke(): void }[] = [];
  let generation = 0,
    host: string | undefined;
  function release() {
    generation++;
    for (const h of handles.splice(0)) h.revoke();
  }
  async function read() {
    if (!target || target.eventUrl !== url || !active()) throw denied();
    if (!session) throw consent();
    const local = session.storageUrl === target.storageRoot;
    const start = generation;
    const owner =
      session.mode === "demo"
        ? local
          ? session.webId
          : target.storageRoot === HOST_ROOT
            ? PEOPLE.alex.webId
            : undefined
        : (await verifyHostedOwner(url, publicEventFetch(session.publicFetch)))?.owner;
    if (
      !owner ||
      !active() ||
      start !== generation ||
      (local && session.webId !== owner) ||
      (host && host !== owner)
    )
      throw denied();
    host = owner;
    if (!local && session.mode !== "demo" && handles.length !== 2) throw consent();
    const invitation = await readHostedInvitation(fetch, url, host);
    if (!active() || generation !== start) throw denied();
    return invitation;
  }
  async function open() {
    const grant = session?.mode === "solid" ? session.grantResource : undefined;
    if (!host || !active() || !grant) throw denied();
    release();
    const start = generation;
    // Both calls must begin on the same user action.
    const results = await Promise.allSettled(
      [url, new URL("rsvps/", url).href].map(async (address) => grant(address)),
    );
    const ready = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (!active() || start !== generation || ready.length !== 2) {
      for (const h of ready) h.revoke();
      throw denied();
    }
    handles.push(...ready);
    try {
      return await read();
    } catch (error) {
      if (start === generation) release();
      throw error;
    }
  }
  return { read, open, release };
}
