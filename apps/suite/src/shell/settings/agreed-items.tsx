// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useRef, useState, useSyncExternalStore } from "react";
import { formatDay } from "@/lib/dates";
import {
  type Agreement,
  onAgreementsChange,
  readAgreements,
  withdrawAgreement,
} from "@/lib/other-pods/agreements";
import type { SuiteAccount } from "../session/types";

const NONE: readonly Agreement[] = [];

/** The items in other people's pods that this account opens without being asked, to take back. */
export function AgreedItems({
  account,
}: {
  account: Pick<SuiteAccount, "webId" | "storageUrl" | "kind">;
}) {
  const items = useSyncExternalStore(
    onAgreementsChange,
    () => readAgreements(account),
    () => NONE,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState("");
  // Only a Solid account can be asked; the demo and the extension have nothing to list.
  if (!items.length && !message && account.kind !== "solid") return null;
  return (
    <section aria-labelledby="settings-agreed">
      <h2 id="settings-agreed" ref={heading} tabIndex={-1}>
        Items you open with your account
      </h2>
      {items.length ? (
        <>
          <p>
            These are in other people's storage. You agreed to open them with your account, and this
            device remembers it until you sign out.
          </p>
          <ul className="settings-account-list">
            {items.map(({ url, kind, name = `Untitled ${kind}`, agreed }) => {
              const { host } = new URL(url);
              return (
                <li key={url}>
                  <span>
                    {name} · {kind} at {host} · agreed {formatDay(new Date(agreed))}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Ask again before opening ${name} at ${host}`}
                    onClick={() => {
                      withdrawAgreement(account, url);
                      setMessage(`You'll be asked before ${name} opens with your account.`);
                      heading.current?.focus();
                    }}
                  >
                    Ask again
                  </Button>
                </li>
              );
            })}
          </ul>
          <p>Asking again doesn't change who can open the item. Its owner decides that.</p>
        </>
      ) : (
        <p>None. When you open someone else's private item with your account, it is listed here.</p>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
