// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { Button, TypedView, type TypedViewData } from "@jeswr/suite-ui";
import { OptionalFrom, TermAs, type TermWrapper } from "@rdfjs/wrapper";
import { ExternalLink, UserRoundSearch } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cleanName, type Profile, readProfile, shortWebId } from "@/lib/profile/display-name";
import { usePodSessionState } from "@/lib/session/pod-session";
import { contactFormDefaults, phoneRegion, secureContactUrl } from "../lib/form-schema";
import type { ContactData } from "../lib/model";
import {
  listed,
  type ProfileAdditions,
  profileAdditions,
  profileContact,
} from "../lib/profile-contact";
import { useAddressBook } from "../state/contacts-context";
import { encodeContactRef, homeCountry } from "../state/data";
import { profilePhoto } from "../state/profile-photo";
import "./contact-profile.css";

const VCARD = "http://www.w3.org/2006/vcard/ns#";
type Lookup =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "found"; profile: TypedViewData; details: ContactData }
  | { status: "missing" };

/** The country phone numbers without one are read in here. */
export const ownRegion = () =>
  phoneRegion(
    homeCountry(navigator.language),
    new Intl.DateTimeFormat().resolvedOptions().timeZone,
  );

/** The same storage-root containment `readProfile` applies before using the pod's fetch. */
export function insideStorage(webId: string, storageUrl: string) {
  const target = new URL(webId);
  target.hash = "";
  return isWithinPodScope(storageUrl, target.href);
}

function read<T>(value: () => T): T | undefined {
  try {
    return value();
  } catch {
    // A profile value of an unexpected kind (a link for text, say) is left out.
    return undefined;
  }
}

/** The first literal of a predicate: a link where text belongs is left out. */
function text(node: TermWrapper, predicate: string) {
  const term = read(() => OptionalFrom.subjectPredicate(node, predicate, TermAs.term));
  return term?.termType === "Literal" ? cleanName(term.value) : undefined;
}

/** An email or phone link stated directly, or as `vcard:value` / `vcard:hasValue` of a node. */
function point(node: TermWrapper | undefined, scheme: string) {
  if (!node) return undefined;
  const terms = [
    node,
    ...[`${VCARD}value`, `${VCARD}hasValue`].map((predicate) =>
      read(() => OptionalFrom.subjectPredicate(node, predicate, TermAs.term)),
    ),
  ];
  const link = terms.find(
    (term) => term?.termType === "NamedNode" && term.value.startsWith(scheme),
  );
  return link && read(() => cleanName(decodeURIComponent(link.value.slice(scheme.length))));
}

/** The public details a profile states about its owner, as plain bounded text. */
export function profileSummary(profile: Profile): TypedViewData | undefined {
  const values = {
    organization: text(profile, `${VCARD}organization-name`),
    role: text(profile, `${VCARD}role`) ?? text(profile, `${VCARD}title`),
    email: point(
      read(() => profile.hasEmail),
      "mailto:",
    ),
    telephone: point(
      read(() => profile.hasTelephone),
      "tel:",
    ),
  };
  const labels = { organization: "Organisation", role: "Role", email: "Email", telephone: "Phone" };
  const title = read(() => profile.displayName);
  const properties = (Object.keys(values) as (keyof typeof values)[]).flatMap((key) => {
    const value = values[key];
    return value ? [{ key, label: labels[key], values: [value] }] : [];
  });
  if (!title && !properties.length) return undefined;
  return { types: [`${VCARD}Individual`], ...(title ? { title } : {}), properties };
}

/** Whether the profile holds something the contact lacks. */
function addsTo(contact: ContactData, details: ContactData) {
  const current = contactFormDefaults(contact, [], false);
  const stored = current.phones.map(({ value }) => value);
  const { added, photo } = profileAdditions(current, details, { region: ownRegion(), stored });
  return added.length > 0 || photo !== undefined;
}

/**
 * The contact's Solid account: a link to the profile and what it says publicly. A profile in
 * the user's own storage is read automatically; one on another site only on request, since
 * reading it contacts that site, and then without credentials.
 */
