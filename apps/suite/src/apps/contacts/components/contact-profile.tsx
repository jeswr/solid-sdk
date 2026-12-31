// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, TypedView, type TypedViewData } from "@jeswr/suite-ui";
import { ChevronDown, ChevronUp, ExternalLink, UserRoundSearch } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { draftHandoff } from "@/lib/draft-handoff";
import { cleanName, type Profile, readProfile, shortWebId } from "@/lib/profile/display-name";
import { usePodSessionState } from "@/lib/session/pod-session";
import type { PodSession } from "@/lib/session/types";
import { contactFormDefaults, phoneRegion, secureContactUrl } from "../lib/form-schema";
import type { ContactData } from "../lib/model";
import {
  listed,
  type ProfileAdditions,
  profileAdditions,
  profileContact,
} from "../lib/profile-contact";
import { useAddressBook } from "../state/contacts-context";
import {
  birthdayText,
  displayAddress,
  displayPhone,
  encodeContactRef,
  homeCountry,
} from "../state/data";
import { profilePhoto } from "../state/profile-photo";
import "./contact-profile.css";

const DENIED = "You don't have access to this profile.";
type Lookup =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "found"; profile: TypedViewData; details: ContactData }
  | { status: "missing" | "forbidden" };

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

/** Show the details the form can actually add. No photo is requested to show this preview. */
export function profileSummary(
  profile: Profile,
  details = profileContact(profile.value, profile.dataset),
): TypedViewData | undefined {
  const title = cleanName(details.name) ?? profile.displayName;
  const properties = [
    { key: "organization", label: "Organisation", values: [details.organization] },
    { key: "role", label: "Role", values: [details.jobTitle] },
    {
      key: "email",
      label: "Email",
      values: details.emails?.map((value) => value.replace(/^mailto:/i, "")),
    },
    { key: "telephone", label: "Phone", values: details.phones?.map(displayPhone) },
    {
      key: "website",
      label: "Website",
      values: details.websites?.map((value) => cleanName(value.replace(/^https?:\/\//i, ""))),
    },
    {
      key: "address",
      label: "Address",
      values: details.addresses?.map((address) =>
        displayAddress(address, homeCountry(navigator.language)),
      ),
    },
    { key: "birthday", label: "Birthday", values: [birthdayText(details)] },
    { key: "photo", label: "Photo", values: [details.photo && "Available"] },
  ].flatMap(({ key, label, values }) => {
    const shown = values?.filter((value): value is string => !!value);
    return shown?.length ? [{ key, label, values: shown }] : [];
  });
  if (!title && !properties.length) return undefined;
  // Use the general property list. The contact renderer only shows four fields.
  return { types: [], title: title ?? "Public profile", properties };
}

/** Whether the profile holds something the contact lacks. */
function addsTo(contact: ContactData, details: ContactData) {
  const current = contactFormDefaults(contact, [], false);
  const stored = current.phones.map(({ value }) => value);
  const { added, photo } = profileAdditions(current, details, { region: ownRegion(), stored });
  return added.length > 0 || photo !== undefined;
}

const previews = draftHandoff<{ url: string; webId: string; details: ContactData }>();

/** A name and account need not identify one card. Only the chosen card goes to the editor. */
function ProfileTargets({
  pod,
  webId,
  contactName,
  contactUrl,
  details,
}: {
  pod: PodSession;
  webId: string;
  contactName: string;
  contactUrl: string;
  details: ContactData;
}) {
  const { data, bookUrl } = useAddressBook();
  const [choosing, setChoosing] = useState(false);
  const [previewId] = useState(() => crypto.randomUUID());
  const id = useId();
  const matches = data.people
    .filter((person) => person.data.webId === webId && person.data.name === contactName)
    .map(({ url, data }) => ({ url, data, more: addsTo(data, details) }));
  // A refresh can remove the open card while its profile is being read.
  if (!matches.some(({ url }) => url === contactUrl) || !matches.some(({ more }) => more))
    return null;
  const edit = (url: string) => ({
    href: `/contacts/c/${encodeContactRef(bookUrl, url)}/edit?fill=profile&preview=${previewId}`,
    prefetch: false,
    onClick: () => previews.give(pod, { url, webId, details }, previewId),
  });
  const action = "Add these to the contact";
  if (matches.length === 1)
    return (
      <Link className="con-profile-add" {...edit(contactUrl)}>
        {action}
      </Link>
    );
  // A shared inbox or switchboard may come first on every card.
  const uses = new Map<string, number>();
  for (const { data } of matches)
    for (const value of new Set([...(data.emails ?? []), ...(data.phones ?? [])]))
      uses.set(value, (uses.get(value) ?? 0) + 1);
  const distinct = (values?: readonly string[]) =>
    values?.find((value) => uses.get(value) === 1) ?? values?.[0];
  return (
    <>
      <button
        type="button"
        className="con-profile-add"
        aria-expanded={choosing}
        aria-controls={id}
        onClick={() => setChoosing(!choosing)}
      >
        {action}
        {choosing ? (
          <ChevronUp size={16} aria-hidden="true" />
        ) : (
          <ChevronDown size={16} aria-hidden="true" />
        )}
      </button>
      <div id={id} className="con-profile-choices" hidden={!choosing}>
        <p>Which contact would you like to update?</p>
        <ul>
          {matches.map(({ url, data, more }, index) => {
            const phone = distinct(data.phones);
            const detail = [
              data.jobTitle,
              data.organization,
              distinct(data.emails)?.replace(/^mailto:/i, ""),
              phone && displayPhone(phone),
            ]
              .filter(Boolean)
              .join(" · ");
            const label = (
              <>
                <span>
                  {contactName}{" "}
                  {url === contactUrl ? "(this contact)" : `(${index + 1} of ${matches.length})`}
                </span>
                {detail && <span className="con-point-meta">{detail}</span>}
              </>
            );
            return (
              <li key={url}>
                {more ? (
                  <Link {...edit(url)}>{label}</Link>
                ) : (
                  <div>
                    {label}
                    <span className="con-point-meta">Already up to date</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

/**
 * The contact's Solid account: a link to the profile and what it says publicly. A profile in
 * the user's own storage is read automatically; one on another site only on request, since
 * reading it contacts that site, and then without credentials.
 */
export function ContactProfile({
  webId,
  contactName,
  contactUrl,
  onOpen,
}: {
  webId: string;
  contactName: string;
  contactUrl: string;
  onOpen(): void;
}) {
  const session = usePodSessionState();
  const [lookup, setLookup] = useState<Lookup>({ status: "idle" });
  const pod = session.status === "ready" ? session.session : undefined;
  const local = pod ? insideStorage(webId, pod.storageUrl) : false;
  // Each press is a new request for this WebID; another contact's request never carries over.
  const [request, setRequest] = useState<{ webId: string; count: number }>();
  const requested = request?.webId === webId ? request.count : 0;
  const lookupButton = useRef<HTMLButtonElement>(null);
  const resultCard = useRef<HTMLElement>(null);
  const followFocus = useRef(false);
  useEffect(() => {
    setLookup({ status: "idle" });
    if (!pod || (!local && requested === 0)) return;
    let live = true;
    setLookup({ status: "loading" });
    readProfile(pod, webId)
      .then((read): Lookup => {
        const details = profileContact(webId, read.dataset);
        const profile = profileSummary(read, details);
        if (!profile) return { status: "missing" };
        return { status: "found", profile, details };
      })
      .catch(
        (error): Lookup => ({
          status: classifyError(error) === "forbidden" ? "forbidden" : "missing",
        }),
      )
      .then((result) => {
        if (!live || pod.active?.() === false) return;
        // The successful lookup removes its button. Leave focus alone if the person moved on.
        followFocus.current =
          result.status === "found" && document.activeElement === lookupButton.current;
        setLookup(result);
      });
    return () => {
      live = false;
    };
  }, [webId, pod, local, requested]);
  const found = lookup.status === "found" ? lookup.profile : undefined;
  useEffect(() => {
    if (found && followFocus.current && document.activeElement === document.body)
      resultCard.current?.focus();
    followFocus.current = false;
  }, [found]);
  const offer = pod && (!local || lookup.status === "forbidden" || requested > 0) && !found;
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
      {pod && lookup.status === "found" && (
        <section
          ref={resultCard}
          tabIndex={-1}
          className="con-profile-card"
          aria-label={`Public profile of ${contactName}`}
        >
          <TypedView data={lookup.profile} />
          <ProfileTargets
            pod={pod}
            webId={webId}
            contactName={contactName}
            contactUrl={contactUrl}
            details={lookup.details}
          />
        </section>
      )}
      <div className={offer ? "con-profile-lookup" : "sr-only"}>
        {offer && (
          <Button
            ref={lookupButton}
            variant="outline"
            size="sm"
            aria-disabled={lookup.status === "loading"}
            onClick={() => {
              if (lookup.status !== "loading") setRequest({ webId, count: requested + 1 });
            }}
            aria-label={`Show ${contactName}'s profile details`}
          >
            {lookup.status === "loading" ? "Loading…" : "Show profile details"}
          </Button>
        )}
        <span role="status">
          {lookup.status === "forbidden" && DENIED}
          {offer &&
            lookup.status === "missing" &&
            `No public details found at ${shortWebId(webId)}.`}
          {offer &&
            lookup.status === "idle" &&
            `Asks ${shortWebId(webId)} for their role, email and phone.`}
          {requested > 0 && lookup.status === "loading" && "Loading profile details…"}
          {requested > 0 && found && `Profile details loaded for ${contactName}.`}
        </span>
      </div>
    </div>
  );
}

/**
 * Keep the lookup and its result in the draft. Moving the form between the page and a
 * side panel must never ask again or put back a field the person cleared.
 */
export function useProfileFill({
  account,
  initial,
  photo: currentPhoto,
  onFound,
  onPicture,
}: {
  /** The account address in the form, as typed so far. */
  account: string;
  initial: { url: string; previewId: string | null } | undefined;
  photo: string;
  /** Adds the details to the form, and says what it added. */
  onFound(details: ContactData): Pick<ProfileAdditions, "added" | "photo">;
  /** Takes their picture, or its address when it can't be read. False when there is one by now. */
  onPicture(picture: Blob | string, replacing?: string): boolean;
}) {
  const session = usePodSessionState();
  const pod = session.status === "ready" ? session.session : undefined;
  // Editing an account and putting it back still cancels the first request.
  const target = useMemo(() => ({ pod, account }), [pod, account]);
  const [said, setSaid] = useState<{
    target: typeof target;
    text: string;
    busy: boolean;
    link?: string | undefined;
  }>();
  const latest = useRef({ target, onFound, onPicture });
  latest.current = { target, onFound, onPicture };
  // The latest press. An answer to an earlier one, or after the form was left, counts for nothing.
  const turn = useRef(0);
  const shown = said?.target === target ? said : undefined;
  const link = shown?.link === currentPhoto ? shown.link : undefined;
  const fill = async (request?: { link: string } | typeof initial) => {
    if (!pod || shown?.busy || !secureContactUrl(account)) return;
    turn.current += 1;
    const mine = turn.current;
    const host = shortWebId(account);
    const say = (text: string, busy = false, link?: string) => {
      if (turn.current === mine && latest.current.target === target)
        setSaid({ target, text, busy, link });
    };
    const wanted = () =>
      turn.current === mine && latest.current.target === target && pod.active?.() !== false;
    if (request && "link" in request) {
      const getPhoto = request.link;
      say(`Getting their photo from ${shortWebId(getPhoto)}…`, true, getPhoto);
      let problem = "Could not get their photo.";
      const picture = await profilePhoto(pod, getPhoto, () => {
        problem = "You don't have access to their photo.";
      });
      if (!wanted()) return;
      if (!picture) say(`${problem} Kept a link to their photo.`, false, getPhoto);
      else
        say(
          latest.current.onPicture(picture, getPhoto)
            ? "Added their photo. Check it, then save."
            : "",
        );
      return;
    }
    let details: ContactData;
    if (request && request.previewId !== null) {
      const preview = previews.read(pod, request.previewId);
      previews.clear(pod, request.previewId);
      if (!preview || preview.url !== request.url || preview.webId !== account) {
        say("Those profile details are no longer available. You can check the profile again.");
        return;
      }
      details = preview.details;
    } else {
      say(`Reading their profile at ${host}…`, true);
      try {
        const profile = await readProfile(pod, account);
        if (!profile.described) throw new Error("The document says nothing about this account");
        details = profileContact(account, profile.dataset);
      } catch (error) {
        say(
          classifyError(error) === "forbidden"
            ? DENIED
            : `No public profile could be read at ${host}.`,
        );
        return;
      }
    }
    if (!wanted()) {
      say("");
      return;
    }
    const { added, photo } = latest.current.onFound(details);
    const words = [...added];
    let notice = "";
    let offer = link;
    // The person agreed to ask the profile site. A link to a different site needs its own choice.
    if (photo && new URL(photo).origin !== new URL(account).origin) {
      if (latest.current.onPicture(photo)) {
        words.push("a link to their photo");
        offer = photo;
      }
    } else if (photo) {
      say(
        `${words.length ? `Filled in ${listed(words)} from ${host}. ` : ""}Getting their photo…`,
        true,
      );
      const picture = await profilePhoto(pod, photo, () => {
        notice = "You don't have access to their photo. ";
      });
      if (!wanted()) {
        say("");
        return;
      }
      if (latest.current.onPicture(picture ?? photo))
        words.push(picture ? "photo" : "a link to their photo");
    }
    const summary = words.length
      ? `Filled in ${listed(words)} from ${host}. Check it, then save.`
      : `Their profile at ${host} says nothing that isn't here already.`;
    say(notice + summary, false, offer);
  };
  const latestFill = useRef(fill);
  latestFill.current = fill;
  const start = useRef({ initial, target });
  useEffect(() => {
    // A moment later, so that React's rehearsal of effects in development doesn't ask twice.
    const timer = setTimeout(() => {
      const { initial, target } = start.current;
      if (initial && latest.current.target === target) void latestFill.current(initial);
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
      {link && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={shown?.busy}
          onClick={() => void fill({ link })}
        >
          Get photo from {shortWebId(link)}
        </Button>
      )}
    </div>
  );
}
