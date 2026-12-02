// AUTHORED-BY Claude Opus 5.5
"use client";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { Button } from "@jeswr/suite-ui";
import { LiteralAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { ExternalLink, UserSearch } from "lucide-react";
import { DataFactory } from "n3";
import { useEffect, useState } from "react";
import { loadDisplayName, shortWebId } from "@/lib/profile/display-name";
import { usePodSessionState } from "@/lib/session/pod-session";

type Lookup =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "found"; name: string }
  | { status: "missing" };

function insideStorage(webId: string, storageUrl: string) {
  const target = new URL(webId);
  const root = new URL(storageUrl);
  return target.origin === root.origin && target.pathname.startsWith(root.pathname);
}

/**
 * The contact's Solid account: a link to the profile, its name read automatically when the
 * profile lives in the user's own storage, and on request (never automatically, since that
 * contacts another site) without credentials when it lives elsewhere.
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
  const [ownName, setOwnName] = useState<string>();
  const [lookup, setLookup] = useState<Lookup>({ status: "idle" });
  const pod = session.status === "ready" ? session.session : undefined;
  const local = pod ? insideStorage(webId, pod.storageUrl) : false;
  useEffect(() => {
    setOwnName(undefined);
    setLookup({ status: "idle" });
    if (!pod || !local) return;
    let live = true;
    const signal = new AbortController();
    void fetchRdf(webId.split("#")[0] as string, {
      fetch: createPodScopedFetch(pod.storageUrl, { fetch: pod.fetch, maxRedirects: 0 }),
      signal: signal.signal,
    })
      .then(({ dataset }) => {
        if (live)
          setOwnName(
            OptionalFrom.subjectPredicate(
              new TermWrapper(webId, dataset, DataFactory),
              "http://xmlns.com/foaf/0.1/name",
              LiteralAs.string,
            ),
          );
      })
      .catch(() => {});
    return () => {
      live = false;
      signal.abort();
    };
  }, [webId, pod, local]);
  const lookUp = () => {
    if (!pod) return;
    setLookup({ status: "loading" });
    void loadDisplayName(pod, webId).then((name) => {
      setLookup(name === shortWebId(webId) ? { status: "missing" } : { status: "found", name });
    });
  };
  const name = local ? ownName : lookup.status === "found" ? lookup.name : undefined;
  return (
    <div className="con-profile">
      <a href={webId} target="_blank" rel="noopener noreferrer" onClick={onOpen}>
        <ExternalLink size={18} aria-hidden="true" />
        <span>Open Solid profile{name ? `: ${name}` : ""}</span>
      </a>
      {pod && !local && lookup.status !== "found" && (
        <div className="con-profile-lookup">
          <Button
            variant="ghost"
            disabled={lookup.status === "loading"}
            onClick={lookUp}
            aria-label={`Look up ${contactName}'s public profile`}
          >
            <UserSearch size={16} aria-hidden="true" />
            {lookup.status === "loading" ? "Looking up…" : "Look up public profile"}
          </Button>
          <span role="status">
            {lookup.status === "missing"
              ? `No public name found at ${shortWebId(webId)}.`
              : lookup.status === "idle"
                ? `This reads the profile from ${shortWebId(webId)}.`
                : ""}
          </span>
        </div>
      )}
    </div>
  );
}
