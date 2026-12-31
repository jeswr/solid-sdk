// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppFrame } from "@/shell/app-frame";
import { AppSession } from "@/shell/app-session";
import { useAppSearchItems } from "@/shell/search/search-context";
import { type MailClient, SEARCHED_MESSAGES, type ThreadRow } from "../lib/client";
import { MailProvider, useMail } from "../state/mail-context";
import { OFFLINE_DAYS } from "../state/offline-mail";
import { useFreshContacts } from "../state/people";
import { useSearchFocus } from "../state/search-focus";
import { searchItems } from "../state/search-items";
import { SignatureContext, useSignature } from "../state/signature";
import { MailSidebar } from "./sidebar";
import { ComposeKey } from "./thread-shortcuts";

/**
 * Lets the header's box list matching conversations while someone types. The folder counts have
 * read all of the account's mail by then, so this asks the storage for next to nothing.
 */
function HeaderSearch() {
  const { client, session, account, patches } = useMail();
  const { webId } = session;
  const [found, setFound] = useState<{
    client: MailClient;
    account: string;
    accounts: number;
    rows: ThreadRow[];
  }>();
  const asked = useRef(0);
  const read = useCallback(() => {
    const request = ++asked.current;
    void Promise.all([client.search(account, "", SEARCHED_MESSAGES), client.accounts()]).then(
      ([rows, { length }]) =>
        asked.current === request && setFound({ client, account, accounts: length, rows }),
      // The box still searches when Enter is pressed.
      () => undefined,
    );
    return true;
  }, [client, account]);
  useSearchFocus(read);
  useEffect(
    () => () => {
      asked.current++;
    },
    [],
  );
  const items = useMemo(() => {
    if (found?.client !== client || found.account !== account) return undefined;
    // What was just moved away or deleted, while that is being saved.
    const gone = new Set(
      patches.flatMap(({ thread, fields: { place, deleted } }) =>
        deleted || place === "trash" || place === "spam" ? [thread] : [],
      ),
    );
    return searchItems(
      found.rows.filter(({ iri }) => !gone.has(iri)),
      { origin: window.location.origin, owner: webId },
    );
  }, [found, client, account, patches, webId]);
  // With several accounts the others' mail is found through the storage.
  useAppSearchItems(webId, "mail", items, found?.accounts !== 1);
  return null;
}
function MailChrome({ children }: { children: ReactNode }) {
  useFreshContacts();
  const { patches, offlineCopy, client, session, account, accountReady } = useMail();
  const signature = useSignature(client, session, account, accountReady);
  const pathname = usePathname();
  const searching = pathname === "/mail/search";
  const query = useSearchParams().get("q") ?? "";
  const saving = patches.some((patch) => patch.confirmedAt === undefined);
  return (
    <AppFrame
      app="mail"
      sidebar={<MailSidebar />}
      search={{
        placeholder: "Search mail",
        action: "/mail/search",
        scopeLabel: "in Mail",
        query: searching ? query : "",
        suggest: true,
      }}
      actions={
        <span className="mail-muted" role="status" aria-label="Mail save status" aria-live="polite">
          {saving ? "Saving…" : ""}
        </span>
      }
    >
      <HeaderSearch />
      <ComposeKey />
      {offlineCopy && (
        <p className="mail-offline-notice" role="status">
          You're offline. This is mail from the last {OFFLINE_DAYS} days that is saved on this
          device. You can read it; changes can be made when you're back online.
        </p>
      )}
      {pathname !== "/mail/settings" &&
        (signature.conflict !== undefined || (signature.error && signature.editor.pendingSave)) && (
          <p role="status" className="mail-offline-notice">
            {signature.conflict !== undefined ? "Your signatures differ." : signature.error}{" "}
            <Link href="/mail/settings">Check your signature</Link>
          </p>
        )}
      <SignatureContext.Provider value={signature.editor}>{children}</SignatureContext.Provider>
    </AppFrame>
  );
}
export function MailApp({ children }: { children: ReactNode }) {
  return (
    <AppSession name="Mail" className="mail-boot" retry suspense>
      {(session) => (
        <MailProvider session={session}>
          <MailChrome>{children}</MailChrome>
        </MailProvider>
      )}
    </AppSession>
  );
}
