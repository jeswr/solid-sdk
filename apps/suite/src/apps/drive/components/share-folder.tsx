// AUTHORED-BY Codex GPT-6
"use client";

import { Button, Checkbox } from "@jeswr/suite-ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { bounded, SAVE_RELOAD_TIMEOUT_MS } from "../../../shell/share/bounded";
import type { DriveClient } from "../lib/client/client";
import {
  audienceChange,
  audienceName,
  changeKey,
  type DocumentChange,
} from "../lib/documents/audience";
import type { FolderDocument } from "../lib/documents/document-access";
import { appName } from "../lib/documents/documents";
import {
  applyToDocuments,
  checkAudienceDocuments,
  folderDocuments,
  linkChange,
  personChange,
  sharingSession,
  stillChosen,
} from "../lib/documents/folder-sharing";
import { changeGroupAccess } from "../lib/documents/group-access";
import {
  applySharing,
  loadSharing,
  SharingIncompleteError,
  SharingRefreshError,
  type SharingSnapshot,
} from "../lib/sharing/adapter";
import { DriveShareError, type DriveSharingAdapterOptions } from "../lib/sharing/share-adapter";
import {
  type FolderReport,
  pendingReport,
  rememberReport,
  reportsFor,
} from "../state/folder-retries";
import { DriveShareDialog, type DriveShareDialogProps } from "./drive-share";

export function DocumentNames({ documents }: { documents: readonly FolderDocument[] }) {
  return (
    <ul className="max-h-28 overflow-auto pl-6 text-sm [overflow-wrap:anywhere]">
      {documents.map(({ name, app, url }) => (
        <li key={url} title={url}>
          <bdi>{name}</bdi> · {appName(app)}
        </li>
      ))}
    </ul>
  );
}

export function DocumentScope({ documents }: { documents: readonly FolderDocument[] }) {
  return (
    <p className="text-sm text-muted-foreground">
      Changes apply everywhere, even if a document is in several folders.
      {documents.some(({ app }) => app === "docs") &&
        " People can see earlier versions in Docs, including deleted text."}
      {documents.some(({ app }) => app === "sheets") &&
        " Spreadsheet access includes previous edits, even deleted content."}
    </p>
  );
}

type List = "loading" | "failed" | FolderDocument[];

type FolderProps = DriveShareDialogProps & { client: DriveClient; session: PodSession };

export function ShareFolder(props: FolderProps) {
  const { session, item } = props;
  // Never display a previous account's document names or apply its selection
  // while the new list is loading, even when the folder address is the same.
  return (
    <FolderSharing
      key={JSON.stringify([session.mode, session.webId, session.storageUrl, item.url])}
      {...props}
    />
  );
}

