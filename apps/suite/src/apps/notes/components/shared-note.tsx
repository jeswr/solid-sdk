// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { EditorContent, useEditor } from "@tiptap/react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import type { PodSession } from "@/lib/session/pod-session";
import type { SessionResourceGrant } from "@/shell/session/types";
import { notesExtensions } from "../editor/extensions";
import { notesMediaContainer, sharedImageFetch } from "../lib/images";
import type { StoredNote } from "../lib/model/store";
import { rememberNote } from "../lib/opened-notes";
import { noteLink, PrivateNoteError, readSharedNote } from "../lib/shared-note";
import { SharedNoteEditor } from "./shared-note-editor";

const anonymous: typeof fetch = (input, init) =>
  fetch(input, { ...init, credentials: "omit", redirect: "error" });
function SharedBody({
  note,
  ownerRoot,
  images = anonymous,
  children,
}: {
  note: StoredNote;
  ownerRoot: string;
  /** Reads the note's pictures. */
  images?: typeof fetch;
  children?: ReactNode;
}) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: notesExtensions(images, ownerRoot),
    content: note.body,
    editable: false,
    editorProps: { attributes: { "aria-label": "Note body", "aria-readonly": "true" } },
  });
  return (
    <article className="notes-shared-view">
      <h1>{note.title || "Untitled note"}</h1>
      <p role="status">View only</p>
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
  if ("error" in state.result) {
    const { error } = state.result;
    return (
      <div role="alert">
        <p>{error.message}</p>
        {error instanceof PrivateNoteError && error.reason === "private" && consent}
      </div>
    );
  }
  // With the account the owner's rules decide. A server that doesn't say who may write is asked
  // by the first save, which turns the note view-only when it is refused.
  const images = grant && sharedImageFetch(link.ownerRoot, grant.fetch, anonymous);
  if (account && grant && !state.result.note.readOnly)
    return <SharedNoteEditor {...state.result} session={account.session} images={images} />;
  // Anyone may read this note, but its owner may let this account change it.
  return (
    <SharedBody key={String(!!grant)} {...state.result} {...(images ? { images } : {})}>
      {!grant && consent && (
        <details>
          <summary>Were you asked to change this note?</summary>
          {consent}
        </details>
      )}
    </SharedBody>
  );
}
