// AUTHORED-BY Claude Opus 5.6
"use client";
/** A presentation opened by its address: from a shared link, or kept outside the slides folder. */
import { InvalidDeckError } from "@jeswr/solid-slides";
import { Button, EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { AppFrame } from "@/shell/app-frame";
import { RequestAccess } from "../../../shell/share/request-access";
import { accessRequestProps } from "../../../shell/share/request-props";
import { resolveItemOwner } from "../../drive/lib/client/ownership";
import { foreignSecondaryFetch } from "../../drive/lib/preview/foreign";
import { forgetPictures } from "../lib/data/pictures";
import { mayOpenDeck } from "../lib/deck-link";
import { rememberSharedDeck } from "../state/shared-decks";
import { useSlides } from "../state/slides-context";
import { DeckEditor } from "./deck-editor";
import { SharedDeckContext } from "./slide-picture";

function Page({
  title,
  body,
  onBack,
  children,
}: {
  title: string;
  body: string;
  onBack: () => void;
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

/** The most addresses asked to find out whose presentation this is. */
const OWNER_READS = 12;
/** The name a presentation's pod gives its owner, if any. The pod can claim any name it likes. */
function useOwner(url: string, ask: boolean): string | undefined {
  const { session } = useSlides();
  const [owner, setOwner] = useState<{ url: string; label: string }>();
  useEffect(() => {
    if (!ask) return;
    let live = true;
    let reads = 0;
    const read = foreignSecondaryFetch({ storageUrl: session.storageUrl }, url);
    void resolveItemOwner(url, {
      storageUrl: session.storageUrl,
      webId: session.webId,
      fetch: async (input, init) => {
        if (++reads > OWNER_READS) throw new Error("Too many addresses");
        return read(input, init);
      },
    }).then(
      (found) => live && found && setOwner({ url, label: found.label }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [url, session, ask]);
  return owner?.url === url && owner.label !== new URL(url).host ? owner.label : undefined;
}
export function OpenDeck({
  url,
  onBack,
  onOpen,
}: {
  url: string;
  onBack: () => void;
  onOpen: (url: string) => void;
}) {
  const { store, repository, session, decks, refused, sharedKey, device } = useSlides();
  const item = decks.find((entry) => entry.url === url);
  const foreign = !repository.isOwn(url);
  const allowedAddress = mayOpenDeck(session, url);
  const [attempt, setAttempt] = useState(0);
  /** Whether the reader agreed to open this address with their account. */
  const [consented, setConsented] = useState(false);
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
        // Without word from the pod, only a reader who agreed to be known there gets to try an
        // edit. If the pod then refuses to save it, the editor says so and keeps it.
        store.adopt(
          foreign && opened.canWrite === undefined ? { ...opened, canWrite: consented } : opened,
        );
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailure(error);
      },
    );
    return () => controller.abort();
  }, [url, attempt, consented, repository, store, foreign, allowedAddress]);
  const agreed = () => {
    setAsking(false);
    setConsented(true);
    setAttempt((count) => count + 1);
  };
  const owner = useOwner(url, allowedAddress);
  const name = item?.deck.name;
  useEffect(() => {
    if (!foreign || name === undefined) return;
    rememberSharedDeck(device, sharedKey, {
      url,
      name,
      ...(owner ? { owner } : {}),
      opened: Date.now(),
    });
  }, [foreign, name, owner, url, sharedKey, device]);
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
  if (!item) {
    if (failure === undefined) return <Opening />;
    const grant = sharedLinkGrant(session, url, failure);
    if (grant)
      return (
        <Page
          title="This presentation is private"
          body="If it was shared with you, open it with your account."
          onBack={onBack}
        >
          <OpenSharedLink grant={grant} addresses={[url]} kind="presentation" onGranted={agreed} />
        </Page>
      );
    const code = status(failure);
    if (code === 401 || code === 403)
      return (
        <Page
          title="You don't have access to this presentation"
          body="Ask the person who sent the link to share it with your account."
          onBack={onBack}
        >
          {request.caps.accessRequests && <RequestAccess {...request} />}
        </Page>
      );
    if (code === 404 || code === 410)
      return (
        <Page
          title="This presentation isn't here any more"
          body="It may have been moved or deleted."
          onBack={onBack}
        />
      );
    if (failure instanceof InvalidDeckError)
      return (
        <Page
          title="This isn't a presentation"
          body="The link leads to a file that Slides can't open."
          onBack={onBack}
        />
      );
    return (
      <Page
        title="Couldn't open this presentation"
        body="Check your connection, then try again."
        onBack={onBack}
      >
        <Button onClick={() => setAttempt((count) => count + 1)}>Try again</Button>
      </Page>
    );
  }
  const readOnly = item.canWrite === false;
  const grant = foreign && session.mode === "solid" ? session.grantResource : undefined;
  const turnedAway = refused.includes(url);
  const parked = store.parkedDraft(url);
  const notice = foreign && (
    <div className="sld-shared-notice">
      <p>
        <strong>{owner ?? new URL(url).host}</strong>
        {owner && ` (${new URL(url).host})`} shared this presentation.{" "}
        {turnedAway
          ? "Your changes can't be saved to it any more. They are kept on this device."
          : readOnly
            ? "You can view and present it."
            : "Your changes are saved to their copy."}
      </p>
      {turnedAway && (
        <Button
          size="sm"
          onClick={() => {
            const copy = store.keepRefused(url);
            if (copy) onOpen(copy);
          }}
        >
          Keep my changes as a copy
        </Button>
      )}
      {readOnly && parked && (
        <Button
          size="sm"
          onClick={() => {
            const copy = store.keepParked(url);
            if (copy) onOpen(copy);
          }}
        >
          Keep my earlier changes as a copy
        </Button>
      )}
      {readOnly && grant && !asking && !consented && (
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          Can you edit this? Open it with your account
        </Button>
      )}
      {asking && grant && (
        <OpenSharedLink grant={grant} addresses={[url]} kind="presentation" onGranted={agreed} />
      )}
      {hidden.length > 0 && grant && (
        <OpenSharedLink
          grant={grant}
          addresses={hidden}
          kind={hidden.length === 1 ? "picture" : "pictures"}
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
