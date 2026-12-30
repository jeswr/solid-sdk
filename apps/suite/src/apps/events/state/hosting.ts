// AUTHORED-BY GPT-6.3 Astra
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import {
  type CoHostView,
  createHostingBookmarks,
  createHostingRepository,
  type HostingRepository,
  type HostView,
  hostedTarget,
  hostingContact,
  hostingPaths,
  openBriefing,
  type Proposal,
  publicEventFetch,
  sendProposal,
  verifyHostedOwner,
} from "@jeswr/solid-events";
import { DataFactory } from "n3";
import { PEOPLE } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";
import { HOST_ROOT } from "../demo/dates";
import { sessionGuard } from "../lib/reply-session";
import { withInvitationLock } from "./controller";
import { invitationFetch } from "./transport";

function live(session: PodSession) {
  const active = sessionGuard(session);
  return () => {
    if (!active()) throw new Error("This account is no longer open.");
  };
}
export function hostingAccount(session: PodSession) {
  const options = {
    fetch: session.fetch,
    storageRoot: session.storageUrl,
    owner: session.webId,
    demo: session.mode === "demo",
    sessionGuard: live(session),
    lock: withInvitationLock,
    // The only ACP deployment the app supports. The SDK verifies the actual
    // controls, their dialect and ancestor policies before sharing anything.
    acpDialect: "css" as const,
    factory: DataFactory,
    publicFetch: session.mode === "demo" ? session.fetch : session.publicFetch,
  };
  try {
    return { repo: createHostingRepository(options), links: createHostingBookmarks(options) };
  } catch {
    return undefined;
  }
}
export type HostingAccount = NonNullable<ReturnType<typeof hostingAccount>>;

const denied = () => new Error("Can’t check access. Ask the host for the link again.");
/** No request to the sender uses the account during discovery. The only
 * in-browser exception is the fictional pod served locally by demo/host. */
export async function verifyOffer(session: PodSession, brief: string, sender?: string) {
  const current = live(session);
  const target = hostedTarget(brief);
  if (!target?.assignmentId || target.storageRoot === session.storageUrl) throw denied();
  const verify = async () => {
    current();
    const proof =
      session.mode === "demo"
        ? target.storageRoot === HOST_ROOT
          ? { ...target, owner: PEOPLE.alex.webId }
          : undefined
        : await verifyHostedOwner(brief, publicEventFetch(session.publicFetch));
    current();
    if (!proof || (sender !== undefined && proof.owner !== sender)) throw denied();
    const contact = hostingContact(proof, session.webId);
    if (contact.brief !== brief) throw denied();
    return Object.freeze(contact);
  };
  const contact = await verify();
  const addresses = [contact.brief, contact.request] as const;
  async function connect() {
    current();
    let closed = false;
    const handles: { revoke(): void }[] = [];
    function release() {
      closed = true;
      for (const handle of handles.splice(0)) handle.revoke();
    }
    if (session.mode !== "demo") {
      const grant = session.mode === "solid" ? session.grantResource : undefined;
      if (!grant) throw denied();
      // Begin both on the click, before the browser's user activation expires.
      const results = await Promise.allSettled(addresses.map(async (url) => grant(url)));
      for (const result of results) if (result.status === "fulfilled") handles.push(result.value);
      try {
        current();
        const failure = results.find((r) => r.status === "rejected");
        if (failure) throw failure.reason;
      } catch (error) {
        release();
        throw error;
      }
    }
    const transport = invitationFetch(session, brief);
    const check = () => {
      current();
      if (closed) throw denied();
    };
    const fetch: typeof globalThis.fetch = async (input, init) => {
      check();
      const url = input instanceof Request ? input.url : String(input);
      if (!addresses.some((address) => address === url)) throw denied();
      const response = await transport(input, { ...init, redirect: "error", cache: "no-store" });
      check();
      return response;
    };
    async function recheck() {
      check();
      if ((await verify()).owner !== contact.owner) throw denied();
      check();
    }
    return {
      release,
      async read() {
        await recheck();
        return openBriefing(fetch, contact, DataFactory);
      },
      async send(view: CoHostView, proposal: Proposal, replace = false) {
        if (view.contact.brief !== contact.brief || view.contact.owner !== contact.owner)
          throw denied();
        await recheck();
        return sendProposal(fetch, view, DataFactory, proposal, replace);
      },
    };
  }
  return { contact, addresses, connect };
}
export type VerifiedOffer = Awaited<ReturnType<typeof verifyOffer>>;
export type OpenOffer = Awaited<ReturnType<VerifiedOffer["connect"]>>;

/** An explicit delivery choice, made after the host can see a verified offer.
 * Only a fresh offer can send. No guest, event detail or proposed text goes in it. */
export async function deliverOffer(
  session: PodSession,
  repo: Pick<HostingRepository, "preview">,
  card: HostView,
  id: string,
) {
  const current = live(session);
  const assignment = card.log.assignments.find((a) => a.id === id);
  const target = hostedTarget(card.url);
  if (
    !target ||
    target.storageRoot !== session.storageUrl ||
    assignment?.stage !== "offered" ||
    (await repo.preview(card, id))
  )
    throw denied();
  current();
  const { brief } = hostingPaths(target.storageRoot, target.eventId).assignment(id);
  const notify = createNotify({
    fetch: session.fetch,
    webId: session.webId,
    ownStorageRoots: [session.storageUrl],
  });
  return notify(assignment.webId, {
    ...roomInvitation(brief),
    actor: session.webId,
    summary: "You’re invited to co-host an event",
  }).then(
    ({ delivered }) => delivered,
    () => false,
  );
}
