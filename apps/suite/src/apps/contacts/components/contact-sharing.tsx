// AUTHORED-BY GPT-6.3 Astra
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button } from "@jeswr/suite-ui";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/types";
import type { DirectShares } from "../state/shared-items";

const DENIED = "You don't have access to some sharing details.";
const FAILED = "Couldn't check what you share.";

function SharedItems({
  session,
  webId,
  retry,
}: {
  session: PodSession;
  webId: string;
  retry(): void;
}) {
  const [result, setResult] = useState<DirectShares | string>();
  useEffect(() => {
    setResult(undefined);
    const check = new AbortController();
    const { signal } = check;
    const current = () => !signal.aborted && session.active?.() !== false;
    const timer = setTimeout(() => {
      check.abort();
      setResult(FAILED);
    }, 15000);
    void import("../state/shared-items")
      .then(({ sharedItems }) => sharedItems(session, webId, signal))
      .then(
        (shares) => {
          if (current()) setResult(shares);
        },
        (error) => {
          if (current()) setResult(classifyError(error) === "forbidden" ? DENIED : FAILED);
        },
      )
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      check.abort();
    };
  }, [session, webId]);
  return (
    <div className="con-shared-items">
      <div role="status">
        {!result ? (
          <p>Checking what you share…</p>
        ) : typeof result === "string" ? (
          <p>{result}</p>
        ) : (
          <>
            {result.items.length > 0 ? (
              <ul>
                {result.items.map(({ key, name, access }) => (
                  <li key={key}>
                    <span>{name}</span>
                    <span className="con-point-meta">{access}</span>
                  </li>
                ))}
              </ul>
            ) : !result.partial ? (
              <p>No items found for this account.</p>
            ) : null}
            {result.forbidden && <p>{DENIED}</p>}
            {result.partial ? (
              <p>We couldn't check everything. See Permissions for a full check.</p>
            ) : result.more ? (
              <p>See the rest in Permissions.</p>
            ) : null}
            <p className="con-point-meta">This leaves out public links and groups.</p>
          </>
        )}
      </div>
      {(typeof result === "string" || result?.forbidden) && (
        <Button variant="outline" size="sm" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Looking in the address book alone never starts a check of the person's storage. */
export function ContactSharing({
  session,
  name,
  webId,
}: {
  session: PodSession;
  name: string;
  webId: string;
}) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <section className="con-sharing" aria-label="Sharing">
      <Link href={`/permissions/a/${encodeRef(webId)}`} prefetch={false}>
        <ShieldCheck size={18} aria-hidden="true" />
        <span>
          <span className="con-point-text">What you share with {name}</span>
          <span className="con-point-meta">Manage in Permissions</span>
        </span>
      </Link>
      <div className="con-sharing-check">
        <Button
          ref={toggle}
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide shared items" : "Show shared items"}
        </Button>
        <div id={id} hidden={!open}>
          {open && (
            <SharedItems
              key={attempt}
              session={session}
              webId={webId}
              retry={() => {
                toggle.current?.focus();
                setAttempt((previous) => previous + 1);
              }}
            />
          )}
        </div>
      </div>
    </section>
  );
}
