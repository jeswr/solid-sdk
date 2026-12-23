// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { Button, TypedView, type TypedViewData } from "@jeswr/suite-ui";
import { OptionalFrom, TermAs, type TermWrapper } from "@rdfjs/wrapper";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { cleanName, type Profile, readProfile, shortWebId } from "@/lib/profile/display-name";
import { usePodSessionState } from "@/lib/session/pod-session";

const VCARD = "http://www.w3.org/2006/vcard/ns#";
type Lookup =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "found"; profile: TypedViewData }
  | { status: "missing" };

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
      .then(profileSummary)
      .catch(() => undefined)
      .then((profile) => {
        if (live) setLookup(profile ? { status: "found", profile } : { status: "missing" });
      });
    return () => {
      live = false;
    };
  }, [webId, pod, local, requested]);
  const found = lookup.status === "found" ? lookup.profile : undefined;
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
