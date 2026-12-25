// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { Link2 } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import { type BookmarkItem, bookmarkTitle, cleanTags, localDay } from "../lib/library";
import { findSaved, guessTitle, parseQuickAdd } from "../lib/links";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";

/** Paste a link, press Enter. Anywhere on the page, pasting a link does the same. */
export function QuickAdd({
  input,
  onEdit,
  onShow,
}: {
  input: RefObject<HTMLInputElement | null>;
  onEdit: (item: BookmarkItem) => void;
  onShow: (item: BookmarkItem) => void;
}) {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const online = useConnectionState() === "online";
  const ready = !!store && snapshot.status === "ready" && online;
  const [text, setText] = useState("");
  /** The title a shared link came with. It is shown, and belongs to that link only. */
  const [title, setTitle] = useState<string>();
  const [error, setError] = useState("");
  const typed = !!text.trim();
  useEffect(
    () => (typed ? warnBeforeLeaving(undefined, { within: "/bookmarks" }) : undefined),
    [typed],
  );
  const [saved, setSaved] = useState<{ item: BookmarkItem; raw: string; title: string }>();
  const add = (raw: string, givenTitle = "", again = false) => {
    const link = parseQuickAdd(raw);
    if (!link) {
      setError("That doesn't look like a link. Paste a web address, such as example.com.");
      return;
    }
    const duplicate = again ? undefined : findSaved(snapshot.items, link.url);
    if (duplicate) {
      setSaved({ item: duplicate, raw, title: givenTitle });
      return;
    }
    const item: BookmarkItem = {
      id: crypto.randomUUID(),
      data: {
        url: link.url,
        title: givenTitle.trim() || guessTitle(link.url),
        tags: cleanTags(link.tags),
        created: new Date(),
        archived: false,
      },
    };
    // A link pasted on the page leaves a half-typed one alone.
    if (raw === text) {
      setText("");
      setTitle(undefined);
    }
    setSaved(undefined);
    setError("");
    const toastId = crypto.randomUUID();
    toast(`Saved “${bookmarkTitle(item.data)}”`, {
      id: toastId,
      action: { label: "Add details", onClick: () => onEdit(item) },
    });
    void store?.add([item]).then((ok) => {
      if (ok) return;
      toast.dismiss(toastId);
      // The link goes back in the box unless something else has been typed since.
      setText((current) => current || raw);
    });
  };
  // A link handed over in the address (from a phone's share sheet or a browser button) waits
  // for Save: another site must not be able to add bookmarks by linking here.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const shared = params.get("add");
    if (!shared) return;
    setText(shared);
    setTitle(params.get("title")?.trim() || undefined);
    params.delete("add");
    params.delete("title");
    const rest = params.toString();
    history.replaceState(null, "", `${location.pathname}${rest ? `?${rest}` : ""}`);
    input.current?.focus();
  }, [input]);
  const paste = useRef((_text: string) => {});
  paste.current = (pasted) => {
    if (!parseQuickAdd(pasted, { strict: true })) return;
    if (ready) add(pasted);
    else setText((current) => current || pasted);
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as Element | null;
      if (
        event.defaultPrevented ||
        target?.closest?.('input, textarea, [contenteditable], [role="dialog"], [role="menu"]') ||
        document.querySelector('[role="dialog"]')
      )
        return;
      paste.current(event.clipboardData?.getData("text/plain") ?? "");
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && text.trim()) add(text, title);
  };
  return (
    <form className="bkm-quick" onSubmit={submit}>
      <div className="bkm-field">
        <Link2 size={18} aria-hidden="true" />
        <Input
          ref={input}
          aria-label="Link to save"
          aria-describedby="bkm-quick-help"
          aria-invalid={error ? true : undefined}
          placeholder="Paste a link to save it"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          enterKeyHint="done"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setTitle(undefined);
            setError("");
            setSaved(undefined);
          }}
        />
      </div>
      <Button type="submit" disabled={!ready || !text.trim()}>
        Save
      </Button>
      {title !== undefined && (
        <Input
          aria-label="Title"
          placeholder="Title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      )}
      <p id="bkm-quick-help" className="bkm-muted bkm-quick-help">
        Add tags after the link if you like: example.com #reading
      </p>
      {error && (
        <p role="alert" className="bkm-error">
          {error}
        </p>
      )}
      {saved && (
        <div role="alert" className="bkm-notice bkm-duplicate">
          <span>
            You've already saved this link as “{bookmarkTitle(saved.item.data)}”
            {saved.item.data.created && ` on ${formatDay(localDay(saved.item.data.created))}`}.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onShow(saved.item);
              setSaved(undefined);
              setText((current) => (current === saved.raw ? "" : current));
              setTitle(undefined);
            }}
          >
            Show it
          </Button>
          <Button size="sm" variant="ghost" onClick={() => add(saved.raw, saved.title, true)}>
            Save again
          </Button>
        </div>
      )}
    </form>
  );
}
