// AUTHORED-BY Claude Opus 5.6
"use client";
/** A presentation opened by its address: from a shared link, or kept outside the slides folder. */
import { InvalidDeckError } from "@jeswr/solid-slides";
import { Button, EmptyState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { mayOpenAddress } from "@/lib/other-pods/address";
import { isAllowed, nameAgreement } from "@/lib/other-pods/agreements";
import { rememberOpenedItem } from "@/lib/other-pods/opened-items";
import { AppFrame } from "@/shell/app-frame";
import { mayLeave } from "@/shell/lib/leave-warning";
import { RequestAccess } from "../../../shell/share/request-access";
import { accessRequestProps } from "../../../shell/share/request-props";
import { plainFileHref } from "../../drive/lib/files/urls";
import { useForeignOwner } from "../../drive/state/foreign-owner";
import { turnedAway as accessDenied } from "../lib/access-error";
import { commentsFolder } from "../lib/data/comment-access";
import { forgetPictures } from "../lib/data/pictures";
import { downloadMarkdown } from "../lib/export";
import { useSlides } from "../state/slides-context";
import { DeckEditor } from "./deck-editor";
import { SharedDeckContext } from "./slide-picture";

function Page({
  title,
  body,
  onBack,
  earlier,
  children,
}: {
  title: string;
  body: string;
  onBack: () => void;
  earlier?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <AppFrame app="slides" flush sidebar={null}>
      <div className="sld-page">
        <EmptyState
          title={title}
          body={body}
          primaryAction={
            <Button variant="outline" onClick={onBack}>
              All presentations
            </Button>
          }
        />
        {children}
        {earlier}
      </div>
    </AppFrame>
  );
}
export function Opening() {
  return (
    <AppFrame app="slides" editor sidebar={null} context="Opening presentation…">
      <div className="sld-library">
        <LoadingSkeleton preset="grid" label="Opening presentation" />
      </div>
    </AppFrame>
  );
}
const status = (error: unknown) =>
  error instanceof Error && "status" in error ? error.status : undefined;

export function OpenDeck({
  url,
  onBack,
  onOpen,
}: {
  url: string;
  onBack: () => void;
  onOpen: (url: string) => void;
}) {
  const { store, repository, session, decks, refused, sharedKey, device, deviceError } =
    useSlides();
  const item = decks.find((entry) => entry.url === url);
  const foreign = !repository.isOwn(url);
  const allowedAddress = mayOpenAddress(session, url);
  const [attempt, setAttempt] = useState(0);
  /** Whether it was last read with the reader's account, which they agreed to and which was allowed. */
  const [known, setKnown] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [allowed, setAllowed] = useState(0);
  /** Pictures its owner's pod keeps private: asked for together, by exact address. */
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const [asking, setAsking] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again.
  useEffect(() => {
    if (!allowedAddress) return;
    const controller = new AbortController();
    setFailure(undefined);
    repository.read(url, controller.signal).then(
      (opened) => {
        if (controller.signal.aborted) return;
        const asReader = isAllowed(session, url);
        setKnown(asReader);
        // Without word from the pod, only a reader whose account is sent there gets to try an
        // edit. If the pod then refuses to save it, the editor says so and keeps it.
        store.adopt(
          foreign && opened.canWrite === undefined ? { ...opened, canWrite: asReader } : opened,
        );
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailure(error);
      },
    );
    return () => controller.abort();
  }, [url, attempt, session, repository, store, foreign, allowedAddress]);
  const agreed = () => {
    setAsking(false);
    setAttempt((count) => count + 1);
  };
  const owner = useForeignOwner(session, url, allowedAddress);
  const name = item?.deck.name;
  useEffect(() => {
    if (!foreign || name === undefined) return;
    rememberOpenedItem(device, sharedKey, {
      url,
      name,
      ...(owner ? { owner } : {}),
      opened: Date.now(),
    });
    nameAgreement(session, url, name);
  }, [foreign, name, owner, url, sharedKey, device, session]);
  const keep = { session, item: { url, kind: "presentation" } };
  const onPrivate = useCallback(
    (address: string) =>
      setHidden((before) => (before.includes(address) ? before : [...before, address])),
    [],
  );
  const context = useMemo(
    () => (foreign ? { url, allowed, onPrivate } : null),
    [foreign, url, allowed, onPrivate],
  );
  const capabilities = useCapabilities();
  const request = useMemo(
    () => accessRequestProps(session, url, capabilities),
    [session, url, capabilities],
  );
  if (!allowedAddress)
    return (
      <Page
        title="This link can't be opened"
        body="Presentations from other people open from a public address that starts with https://. Ask for a new link."
        onBack={onBack}
      />
    );
  const parked = store.parkedDraft(url);
  const keepEarlier = parked && (
    <Button
      size="sm"
      onClick={() => {
        if (!mayLeave()) return;
        const copy = store.keepParked(url);
        if (copy) onOpen(copy);
      }}
    >
      Keep my earlier changes as a copy
    </Button>
  );
  if (!item) {
    if (failure === undefined) return <Opening />;
    // Recovery from this device neither retries the read nor sends an account to the owner.
    const recovery = {
      onBack,
      earlier: parked?.slides.length ? (
        <Button
          variant="outline"
          onClick={() => {
            const left = downloadMarkdown(parked);
            if (left) toast.info(left);
          }}
        >
          Download my earlier changes
        </Button>
      ) : (
        keepEarlier
      ),
    };
    const grant = sharedLinkGrant(session, url, failure);
    if (grant)
      return (
        <Page
          title="This presentation is private"
          body="If it was shared with you, open it with your account."
          {...recovery}
        >
          <OpenSharedLink
            grant={grant}
            addresses={[url, commentsFolder(url)]}
            pageOnly={[commentsFolder(url)]}
            kind="presentation"
            keep={keep}
            onGranted={agreed}
          />
        </Page>
      );
    const code = status(failure);
    if (accessDenied(failure))
      return (
        <Page
          title="You don't have access to this presentation"
          body="Ask the person who sent the link to share it with your account."
          {...recovery}
        >
          {request.caps.accessRequests && <RequestAccess {...request} />}
        </Page>
      );
    if (code === 404 || code === 410)
      return (
        <Page
          title="This presentation isn't here any more"
          body="It may have been moved or deleted."
          {...recovery}
        />
      );
    if (failure instanceof InvalidDeckError)
      return (
        <Page
          title="This isn't a presentation"
          body="The link leads to a file that Slides can't open."
          {...recovery}
        >
          <Button asChild>
            <Link href={plainFileHref(url)}>Open in Drive</Link>
          </Button>
        </Page>
      );
    return (
      <Page
        title="Couldn't open this presentation"
        body="Check your connection, then try again."
        {...recovery}
      >
        <Button onClick={() => setAttempt((count) => count + 1)}>Try again</Button>
      </Page>
    );
  }
  const readOnly = item.canWrite === false;
  const grant = foreign && session.mode === "solid" ? session.grantResource : undefined;
  const turnedAway = refused.includes(url);
  const notice = foreign && (
    <div className="sld-shared-notice">
      <p>
        <strong>{owner ?? new URL(url).host}</strong>
        {owner && ` (${new URL(url).host})`} shared this presentation.{" "}
        {turnedAway
          ? deviceError
            ? "Your changes can't be saved to it any more. Keep this page open."
            : "Your changes can't be saved to it any more. They are kept on this device."
          : readOnly
            ? "You can view and present it."
            : "Your changes are saved to their copy."}
      </p>
      {turnedAway && (
        <Button
          size="sm"
          onClick={() => {
            if (!mayLeave()) return;
            const copy = store.keepRefused(url);
            if (copy) onOpen(copy);
          }}
        >
          Keep my changes as a copy
        </Button>
      )}
      {readOnly && keepEarlier}
      {readOnly && grant && !asking && !known && (
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          Can you edit this? Open it with your account
        </Button>
      )}
      {asking && grant && (
        <OpenSharedLink
          grant={grant}
          addresses={[url, commentsFolder(url)]}
          pageOnly={[commentsFolder(url)]}
          kind="presentation"
          keep={keep}
          onGranted={agreed}
        />
      )}
      {hidden.length > 0 && grant && (
        <OpenSharedLink
          grant={grant}
          addresses={hidden}
          kind={hidden.length === 1 ? "picture" : "pictures"}
          keep={keep}
          onGranted={() => {
            forgetPictures(session);
            setHidden([]);
            setAllowed((count) => count + 1);
          }}
        />
      )}
    </div>
  );
  return (
    <SharedDeckContext value={context}>
      <DeckEditor item={item} notice={notice} onBack={onBack} onOpen={onOpen} />
    </SharedDeckContext>
  );
}
