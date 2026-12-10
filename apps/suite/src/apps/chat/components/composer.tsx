// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { notifySavedText } from "@jeswr/suite-sdk/chips";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Paperclip, Send, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChipTextarea } from "@/components/chips";
import { usePodSessionState } from "@/lib/session/pod-session";
import { RequiresOnline } from "@/shell/sync/requires-online";
import type { Message } from "../lib/client";
import { ChatModelError } from "../lib/model";
import { useChatActions, useDraft } from "../state/chat-context";
export function Composer({
  url,
  send,
  editing,
  onEdit,
  lastOwn,
  disabledReason,
  draftKey = url,
  label = "Message",
  attach,
}: {
  url: string;
  send: (text: string) => void;
  editing: Message | undefined;
  onEdit: (message: Message | undefined) => void;
  lastOwn: Message | undefined;
  disabledReason?: string | undefined;
  /** Where the unsent draft is kept; a thread keeps its own draft apart from the room's. */
  draftKey?: string;
  /** The field's accessible name and placeholder stem, such as "Reply". */
  label?: string;
  /** Uploads a file into the room and returns its address; absent, no Attach button shows. */
  attach?: ((file: File) => Promise<string>) | undefined;
}) {
  const actions = useChatActions();
  const sessionState = usePodSessionState();
  const [storedDraft, setStoredDraft] = useDraft(draftKey);
  const [editDraft, setEditDraft] = useState("");
  const draft = editing ? editDraft : storedDraft;
  const setDraft = editing ? setEditDraft : setStoredDraft;
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState("");
  const upload = async (file: File) => {
    if (!attach) return;
    setUploading(file.name);
    try {
      const address = await attach(file);
      // The link goes in the draft, so the sender can add words before sending it.
      const current = field.current?.value ?? draft;
      setDraft(current.trim() ? `${current.trimEnd()}\n${address}` : address);
      field.current?.focus();
    } catch (error) {
      toast.error(
        error instanceof ChatModelError && error.code === "too-large"
          ? "Files over 25 MB can't be attached. Share them from Drive instead."
          : "Couldn't attach the file. Try again.",
      );
    } finally {
      setUploading("");
    }
  };
  const id = useId();
  useEffect(() => {
    setEditDraft(editing?.content ?? "");
    if (editing) field.current?.focus();
  }, [editing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: resizing follows the draft text
  useLayoutEffect(() => {
    const node = field.current;
    if (node) {
      node.style.height = "auto";
      node.style.height = `${Math.min(node.scrollHeight, 192)}px`;
    }
  }, [draft]);
  const submit = async () => {
    if (!draft.trim() || disabledReason || saving) return;
    if (editing) {
      setSaving(true);
      try {
        await actions.edit(url, editing.id, draft);
        if (sessionState.status === "ready")
          void notifySavedText(
            sessionState.session,
            editing.id,
            editing.content,
            draft,
            "Chat message",
          ).catch(() => {});
        onEdit(undefined);
        setDraft("");
      } catch {
        toast.error("Couldn't save your edit. Your draft is still here.");
      } finally {
        setSaving(false);
      }
    } else {
      send(draft);
      setDraft("");
      field.current?.focus();
    }
  };
  return (
    <form
      className="chat-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {editing && (
        <div className="chat-editing">
          <span>Editing message</span>
          <IconButton label="Cancel edit" variant="ghost" onClick={() => onEdit(undefined)}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <label className="sr-only" htmlFor={id}>
        {editing ? "Edit message" : label}
      </label>
      <div className="chat-compose-row">
        {attach && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void upload(file);
              }}
            />
            {/* An upload is not queued like a message: it needs a connection. */}
            <RequiresOnline>
              <IconButton
                label="Attach file"
                variant="ghost"
                disabled={!!disabledReason || !!editing || !!uploading}
                onClick={() => picker.current?.click()}
              >
                <Paperclip size={18} aria-hidden="true" />
              </IconButton>
            </RequiresOnline>
          </>
        )}
        <ChipTextarea
          id={id}
          ref={field}
          rows={2}
          placeholder={label === "Message" ? "Write a message…" : `${label}…`}
          value={draft}
          disabled={!!disabledReason || saving}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
            if (event.key === "Escape" && editing) {
              event.preventDefault();
              onEdit(undefined);
            }
            if (event.key === "ArrowUp" && !draft && lastOwn && !editing) {
              event.preventDefault();
              onEdit(lastOwn);
            }
          }}
        />
        <Button
          type="submit"
          aria-label={editing ? "Save edit" : "Send message"}
          disabled={!draft.trim() || !!disabledReason || saving}
        >
          <Send aria-hidden="true" size={18} />
          <span className="chat-send-label">{editing ? "Save" : "Send"}</span>
        </Button>
      </div>
      {uploading && (
        <p className="chat-hint" role="status">
          Uploading {uploading}…
        </p>
      )}
      <p className="chat-hint" id={`${id}-hint`}>
        {disabledReason || <>*bold* _italic_ `code` · Enter to send · Shift+Enter for a new line</>}
      </p>
    </form>
  );
}
