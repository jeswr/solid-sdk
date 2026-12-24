// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { decodeRef } from "@/lib/refs";
import { usePageRouteParams } from "@/lib/route-params";
import { AppHeading } from "@/shell/app-frame";
import { folderIriFromKey } from "../lib/client";
import { useFolders, useMail, useMailSearch, useThreads } from "../state/mail-context";
import { MailAsync, MailEmptyState, MissingFolder } from "./async";
import { ComposeButton } from "./compose-button";
import { NoMail, ThreadList } from "./thread-list";
import { ThreadView } from "./thread-view";

function selectedThread(ref: string | null) {
  try {
    return ref ? decodeRef(ref) : null;
  } catch {
    return null;
  }
}
function FolderContent({ folderKey }: { folderKey: string }) {
  const folders = useFolders();
  const threads = useThreads(folderKey);
  const params = useSearchParams();
  const selected = selectedThread(params.get("t"));
  return (
    <MailAsync state={folders}>
      {(data) => {
        const folder = data.find((f) => f.key === folderKey);
        if (!folder) return <MissingFolder />;
        return (
          <div className="mail-page">
            <AppHeading className="mail-page-title" tabIndex={-1}>
              {folder.title}
            </AppHeading>
            <div className="mail-split" data-reading={!!selected}>
              <div className="mail-list-panel">
                <MailAsync state={threads}>
                  {(page) =>
                    page.items.length ? (
                      <ThreadList
                        rows={page.items}
                        title={folder.title}
                        folder={folderKey}
                        next={page.next}
                        loadMore={threads.loadMore}
                        refresh={threads.retry}
                      />
                    ) : (
                      <NoMail title={folder.title} inbox={folderKey === "inbox"} />
                    )
                  }
                </MailAsync>
              </div>
              <div className="mail-reading-panel">
                {selected ? (
                  <ThreadView
                    key={selected}
                    headingLevel={2}
                    iri={selected}
                    folder={folderKey}
                    back={`/mail/${encodeURIComponent(folderKey)}`}
                  />
                ) : (
                  <MailEmptyState
                    title="Choose a conversation"
                    body="Open one from the list to read it here."
                  />
                )}
              </div>
            </div>
            <ComposeButton />
          </div>
        );
      }}
    </MailAsync>
  );
}
/** Reads the folder on the client so the native export's placeholder page works too. */
export function FolderRoute() {
  const params = usePageRouteParams<{ folder: string }>("/mail/[folder]");
  if (!params) return <LoadingSkeleton preset="list" />;
  return <FolderPage folderKey={params.folder} />;
}
/** Reads the thread ref on the client so the native export's placeholder page works too. */
export function ThreadRoute() {
  const params = usePageRouteParams<{ ref: string }>("/mail/t/[ref]");
  if (!params) return <LoadingSkeleton preset="list" />;
  return <ThreadPage reference={params.ref} />;
}
export function FolderPage({ folderKey }: { folderKey: string }) {
  const { client, account } = useMail();
  try {
    folderIriFromKey(client.root(account), folderKey);
  } catch {
    return <MissingFolder />;
  }
  return <FolderContent key={`${account}:${folderKey}`} folderKey={folderKey} />;
}
export function SearchPage() {
  const params = useSearchParams();
  const query = params.get("q") ?? "";
  const state = useMailSearch(query);
  const selected = selectedThread(params.get("t"));
  return (
    <div className="mail-page">
      <AppHeading className="mail-page-title" tabIndex={-1}>
        Search mail
      </AppHeading>
      <p className="mail-muted">
        Results for “{query}”. Searches the newest 5,000 messages in this account.
      </p>
      <div className="mail-split" data-reading={!!selected}>
        <div className="mail-list-panel">
          <MailAsync state={state}>
            {(rows) =>
              rows.length ? (
                <ThreadList title="Search" rows={rows} refresh={state.retry} />
              ) : (
                <MailEmptyState
                  title={`No results for ‘${query}’`}
                  body="Try another search or clear your filters."
                  primaryAction={<Link href="/mail/inbox">Go to Inbox</Link>}
                />
              )
            }
          </MailAsync>
        </div>
        <div className="mail-reading-panel">
          {selected && (
            <ThreadView
              key={selected}
              iri={selected}
              headingLevel={2}
              back={`/mail/search?q=${encodeURIComponent(query)}`}
            />
          )}
        </div>
      </div>
    </div>
  );
}
export function ThreadPage({ reference }: { reference: string }) {
  const params = useSearchParams();
  const iri = selectedThread(reference);
  const requestedBack = params.get("back");
  const back =
    requestedBack?.startsWith("/mail/") && !requestedBack.includes("\\")
      ? requestedBack
      : "/mail/inbox";
  return (
    <div className="mail-page">
      {iri ? (
        <ThreadView key={iri} iri={iri} back={back} folder={/^\/mail\/([^/?#]+)/.exec(back)?.[1]} />
      ) : (
        <>
          <AppHeading>This conversation doesn't exist</AppHeading>
          <ErrorState error="not-found" actions={{ goToParent: "/mail/inbox" }}>
            <Link href="/mail/inbox">Go to Inbox</Link>
          </ErrorState>
        </>
      )}
    </div>
  );
}
