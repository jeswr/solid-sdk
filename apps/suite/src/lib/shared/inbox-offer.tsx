// AUTHORED-BY Claude Opus 5.6
"use client";
import { sharedAccountKey } from "@jeswr/suite-sdk/shared";
import { Button, toast } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import { canHaveInbox, type InboxSetupError, setUpInbox, turnOffInbox } from "./inbox-setup";
import { sharedInboxStore } from "./inbox-store";
import "./shared.css";

/** Whether this account has no inbox yet and could have one. Undefined until its storage answers. */
export function useInboxMissing(session: PodSession | undefined): boolean | undefined {
  const [missing, setMissing] = useState<{ session: PodSession; value: boolean }>();
  useEffect(() => {
    if (!session || !canHaveInbox(session)) return;
    const store = sharedInboxStore(session);
    const settle = () => {
      const read = store.getSnapshot();
      if (read) setMissing({ session, value: read.status === "none" });
    };
    settle();
    return store.subscribe(settle);
  }, [session]);
  return missing && missing.session === session ? missing.value : undefined;
}

const DISMISSED = "suite.shared.inbox-offer";
/** The offer where people did not come looking for it: "Not now" there is kept on this device. */
export function InboxOfferOnce({ session }: { session: PodSession }) {
  const missing = useInboxMissing(session);
  const key = sharedAccountKey(session.webId, DISMISSED);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(key) !== null;
    } catch {
      return false;
    }
  });
  if (!missing || dismissed) return null;
  return (
    <InboxOffer
      session={session}
      onDismiss={() => {
        setDismissed(true);
        try {
          localStorage.setItem(key, "1");
        } catch {
          /* It is offered again next time. */
        }
      }}
    />
  );
}

/** The same choice in Settings, where it can also be turned off. */
export function InboxSetting({ session }: { session: PodSession }) {
  const missing = useInboxMissing(session);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (missing === undefined) return null;
  if (missing) return <InboxOffer session={session} />;
  return (
    <section aria-labelledby="inbox-setting">
      <h2 id="inbox-setting">Notices from other people</h2>
      <p>People's apps can leave you a notice when they share something. Only you can read them.</p>
      <Button
        className="justify-self-start"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setProblem("");
          try {
            await turnOffInbox(session);
          } catch (error) {
            setProblem((error as InboxSetupError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Turning off…" : "Turn off notices"}
      </Button>
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  );
}

/** Asks, in one press, whether other people may leave notices. Shown only while they can't. */
export function InboxOffer({
  session,
  onDismiss,
}: {
  session: PodSession;
  onDismiss?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const turnOn = async () => {
    setBusy(true);
    setProblem("");
    try {
      await setUpInbox(session);
      toast.success("People can now tell you when they share something");
    } catch (error) {
      setProblem((error as InboxSetupError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="shared-offer" aria-labelledby="shared-offer-title">
      <h2 id="shared-offer-title">Hear when something is shared with you</h2>
      <p>
        Let other people's apps leave you a notice. It makes an inbox in your storage that anyone
        can add to and only you can read. You can turn it off in Settings.
      </p>
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="shared-offer-actions">
        <Button size="sm" disabled={busy} onClick={() => void turnOn()}>
          {busy ? "Turning on…" : "Turn on notices"}
        </Button>
        {onDismiss ? (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
        ) : null}
      </div>
    </section>
  );
}
