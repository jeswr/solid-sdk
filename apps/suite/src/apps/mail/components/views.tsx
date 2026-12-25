// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { decodeRef } from "@/lib/refs";
import { usePageRouteParams } from "@/lib/route-params";
import { AppHeading } from "@/shell/app-frame";
import { folderIriFromKey } from "../lib/client";
import { useFolders, useMail, useMailSearch, useThreads } from "../state/mail-context";
import { MailAsync, MailEmptyState, MissingFolder } from "./async";
import { ComposeButton } from "./compose-button";
import { LabelOptions } from "./label-options";
import { SearchFilters, wordsOf } from "./search-filters";
import { NoMail, ThreadList } from "./thread-list";
import { ThreadView } from "./thread-view";

function selectedThread(ref: string | null) {
  try {
    return ref ? decodeRef(ref) : null;
  } catch {
    return null;
  }
}
function ChooseConversation() {
  return (
    <MailEmptyState title="Choose a conversation" body="Open one from the list to read it here." />
  );
}
function LoadRest({ loadMore }: { loadMore: () => void }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each page that turns out empty
  useEffect(loadMore, []);
  return <LoadingSkeleton preset="list" />;
}
function FolderContent({ folderKey }: { folderKey: string }) {
  const folders = useFolders();
  const threads = useThreads(folderKey);
  const params = useSearchParams();
  const selected = selectedThread(params.get("t"));
  const empty = threads.data?.items.length === 0;
  return (
    <MailAsync state={folders}>
      {(data) => {
        const folder = data.find((f) => f.key === folderKey);
        if (!folder) return <MissingFolder />;
        return (
          <div className="mail-page">
            <div className="mail-page-head">
              <AppHeading className="mail-page-title" tabIndex={-1}>
                {folder.title}
              </AppHeading>
              {!folder.system && <LabelOptions folder={folder} />}
            </div>
            <div className="mail-split" data-reading={!!selected} data-empty={empty && !selected}>
              <div className="mail-list-panel">
                <MailAsync state={threads}>
                  {(page) =>
                    // The rows shown were all moved away, and the folder has more.
                    !page.items.length && page.next != null ? (
                      <LoadRest key={page.next} loadMore={threads.loadMore} />
                    ) : page.items.length ? (
                      <ThreadList
                        rows={page.items}
                        title={folder.title}
                        folder={folderKey}
                        next={page.next}
                        total={page.total}
                        loadMore={threads.loadMore}
                        loadAll={threads.loadAll}
                        refresh={threads.retry}
                      />
                    ) : (
                      <NoMail
                        title={folder.title}
                        inbox={folderKey === "inbox" && data.every((each) => !each.total)}
                      />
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
                  !empty && <ChooseConversation />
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
  const router = useRouter();
  const query = params.get("q") ?? "";
  const state = useMailSearch(query);
  const selected = selectedThread(params.get("t"));
  const asked = query.trim() !== "";
  const found = asked && !!state.data?.length;
  const words = wordsOf(query);
  return (
    <div className="mail-page">
      <AppHeading className="mail-page-title" tabIndex={-1}>
        Search mail
      </AppHeading>
      <p className="mail-muted">
        {words && `Results for “${words}”. `}Searches the newest 5,000 messages in this account.
        Mail in Trash and Spam is left out unless you add in:trash or in:spam.
      </p>
      <SearchFilters
        query={query}
        results={asked ? state.data?.length : 0}
        onChange={(next) =>
          router.replace(`/mail/search?q=${encodeURIComponent(next)}`, { scroll: false })
        }
      />
      <div className="mail-split" data-reading={!!selected} data-empty={!found && !selected}>
        <div className="mail-list-panel">
          {asked ? (
            <MailAsync state={state}>
              {(rows) =>
                rows.length ? (
                  <ThreadList title="Search" rows={rows} refresh={state.retry} />
                ) : (
                  <MailEmptyState
                    title={words ? `No results for ‘${words}’` : "No mail fits these filters"}
                    body={
                      words === query
                        ? "Try other words, or fewer of them."
                        : "Try other words, or clear a filter."
                    }
                    primaryAction={<Link href="/mail/inbox">Go to Inbox</Link>}
                  />
                )
              }
            </MailAsync>
          ) : (
            <MailEmptyState
              title="What are you looking for?"
              body="Search for a word or a name, or choose a filter above."
            />
          )}
        </div>
        <div className="mail-reading-panel">
          {selected ? (
            <ThreadView
              key={selected}
              iri={selected}
              headingLevel={2}
              back={`/mail/search?q=${encodeURIComponent(query)}`}
            />
          ) : (
            found && <ChooseConversation />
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
