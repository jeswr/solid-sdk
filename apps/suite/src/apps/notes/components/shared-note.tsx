// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import type { PodSession } from "@/lib/session/pod-session";
import type { SessionResourceGrant } from "@/shell/session/types";
import { AskForAccess } from "@/shell/share/ask-for-access";
import { plainFileHref } from "../../drive/lib/files/urls";
import { noteViewExtensions } from "../editor/recordings";
import { syncBody } from "../editor/sync-body";
import { notesMediaContainer, patientImageFetch, sharedImageFetch } from "../lib/images";
import { noteVersion, noticesFetch, sameVersion } from "../lib/live-note";
import type { StoredNote } from "../lib/model/store";
import { rememberNote } from "../lib/opened-notes";
import {
  NotANoteError,
  NoteLinkError,
  noteLink,
  PrivateNoteError,
  readSharedNote,
} from "../lib/shared-note";
import { goneFrom, type NoteGone, useLiveNote } from "../state/use-live-note";
import type { NoteArrival } from "../state/use-note-draft";
import { closedTo, KeptWords } from "./kept-words";
import { NoteNews } from "./note-news";
import { SharedNoteEditor } from "./shared-note-editor";

/** What a note opened only to read shows when somebody changes it. */
function useBodyNews(note: StoredNote, editor: Editor | null) {
  const shown = useRef(note);
  const [arrival, setArrival] = useState<NoteArrival>({ count: 0 });
  useEffect(() => {
    if (!editor || shown.current === note) return;
    const before = shown.current;
    shown.current = note;
    if (before.title === note.title && before.body === note.body) return;
    syncBody(editor, note.body);
    const newest = note.revisions[0];
    const known = before.revisions.some((revision) => revision.id === newest?.id);
    setArrival(({ count }) => ({ count: count + 1, by: known ? undefined : newest?.attributedTo }));
  }, [note, editor]);
  return arrival;
}
const anonymous: typeof fetch = (input, init) =>
  fetch(input, { ...init, credentials: "omit", redirect: "error" });
