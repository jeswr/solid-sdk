// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import { type ReactNode, useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { RequestAccess } from "@/shell/share/request-access";
import { accessRequestProps } from "@/shell/share/request-props";
import { OpenSharedLink, sharedLinkGrant } from "./open-shared-link";
import "./opened-from-others.css";

/** The failure for a link that `mayOpenAddress` turns away: nothing was asked for. */
export class AddressRefused extends Error {}
/** The failure for a file that was read and isn't the kind of item the link promised. */
export class WrongItem extends Error {}

const statusOf = (error: unknown) =>
  error instanceof Error && "status" in error ? error.status : undefined;

/**
 * What a page says when an item in someone else's pod didn't open: the consent to use the
 * reader's account, a request for access, or the plain reason with a way on.
 */
export function OtherPodFailure({
  session,
  url,
  error,
  kind,
  addresses = [url],
  back,
  onGranted,
  onRetry,
  children,
}: {
  session: PodSession;
  url: string;
  error: unknown;
  /** What the link leads to, in words: "recipe". */
  kind: string;
  /** Every address the consent covers, when the item is more than one file. */
  addresses?: readonly string[];
  /** The way back to the reader's own items. */
  back: ReactNode;
  onGranted: () => void;
  onRetry: () => void;
  /** Something else to offer when the file isn't what the link promised. */
  children?: ReactNode;
}) {
  const capabilities = useCapabilities();
  const request = useMemo(
    () => accessRequestProps(session, url, capabilities),
    [session, url, capabilities],
  );
  const page = (title: string, body: string, more?: ReactNode) => (
    <div className="other-pod-failure">
      <EmptyState title={title} body={body} primaryAction={back} />
      {more}
    </div>
  );
  if (error instanceof AddressRefused)
    return page(
      "This link can't be opened",
      "Links to other people's pods start with https:// and a public address. Ask for a new link.",
    );
  if (error instanceof WrongItem)
    return page(
      `This isn't a ${kind}`,
      "The link leads to a file that can't be shown here.",
      children,
    );
  const grant = sharedLinkGrant(session, url, error);
  if (grant)
    return page(
      `This ${kind} is private`,
      "If it was shared with you, open it with your account.",
      <OpenSharedLink
        grant={grant}
        addresses={addresses}
        kind={kind}
        keep={{ session, item: { url, kind } }}
        onGranted={onGranted}
      />,
    );
  const status = statusOf(error);
  if (status === 401 || status === 403)
    return page(
      `You don't have access to this ${kind}`,
      "Ask the person who sent the link to share it with your account.",
      request.caps.accessRequests && <RequestAccess {...request} />,
    );
  if (status === 404 || status === 410)
    return page(`This ${kind} isn't here any more`, "It may have been moved or deleted.");
  return page(
    `Couldn't open this ${kind}`,
    "Check your connection, then try again.",
    <Button onClick={onRetry}>Try again</Button>,
  );
}