export function ContactProfile({
  webId,
  contactName,
  onOpen,
}: {
  webId: string;
  contactName: string;
  onOpen(): void;
}) {
  const session = usePodSessionState();
  const [lookup, setLookup] = useState<Lookup>({ status: "idle" });
  const pod = session.status === "ready" ? session.session : undefined;
  const local = pod ? insideStorage(webId, pod.storageUrl) : false;
  // Each press is a new request for this WebID; another contact's request never carries over.
  const [request, setRequest] = useState<{ webId: string; count: number }>();
  const requested = request?.webId === webId ? request.count : 0;
  useEffect(() => {
    setLookup({ status: "idle" });
    if (!pod || (!local && requested === 0)) return;
    let live = true;
    setLookup({ status: "loading" });
    readProfile(pod, webId)
      .then((read): Lookup => {
        const profile = profileSummary(read);
        if (!profile) return { status: "missing" };
        return { status: "found", profile, details: profileContact(webId, read.dataset) };
      })
      .catch((): Lookup => ({ status: "missing" }))
      .then((result) => {
        if (live) setLookup(result);
      });
    return () => {
      live = false;
    };
  }, [webId, pod, local, requested]);
  const found = lookup.status === "found" ? lookup.profile : undefined;
  const { data, bookUrl } = useAddressBook();
  const person = data.people.find(
    (other) => other.data.webId === webId && other.data.name === contactName,
  );
  const more = lookup.status === "found" && person && addsTo(person.data, lookup.details);
  return (
    <div className="con-profile">
      <a
        href={webId}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onOpen}
        aria-label={`Open ${contactName}'s public profile (opens in a new tab)`}
      >
        <ExternalLink size={18} aria-hidden="true" />
        <span>
          <span className="con-point-text">{found?.title ?? "Public profile"}</span>
          <span className="con-point-meta">{shortWebId(webId)}</span>
        </span>
      </a>
      {found && (
        <section className="con-profile-card" aria-label={`Public profile of ${contactName}`}>
          <TypedView data={found} />
          {more && (
            <Link
              className="con-profile-add"
              href={`/contacts/c/${encodeContactRef(bookUrl, person.url)}/edit?fill=profile`}
            >
              Add these to the contact
            </Link>
          )}
        </section>
      )}
      {pod && !local && !found && (
        <div className="con-profile-lookup">
          <Button
            variant="outline"
            size="sm"
            disabled={lookup.status === "loading"}
            onClick={() => setRequest({ webId, count: requested + 1 })}
            aria-label={`Show ${contactName}'s profile details`}
          >
            {lookup.status === "loading" ? "Loading…" : "Show profile details"}
          </Button>
          <span role="status">
            {lookup.status === "missing"
              ? `No public details found at ${shortWebId(webId)}.`
              : lookup.status === "idle"
                ? `Asks ${shortWebId(webId)} for their role, email and phone.`
                : ""}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * The form's button that fills in what the account's public profile says. Reading a profile
 * contacts its site, so it is read only when asked: by the button, or `once` when the form was
 * opened for it.
 */
export function ProfileFill({
  account,
  once,
  onFound,
  onPicture,
}: {
  /** The account address in the form, as typed so far. */
  account: string;
  once: boolean;
  /** Adds the details to the form, and says what it added. */
  onFound(details: ContactData): Pick<ProfileAdditions, "added" | "photo">;
  /** Takes their picture, or its address when it can't be read. False when there is one by now. */
  onPicture(picture: Blob | string): boolean;
}) {
  const session = usePodSessionState();
  const pod = session.status === "ready" ? session.session : undefined;
  const [said, setSaid] = useState<{ account: string; text: string; busy: boolean }>();
  const latest = useRef({ account, onFound, onPicture });
  latest.current = { account, onFound, onPicture };
  // The latest press. An answer to an earlier one, or after the form was left, counts for nothing.
  const turn = useRef(0);
  const shown = said?.account === account ? said : undefined;
  const fill = async () => {
    if (!pod || shown?.busy || !secureContactUrl(account)) return;
    turn.current += 1;
    const mine = turn.current;
    const host = shortWebId(account);
    const say = (text: string, busy = false) => {
      if (turn.current === mine) setSaid({ account, text, busy });
    };
    const wanted = () =>
      turn.current === mine && latest.current.account === account && pod.active?.() !== false;
    say(`Reading their profile at ${host}…`, true);
    let details: ContactData;
    try {
      const profile = await readProfile(pod, account);
      if (!profile.described) throw new Error("The document says nothing about this account");
      details = profileContact(account, profile.dataset);
    } catch {
      say(`No public profile could be read at ${host}.`);
      return;
    }
    if (!wanted()) {
      say("");
      return;
    }
    const { added, photo } = latest.current.onFound(details);
    const words = [...added];
    if (photo) {
      say(
        `${words.length ? `Filled in ${listed(words)} from ${host}. ` : ""}Getting their photo…`,
        true,
      );
      const picture = await profilePhoto(pod, photo);
      if (!wanted()) {
        say("");
        return;
      }
      if (latest.current.onPicture(picture ?? photo))
        words.push(picture ? "photo" : "a link to their photo");
    }
    say(
      words.length
        ? `Filled in ${listed(words)} from ${host}. Check it, then save.`
        : `Their profile at ${host} says nothing that isn't here already.`,
    );
  };
  const latestFill = useRef(fill);
  latestFill.current = fill;
  const start = useRef(once);
  useEffect(() => {
    // A moment later, so that React's rehearsal of effects in development doesn't ask twice.
    const timer = setTimeout(() => {
      if (start.current) void latestFill.current();
      start.current = false;
    });
    return () => {
      clearTimeout(timer);
      turn.current += 1;
    };
  }, []);
  const offered = pod !== undefined && secureContactUrl(account);
  return (
    <div className="con-profile-fill">
      {offered && (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={shown?.busy}
            aria-describedby="con-profile-fill-help"
            onClick={() => void fill()}
          >
            <UserRoundSearch size={16} aria-hidden="true" />
            Fill in from their profile
          </Button>
          <p id="con-profile-fill-help">
            Asks {shortWebId(account)} for what they say publicly. What you filled in stays.
          </p>
        </>
      )}
      <p role="status">{shown?.text}</p>
    </div>
  );
}