const anonymousImages = patientImageFetch(anonymous);
function SharedBody({
  note,
  ownerRoot,
  images = anonymousImages,
  session,
  children,
}: {
  note: StoredNote;
  ownerRoot: string;
  /** Reads the note's pictures. */
  images?: typeof fetch;
  session?: PodSession | undefined;
  children?: ReactNode;
}) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: noteViewExtensions(images, ownerRoot),
    content: note.body,
    editable: false,
    editorProps: { attributes: { "aria-label": "Note body", "aria-readonly": "true" } },
  });
  const arrival = useBodyNews(note, editor);
  return (
    <article className="notes-shared-view">
      <h1 dir="auto">{note.title || "Untitled note"}</h1>
      <p role="status">View only</p>
      <NoteNews arrival={arrival} session={session} />
      <EditorContent editor={editor} />
      {children}
      <Link href="/notes">Open your Notes</Link>
    </article>
  );
}
interface SharedNoteProps {
  reference: string;
  podRoot: string;
  /** The account's fetch and grant, when it can open private notes shared from another pod. */
  account?: {
    id: string;
    fetch: typeof fetch;
    grant: (url: string) => Promise<SessionResourceGrant>;
    session: PodSession;
  };
}
export function SharedNote(props: SharedNoteProps) {
  return <SharedNoteView key={JSON.stringify([props.account?.id, props.reference])} {...props} />;
}
function SharedNoteView({ reference, podRoot, account }: SharedNoteProps) {
  const [granted, setGranted] = useState<{ fetch: typeof fetch; handle: SessionResourceGrant }>();
  const grant = granted?.fetch === account?.fetch ? granted : undefined;
  const [state, setState] = useState<{
    grant: typeof grant;
    result: Awaited<ReturnType<typeof readSharedNote>> | { error: Error };
  }>();
  const webId = account?.session.webId;
  useEffect(() => {
    let alive = true;
    void readSharedNote(reference, podRoot, undefined, grant?.fetch).then(
      (result) => {
        if (!alive) return;
        setState({ grant, result });
        if (webId) rememberNote(webId, result.note.url, result.note.title);
      },
      (error: Error) => {
        // Any failed account read (denied, missing, unreadable, network) ends the grant rather
        // than leaving it live; the reader can consent again from the prompt.
        grant?.handle.revoke();
        if (alive) setState({ grant, result: { error } });
      },
    );
    return () => {
      alive = false;
    };
  }, [reference, podRoot, grant, webId]);
  const http = grant?.fetch ?? anonymous;
  const url = noteLink(reference, podRoot).url;
  const shown =
    state && state.grant === grant && !("error" in state.result) ? state.result : undefined;
  const editing = !!account && !!grant && !!shown && !shown.note.readOnly;
  /** What a look found, unless the reader has opened the note another way meanwhile. */
  const settle = useCallback(
    (result: NonNullable<typeof state>["result"]) =>
      setState((current) => (current?.grant === grant ? { grant, result } : current)),
    [grant],
  );
  /** The note can't be read any more; asking again starts from the link. */
  const lose = useCallback(
    (why: NoteGone) => {
      grant?.handle.revoke();
      const error =
        why === "missing"
          ? new NoteLinkError("Its owner moved or deleted this note.")
          : new PrivateNoteError(grant ? "denied" : "private");
      settle({ error });
    },
    [grant, settle],
  );
  // A note opened to read follows its writers too. An editor looks for itself.
  useLiveNote({
    url,
    enabled: !!shown && !editing,
    notices: noticesFetch(url, podRoot, http),
    look: async (signal) => {
      const { note } = shown as NonNullable<typeof shown>;
      const at = await noteVersion(url, http, signal);
      const why = at.status === 401 && !grant ? "denied" : goneFrom(at);
      if (why) {
        lose(why);
        return false;
      }
      const mayWrite = !!grant && at.write === true && note.location !== "trashed";
      if (at.etag !== null && at.etag === note.etag && !mayWrite) return false;
      const result = await readSharedNote(reference, podRoot, undefined, grant?.fetch);
      if (signal.aborted || (sameVersion(result.note, note) && !mayWrite)) return false;
      settle(result);
      return true;
    },
  });
  if (!state || state.grant !== grant) return <p role="status">Opening shared note…</p>;
  const link = noteLink(reference, podRoot);
  // The pictures of a note are files of their own, which its owner shares along with it.
  const pictures = notesMediaContainer(link.ownerRoot);
  const consent = account && (
    <OpenWithAccount
      url={[link.url, pictures]}
      kind="note"
      open={async () => {
        const text = await account.grant(link.url);
        // Without its pictures the note is still worth opening.
        const media = await account.grant(pictures).catch(() => undefined);
        const revoke = () => {
          text.revoke();
          media?.revoke();
        };
        setGranted({ fetch: account.fetch, handle: { revoke } });
      }}
    />
  );
  const session = account?.session;
  // This person's own words may still wait for a note they can't write in, or open, any more.
  const waiting = (closed: boolean) =>
    session && <KeptWords session={session} url={url} closed={closed} />;
  if ("error" in state.result) {
    const { error } = state.result;
    return (
      <>
        <div role="alert">
          <p>
            {error instanceof PrivateNoteError
              ? error.reason === "private"
                ? "This note is private. You don't have access as a visitor."
                : "You don't have access to this note. Ask its owner to share it with you."
              : error.message}
          </p>
          {error instanceof PrivateNoteError && error.reason === "private" && consent}
          {error instanceof PrivateNoteError && error.reason === "denied" && (
            <AskForAccess session={session} url={noteLink(reference, podRoot).url} />
          )}
          {error instanceof NotANoteError && (
            <Link href={plainFileHref(noteLink(reference, podRoot).url)}>Open in Drive</Link>
          )}
        </div>
        {waiting(closedTo(error))}
      </>
    );
  }
  // With the account the owner's rules decide. A server that doesn't say who may write is asked
  // by the first save, which turns the note view-only when it is refused.
  const images =
    grant && patientImageFetch(sharedImageFetch(link.ownerRoot, grant.fetch, anonymous));
  if (editing)
    return (
      <SharedNoteEditor {...state.result} session={account.session} images={images} onGone={lose} />
    );
  // Anyone may read this note, but its owner may let this account change it.
  return (
    <SharedBody
      key={String(!!grant)}
      {...state.result}
      session={account?.session}
      {...(images ? { images } : {})}
    >
      {waiting(!!grant)}
      {!grant && consent && (
        <details>
          <summary>Were you asked to change this note?</summary>
          {consent}
        </details>
      )}
    </SharedBody>
  );
}
