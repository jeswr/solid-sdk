// AUTHORED-BY Claude Opus 5.6
"use client";
import { sharedAccountKey } from "@jeswr/suite-sdk/shared";
import { Button, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import { canHaveInbox, onInboxChange } from "./inbox-change";
import { sharedInboxStore } from "./inbox-store";
import "./shared.css";

const setup = () => import("./inbox-setup");
/** Said as it is when the setup says what is wrong, not when its code couldn't be loaded. */
const problemOf = (error: unknown) =>
  error instanceof Error && error.name === "InboxSetupError"
    ? error.message
    : "That didn't work. Try again.";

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

/** The section goes away with the button in it: the keyboard carries on from what is around it. */
const focusAround = (section: HTMLElement | null) =>
  section?.parentElement?.closest<HTMLElement>('[tabindex="-1"], main')?.focus();

type Known = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["inboxState"]>> | "failed";
const STATE: Record<Exclude<Known, "off">, string> = {
  on: "People's apps can leave you a notice when they share something, ask you for access or answer you. Only you can read them. While this is off, requests that are waiting aren't shown.",
  other:
    "Another app set up an inbox for you, in a way of its own, so it can only be changed there.",
  failed: "Couldn't check whether notices are on.",
};
/** The same choice in Settings, where it can also be turned off. */
export function InboxSetting({ session }: { session: PodSession }) {
  const [known, setKnown] = useState<Known>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const section = useRef<HTMLElement>(null);
  const possible = canHaveInbox(session);
  const check = useCallback(async () => {
    const found = await setup()
      .then(({ inboxState }) => inboxState(session))
      .catch(() => "failed" as const);
    setKnown(found);
    return found;
  }, [session]);
  useEffect(() => {
    if (!possible) return;
    void check();
    return onInboxChange(() => void check());
  }, [possible, check]);
  if (!possible || !known) return null;
  if (known === "off") return <InboxOffer session={session} />;
  // `aria-disabled` while busy: a disabled button would lose the keyboard's place.
  const press = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await action();
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section ref={section} aria-labelledby="inbox-setting">
      <h2 id="inbox-setting">Notices from other people</h2>
      <p>{STATE[known]}</p>
      {known === "on" ? (
        <Button
          className="justify-self-start"
          variant="outline"
          aria-disabled={busy}
          onClick={() =>
            void press(async () => {
              await (await setup()).turnOffInbox(session);
              focusAround(section.current);
              toast.success("People's apps can no longer leave you notices");
            })
          }
        >
          {busy ? "Turning off…" : "Turn off notices"}
        </Button>
      ) : null}
      {known === "failed" ? (
        <Button
          className="justify-self-start"
          variant="outline"
          aria-disabled={busy}
          onClick={() =>
            void press(async () => {
              if ((await check()) !== "failed") focusAround(section.current);
            })
          }
        >
          Try again
        </Button>
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  );
}

/** Asks, in one press, whether other people may leave notices. Shown only while they can't. */
export function InboxOffer({
  session,
  title = "Hear when something is shared with you",
  onDismiss,
}: {
  session: PodSession;
  title?: string;
  onDismiss?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const section = useRef<HTMLElement>(null);
  const turnOn = async () => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await (await setup()).setUpInbox(session);
      focusAround(section.current);
      toast.success("People can now tell you when they share something");
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section ref={section} className="shared-offer" aria-labelledby="shared-offer-title">
      <h2 id="shared-offer-title">{title}</h2>
      <p>
        Let other people's apps leave you a notice, also when they ask you for access or answer you.
        It makes an inbox in your storage that anyone can add to and only you can read. You can turn
        it off in Settings.
      </p>
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="shared-offer-actions">
        <Button size="sm" aria-disabled={busy} onClick={() => void turnOn()}>
          {busy ? "Turning on…" : "Turn on notices"}
        </Button>
        {onDismiss ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              focusAround(section.current);
              onDismiss();
            }}
          >
            Not now
          </Button>
        ) : null}
      </div>
    </section>
  );
}
