// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { wacView } from "@/lib/wac-view";
import { ShellLink } from "@/shell/shell-link";
import type { PermissionsSnapshot } from "../../lib/permissions";
import { loadPermissions } from "../../lib/permissions/walk";
import type { HomeSession } from "../../state/use-domain-items";
import { accessSummary } from "./data";
import { openShare } from "./open-share";

export function WhoCanSee({
  url,
  session,
  online,
  publicProfile = false,
}: {
  url: string;
  session: HomeSession;
  online: boolean;
  /** A WebID profile hosted outside storage: public, and its access isn't this pod's. */
  publicProfile?: boolean;
}) {
  if (publicProfile)
    return (
      <section className="hm-item-access" id="access" aria-labelledby="hm-access-heading">
        <h2 id="hm-access-heading">Who can see this</h2>
        <p>Anyone with the link</p>
        <p className="hm-muted">This is your public profile. Its host manages who can change it.</p>
      </section>
    );
  return <PodAccess url={url} session={session} online={online} />;
}

function PodAccess({
  url,
  session,
  online,
}: {
  url: string;
  session: HomeSession;
  online: boolean;
}) {
  const [snapshot, setSnapshot] = useState<PermissionsSnapshot>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: explicit retry reloads the resource
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setFailed(false);
    setSnapshot(undefined);
    loadPermissions({
      fetch: wacView(session.fetch, session.storageUrl),
      storage: session.storageUrl,
      webId: session.webId,
      resource: url,
      records: "skip",
      signal: controller.signal,
    }).then(
      (result) => {
        if (!controller.signal.aborted) setSnapshot(result);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [session, url, online, retry]);
  const summary = snapshot && accessSummary(snapshot.rows, url, session.webId);
  const incomplete = snapshot && (snapshot.failures.length > 0 || snapshot.truncated);
  return (
    <section className="hm-item-access" id="access" aria-labelledby="hm-access-heading">
      <h2 id="hm-access-heading">Who can see this</h2>
      {summary ? (
        <>
          <p>
            {incomplete && summary.text === "Only you"
              ? "Access summary unavailable"
              : summary.text}
          </p>
          {incomplete ? (
            <p className="hm-muted">Some access settings couldn't be checked.</p>
          ) : null}
          {summary.people.length ? (
            <ul className="hm-item-people" aria-label="People with access">
              {summary.people.map((person) => (
                <li key={person.id}>
                  <span className="hm-item-initials" aria-hidden="true">
                    {(person.name ?? "Person")
                      .split(/\s+/)
                      .map((part) => part[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <span>{person.name && !/http/i.test(person.name) ? person.name : "Person"}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {summary.apps.length ? (
            <p className="hm-muted">
              {summary.apps.length} {summary.apps.length === 1 ? "app also has" : "apps also have"}{" "}
              access
            </p>
          ) : null}
        </>
      ) : failed || !online ? (
        <p>{online ? "Couldn't check who has access." : "Reconnect to check who has access."}</p>
      ) : (
        <LoadingSkeleton preset="detail" count={1} label="Checking who has access" />
      )}
      {failed || incomplete ? (
        <Button variant="outline" onClick={() => setRetry((value) => value + 1)} disabled={!online}>
          Retry
        </Button>
      ) : null}
      <Button variant="outline" asChild>
        <ShellLink href={openShare(url)}>Manage</ShellLink>
      </Button>
    </section>
  );
}