function FolderSharing(props: FolderProps) {
  const {
    session,
    client,
    item: { url },
  } = props;
  const id = useId();
  const [list, setList] = useState<List>("loading");
  const [checked, setChecked] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [, refresh] = useState(0);
  const reports = reportsFor(session, url);
  // Keep the same adapter, including the dialog's typed message, when the list or choice changes.
  const choice = useRef({ checked, list });
  choice.current = { checked, list };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the retry button starts a fresh read
  useEffect(() => {
    const controller = new AbortController();
    void bounded(
      (signal) => folderDocuments(client, url, signal),
      SAVE_RELOAD_TIMEOUT_MS,
      "Folder documents",
      controller.signal,
    ).then(
      (documents) => {
        if (!controller.signal.aborted) setList(documents);
      },
      () => {
        if (!controller.signal.aborted) setList("failed");
      },
    );
    return () => controller.abort();
  }, [client, url, attempt]);

  const remember = useCallback(
    (batch: FolderReport) => {
      rememberReport(session, url, batch);
      refresh((n) => n + 1);
    },
    [session, url],
  );

  const finish = useCallback(
    async (
      batch: FolderReport,
      signal: AbortSignal,
      folder: SharingSnapshot,
      account: PodSession,
      retry = false,
    ) => {
      const { change, documents } = batch;
      if (!stillChosen(folder, change)) {
        remember({ ...batch, checkFolder: true });
        throw new DriveShareError(
          "conflict",
          "Folder access has changed. Check it before trying again.",
        );
      }
      const { failed, remaining } = await applyToDocuments(
        account,
        client,
        url,
        { documents, change },
        signal,
        undefined,
        { retry },
      );
      signal.throwIfAborted();
      remember({
        change,
        documents: failed,
        remaining: [...new Set([...batch.remaining, ...remaining])],
      });
      if (failed.length)
        throw new SharingIncompleteError(
          folder,
          failed.map((doc) => doc.name),
        );
    },
    [client, url, remember],
  );

  const applyChange = useCallback(
    async (
      account: PodSession,
      change: DocumentChange | undefined,
      signal: AbortSignal,
      save: () => Promise<SharingSnapshot>,
    ) => {
      const { list, checked } = choice.current;
      if (!change || !checked || (Array.isArray(list) && !list.length)) return save();
      if (!Array.isArray(list)) throw new Error("Check which documents to share first.");
      const batch = change.kind
        ? await checkAudienceDocuments(account, client, url, change, list, signal)
        : { documents: list, change, remaining: [] };
      signal.throwIfAborted();
      const uncertain = () => remember({ ...batch, checkFolder: true });
      const settled = pendingReport(session, url, batch);
      signal.addEventListener("abort", uncertain, { once: true });
      try {
        let folder: SharingSnapshot;
        try {
          folder = await save();
        } catch (error) {
          if (error instanceof SharingRefreshError || error instanceof SharingIncompleteError)
            uncertain();
          throw error;
        }
        signal.throwIfAborted();
        // A partial result is a real folder change. The shell reloads that change, sends the
        // folder notice once and leaves the failed documents here for an independent retry.
        await finish(batch, signal, folder, account);
        return folder;
      } finally {
        signal.removeEventListener("abort", uncertain);
        settled();
      }
    },
    [client, finish, remember, session, url],
  );

  const apply = useCallback<NonNullable<DriveSharingAdapterOptions["apply"]>>(
    (transport, snapshot, selection, signal = new AbortController().signal) =>
      applyChange(
        { ...session, fetch: transport.fetch },
        linkChange(snapshot, selection) ?? personChange(snapshot, selection),
        signal,
        () => applySharing(transport, snapshot, selection),
      ),
    [applyChange, session],
  );

  const changeGroup = useCallback<NonNullable<DriveShareDialogProps["changeGroup"]>>(
    async ({ id, name, before, role }, signal, saved) => {
      const account = sharingSession(session, signal);
      const change = audienceChange({ kind: "group", id, name }, before, role);
      await applyChange(account, change, signal, async () => {
        const folder = await changeGroupAccess(account, url, change, signal);
        saved();
        return folder;
      });
    },
    [applyChange, session, url],
  );

  const count = Array.isArray(list) ? list.length : 0;
  const listed = new Map(Array.isArray(list) ? list.map((doc) => [doc.shortcut, doc]) : []);
  const currentTitle = (doc: FolderDocument) => {
    const current = listed.get(doc.shortcut);
    return current?.url === doc.url ? current : doc;
  };
  const scope: DriveShareDialogProps["peopleScope"] =
    !count && Array.isArray(list) && !reports.size
      ? undefined
      : {
          disabled: !Array.isArray(list) && checked,
          publicDocuments: checked ? count : 0,
          render: (busy, retry) => (
            <div className="su-stack text-sm [overflow-wrap:anywhere]">
              {list === "loading" ? (
                <p role="status">Checking documents in this folder…</p>
              ) : list === "failed" ? (
                <div className="su-stack">
                  <p role="alert">
                    Couldn't check all the documents. Changing the folder alone leaves their access
                    as it is.
                  </p>
                  <div>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setList("loading");
                        setChecked(true);
                        setAttempt((n) => n + 1);
                      }}
                    >
                      Check documents again
                    </Button>
                  </div>
                  <label className="flex items-center gap-2 py-2" htmlFor={id}>
                    <Checkbox
                      id={id}
                      disabled={busy}
                      checked={!checked}
                      onCheckedChange={(only) => setChecked(only !== true)}
                    />
                    Change only the folder
                  </label>
                </div>
              ) : (
                count > 0 && (
                  <div className="su-stack su-small-gap">
                    <label className="flex items-center gap-2 py-2" htmlFor={id}>
                      <Checkbox
                        id={id}
                        disabled={busy}
                        checked={checked}
                        onCheckedChange={(value) => setChecked(value === true)}
                      />
                      {count === 1
                        ? "Changes here also apply to the document in it"
                        : `Changes here also apply to the ${count} documents in it`}
                    </label>
                    <DocumentNames documents={list} />
                    {checked && <DocumentScope documents={list} />}
                    <p className="text-muted-foreground">
                      {checked ? (
                        <>
                          <strong>
                            “Anyone with the link” makes{" "}
                            {count === 1 ? "this document" : "these documents"} public too.
                          </strong>{" "}
                          We’ll name documents with different group or link access and leave them
                          unchanged. Removing a group or link keeps individual access.
                        </>
                      ) : (
                        "The documents keep their current access, even if you remove someone here."
                      )}
                    </p>
                  </div>
                )
              )}
              {[...reports.values()].map((batch) => (
                <div key={changeKey(batch.change)} className="su-stack">
                  {batch.documents.length > 0 && (
                    <>
                      <p role="alert">
                        {batch.checkFolder
                          ? "Check the folder’s access first. "
                          : "The folder changed. "}
                        {batch.change.narrowOnly
                          ? batch.change.role
                            ? `${audienceName(batch.change)} may still be able to edit the following documents.`
                            : `${audienceName(batch.change)} may still have access to the following documents.`
                          : `Couldn't confirm sharing these documents with ${audienceName(batch.change)} as ${batch.change.role === "editor" ? "an editor" : "a viewer"}.`}
                      </p>
                      {batch.change.kind === "public" && !batch.change.narrowOnly && (
                        <p>
                          Some parts may already be public. Retrying makes these documents public.
                          Anyone can {batch.change.role === "editor" ? "edit" : "read"} them without
                          signing in.
                        </p>
                      )}
                      {batch.change.kind === "group" && !batch.change.narrowOnly && (
                        <p>The group may already have access to parts of these documents.</p>
                      )}
                      <DocumentNames documents={batch.documents.map(currentTitle)} />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          disabled={busy || !Array.isArray(list)}
                          onClick={() =>
                            retry(async (signal) => {
                              const folder = await loadSharing(session, url);
                              try {
                                await finish(batch, signal, folder, session, true);
                              } catch (error) {
                                if (error instanceof SharingIncompleteError)
                                  throw new DriveShareError("conflict", error.message);
                                throw error;
                              }
                              props.onSaved();
                            })
                          }
                        >
                          Retry documents
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => remember({ ...batch, documents: [] })}
                        >
                          Dismiss reminder
                        </Button>
                      </div>
                      <p className="text-muted-foreground">
                        You can also check sharing in each document. Dismissing this reminder leaves
                        access as it is.
                      </p>
                    </>
                  )}
                  {batch.remaining.map((message) => (
                    <p role="status" key={message}>
                      {message}
                    </p>
                  ))}
                  {!batch.documents.length && batch.remaining.length > 0 && (
                    <div>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => remember({ ...batch, remaining: [] })}
                      >
                        Dismiss notice
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ),
        };
  return (
    <DriveShareDialog {...props} apply={apply} changeGroup={changeGroup} peopleScope={scope} />
  );
}
