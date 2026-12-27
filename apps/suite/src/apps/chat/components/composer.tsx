// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { notifySavedText } from "@jeswr/suite-sdk/chips";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Paperclip, Send, X } from "lucide-react";
import {
  type ComponentProps,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { sessionToast } from "@/lib/session/session-toast";
import { keepKeyboard } from "@/shell/phone/keyboard";
import { RequiresOnline, useNeedsConnection } from "@/shell/sync/requires-online";
import { classifyChatError, type Message, type Room } from "../lib/client";
import { ChatModelError } from "../lib/model";
import { editDraft, joinAttachments, shownDraft, splitAttachments } from "../lib/text";
import { useChat, useChatActions, useDraft } from "../state/chat-context";
import { useKeepUploaded } from "../state/media";
import { DraftFile } from "./draft-file";
import { EmojiButton } from "./emoji";
import { MentionField } from "./mention-field";
import { PollButton } from "./poll";
import { VoiceButton } from "./voice";

/** Files taken from one choice, paste or drop. */
export const MAX_FILES_AT_ONCE = 10;
/** A phone's keyboard has no Shift+Enter: there Enter starts a new line and the button sends. */
const touchKeyboard = () =>
  typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
const hasFiles = (transfer: DataTransfer | null) => !!transfer?.types.includes("Files");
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
  detach,
  room,
  focus,
  poll,
  onTyping,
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
  /** Deletes a file this composer just uploaded and that was taken out before sending. */
  detach?: ((address: string) => Promise<void>) | undefined;
  /** The conversation, whose members are the first to be suggested after an @. */
  room?: Room | undefined;
  /** Given a function that moves to the end of the message field. */
  focus?: Ref<() => void> | undefined;
  /** Asks a question to vote on; absent, no Create poll button shows. */
  poll?: ComponentProps<typeof PollButton>["onCreate"] | undefined;
  /** The person wrote something in a new message, or has nothing in it any more. */
  onTyping?: ((writing: boolean) => void) | undefined;
}) {
  const { local, session } = useChat();
  const notify = sessionToast(session);
  const needsConnection = useNeedsConnection();
  const actions = useChatActions();
  const sessionState = usePodSessionState();
  const [storedDraft, setStoredDraft] = useDraft(draftKey);
  const [edited, setEdited] = useState("");
  const whole = editing ? edited : storedDraft;
  const setWhole = editing ? setEdited : setStoredDraft;
  // Attached files are part of the draft (and so survive leaving the room), but are shown as
  // files below the words rather than as addresses among them.
  const { text: draft, files } = splitAttachments(whole, url);
  const writing = useRef(false);
  const setDraft = (text: string) => {
    setWhole(joinAttachments(text, files));
    if (!editing) {
      writing.current = !!text.trim();
      onTyping?.(writing.current);
    }
  };
  const stopTyping = useCallback(() => {
    if (writing.current) onTyping?.(false);
    writing.current = false;
  }, [onTyping]);
  useEffect(() => {
    if (editing || disabledReason) stopTyping();
  }, [editing, disabledReason, stopTyping]);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState("");
  const keep = useKeepUploaded();
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [uploading, setUploading] = useState("");
  const [dropping, setDropping] = useState(false);
  const uploaded = useRef(new Set<string>());
  const caret = useRef<number | null>(null);
  useImperativeHandle(
    focus,
    () => () => {
      // The draft may just have changed: the field moves its caret once it shows it.
      caret.current = shownDraft(splitAttachments(local.draft(draftKey), url).text).length;
      field.current?.focus();
    },
    [local, draftKey, url],
  );
  /** The bar stays until it is sent or cancelled, whatever a quote or an edit puts in the box. */
  const [recording, setRecording] = useState(false);
  const canAttach = !!attach && !disabledReason && !editing && !uploading;
  const addFiles = async (chosen: File[]) => {
    if (!attach || !canAttach || !chosen.length) return;
    if (needsConnection.disabled) {
      notify.error(needsConnection.reason);
      return;
    }
    if (chosen.length > MAX_FILES_AT_ONCE)
      notify(`Attach up to ${MAX_FILES_AT_ONCE} files at a time. The first ones were added.`);
    for (const file of chosen.slice(0, MAX_FILES_AT_ONCE)) {
      setUploading(file.name);
      try {
        const address = await attach(file);
        // Discard at sign-out may have cleared this draft already: nothing is put back in it.
        if (session.active?.() === false) return;
        uploaded.current.add(address);
        keep(address, file);
        // Read again: the sender may have typed, or left the room, while the file uploaded.
        const now = splitAttachments(local.draft(draftKey), url);
        local.setDraft(draftKey, joinAttachments(now.text, [...now.files, address]));
      } catch (error) {
        notify.error(
          classifyChatError(error) === "forbidden"
            ? "You don't have access"
            : error instanceof ChatModelError && error.code === "too-large"
              ? `${file.name} is over 25 MB. Share it from Drive instead.`
              : `Couldn't attach ${file.name}. Try again.`,
        );
      }
    }
    setUploading("");
    field.current?.focus();
  };
  /** A recording goes as a message of its own: what is being written stays where it is. */
  const sendRecording = async (file: File) => {
    if (!attach) return;
    setUploading("your voice message");
    try {
      const address = await attach(file);
      keep(address, file);
      send(joinAttachments("", [address]));
    } catch (error) {
      // The recording is only here now: it is kept until it is sent or the message is dismissed.
      notify.error(
        classifyChatError(error) === "forbidden"
          ? "You don't have access"
          : "Couldn't send your voice message.",
        {
          duration: Number.POSITIVE_INFINITY,
          action: { label: "Try again", onClick: () => void sendRecording(file) },
        },
      );
    }
    setUploading("");
  };
  const removeFile = (address: string) => {
    setWhole(
      joinAttachments(
        draft,
        files.filter((file) => file !== address),
      ),
    );
    field.current?.focus();
    // Only a file uploaded here and never sent: any other address may be in use elsewhere.
    if (!editing && uploaded.current.delete(address)) void detach?.(address).catch(() => {});
  };
  const insert = (emoji: string) => {
    const node = field.current;
    const shown = shownDraft(draft);
    const start = node?.selectionStart ?? shown.length;
    const end = node?.selectionEnd ?? start;
    const at = start + emoji.length;
    setDraft(editDraft(draft, `${shown.slice(0, start)}${emoji}${shown.slice(end)}`, at).draft);
    caret.current = at;
  };
  // Files can be dropped anywhere on the conversation, not only on the message field.
  const accept = useRef(addFiles);
  accept.current = addFiles;
  const refusal = useRef("");
  refusal.current = uploading
    ? "Wait for the upload to finish, then drop the file again."
    : editing
      ? "Finish your edit before attaching a file."
      : "You can't attach a file here.";
  useEffect(() => {
    const area = form.current?.closest<HTMLElement>(".chat-room, .chat-thread");
    if (!area) return;
    // Taken in hand even when it can't be attached: the browser would leave Chat to open the file.
    const over = (event: DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      setDropping(canAttach);
    };
    const leave = (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node && area.contains(event.relatedTarget)))
        setDropping(false);
    };
    const drop = (event: DragEvent) => {
      setDropping(false);
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (canAttach) void accept.current([...(event.dataTransfer?.files ?? [])]);
      else toast(refusal.current);
    };
    area.addEventListener("dragover", over);
    area.addEventListener("dragleave", leave);
    area.addEventListener("drop", drop);
    return () => {
      setDropping(false);
      area.removeEventListener("dragover", over);
      area.removeEventListener("dragleave", leave);
      area.removeEventListener("drop", drop);
    };
  }, [canAttach]);
  const id = useId();
  useEffect(() => {
    setEdited(editing?.content ?? "");
    if (!editing) return;
    setSaid("");
    field.current?.focus();
  }, [editing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: resizing follows the draft text
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    // Measuring collapses the field: hold the form's height, or the messages above would scroll.
    const box = form.current;
    if (box) box.style.minHeight = `${box.offsetHeight}px`;
    node.style.height = "auto";
    // scrollHeight omits the borders, while the textarea uses border-box. CSS caps the
    // height against the visible part of the screen, including when the keyboard moves.
    const borders = node.offsetHeight - node.clientHeight;
    node.style.height = `${node.scrollHeight + borders}px`;
    if (box) box.style.minHeight = "";
  }, [draft]);
  const cancelEdit = () => {
    if (saving) return;
    onEdit(undefined);
    field.current?.focus();
  };
  const content = joinAttachments(draft.trimEnd(), files);
  const submit = async () => {
    if (!content.trim() || disabledReason || saving || uploading) return;
    if (editing) {
      setSaving(true);
      try {
        await actions.edit(url, editing.id, content);
        if (sessionState.status === "ready")
          void notifySavedText(
            sessionState.session,
            editing.id,
            editing.content,
            content,
            "Chat message",
          ).catch(() => {});
        onEdit(undefined);
        setWhole("");
        setSaid("Message edited");
        field.current?.focus();
      } catch (error) {
        notify.error(
          classifyChatError(error) === "forbidden"
            ? "You don't have access"
            : "Couldn't save your edit. Your draft is still here.",
        );
      } finally {
        setSaving(false);
      }
    } else {
      send(content);
      setWhole("");
      stopTyping();
      uploaded.current.clear();
      field.current?.focus();
    }
  };
  return (
    <form
      ref={form}
      className="chat-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {editing && (
        <div className="chat-editing">
          <span>Editing message</span>
          <IconButton label="Cancel edit" variant="ghost" onClick={cancelEdit}>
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
              multiple
              hidden
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const chosen = [...(event.target.files ?? [])];
                event.target.value = "";
                void addFiles(chosen);
              }}
            />
            {/* An upload is not queued like a message: it needs a connection. */}
            <RequiresOnline>
              <IconButton
                label="Attach files"
                variant="ghost"
                disabled={!canAttach}
                onClick={() => picker.current?.click()}
              >
                <Paperclip size={18} aria-hidden="true" />
              </IconButton>
            </RequiresOnline>
          </>
        )}
        {poll && !editing && (
          <PollButton key={url} room={url} onCreate={poll} disabled={!!disabledReason} />
        )}
        <EmojiButton
          disabled={!!disabledReason || saving}
          onPick={insert}
          onClosed={() => {
            const at = caret.current ?? shownDraft(draft).length;
            caret.current = null;
            field.current?.focus();
            field.current?.setSelectionRange(at, at);
          }}
        />
        <MentionField
          id={id}
          field={field}
          room={room}
          rows={1}
          placeholder={label === "Message" ? "Write a message…" : `${label}…`}
          draft={draft}
          onDraft={setDraft}
          onBlur={stopTyping}
          caret={caret}
          disabled={!!disabledReason}
          // Not disabled while an edit is saved: that would drop the focus.
          readOnly={saving}
          aria-describedby={`${id}-hint`}
          onPaste={(event) => {
            // Text copied with a picture of itself (from a document or a sheet) stays text.
            const { files: pasted, types } = event.clipboardData;
            if (!pasted.length || types.includes("text/plain") || !canAttach) return;
            event.preventDefault();
            void addFiles([...pasted]);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey && !touchKeyboard()) {
              event.preventDefault();
              void submit();
            }
            if (event.key === "Escape" && editing) {
              event.preventDefault();
              cancelEdit();
            }
            if (event.key === "ArrowUp" && !whole && lastOwn && !editing) {
              event.preventDefault();
              onEdit(lastOwn);
            }
          }}
        />
        {attach && ((!editing && !content.trim()) || recording) && (
          <VoiceButton
            onActive={setRecording}
            room={draftKey}
            disabled={!canAttach}
            onRecorded={(file) => void sendRecording(file)}
          />
        )}
        <Button
          type="submit"
          className="chat-send"
          onMouseDown={keepKeyboard}
          aria-label={editing ? "Save edit" : "Send message"}
          disabled={!content.trim() || !!disabledReason || saving || !!uploading}
        >
          <Send className="suite-rtl-mirror" aria-hidden="true" size={18} />
          <span className="chat-send-label">{editing ? "Save" : "Send"}</span>
        </Button>
      </div>
      {files.length > 0 && (
        <ul className="chat-draft-files" aria-label="Attached files">
          {files.map((file) => (
            <li key={file}>
              <DraftFile
                url={file}
                disabled={saving || !!uploading}
                onRemove={() => removeFile(file)}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="chat-hint" role="status">
        {uploading ? `Uploading ${uploading}…` : <span className="sr-only">{said}</span>}
      </p>
      {disabledReason ? (
        <p className="chat-hint" id={`${id}-hint`}>
          {disabledReason}
        </p>
      ) : (
        // Seen while typing on a device with a keyboard; it takes no room of its own.
        <p className="chat-hint chat-compose-hint" id={`${id}-hint`}>
          **bold** *italic* `code` · @ to mention someone or link something · Enter to send ·
          Shift+Enter for a new line
        </p>
      )}
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          Drop to attach
        </div>
      )}
    </form>
  );
}
