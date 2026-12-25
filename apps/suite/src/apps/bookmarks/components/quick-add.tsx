// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Textarea, toast } from "@jeswr/suite-ui";
import { Link2 } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { formatAge } from "@/lib/dates";
import { useConnectionState } from "@/shell/sync/connection-state";
import { takeHeldLink } from "../lib/held-link";
import { type BookmarkItem, bookmarkTitle, cleanTags } from "../lib/library";
import { findSaved, guessTitle, parseQuickAdd, sharedLink } from "../lib/links";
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
  /** What a shared link came with. It is shown, and belongs to that link only. */
  const [details, setDetails] = useState<{ title: string; notes?: string }>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ item: BookmarkItem; raw: string; given: typeof details }>();
  const pasting = useRef(false);
  const latest = useRef(text);
  latest.current = text;
  const add = (raw: string, given?: typeof details, again = false) => {
    const link = parseQuickAdd(raw);
    if (!link) {
      setError("That doesn't look like a link. Paste a web address, such as example.com.");
      input.current?.focus();
      return;
    }
    const duplicate = again ? undefined : findSaved(snapshot.items, link.url);
    if (duplicate) {
      setError("");
      setSaved({ item: duplicate, raw, given });
      return;
    }
    const item: BookmarkItem = {
      id: crypto.randomUUID(),
      data: {
        url: link.url,
        title: given?.title.trim() || guessTitle(link.url),
        tags: cleanTags(link.tags),
        created: new Date(),
        archived: false,
        ...(given?.notes?.trim() ? { notes: given.notes.trim() } : {}),
      },
    };
    // A link pasted on the page leaves a half-typed one alone.
    if (raw === text) {
      setText("");
      setDetails(undefined);
    }
    setSaved(undefined);
    setError("");
    void store?.add([item]).then((ok) => {
      // Said only once it is true: it is in the list meanwhile, which shows that it is being saved.
      if (ok) {
        toast(`Saved “${bookmarkTitle(item.data)}”`, {
          action: { label: "Add details", onClick: () => onEdit(item) },
        });
        return;
      }
      // The link goes back in the box unless something else has been typed since.
      if (latest.current) return;
      setText(raw);
      setDetails(given);
    });
  };
  /** One press for a link copied elsewhere. Only a link is shown: anything else stays unseen. */
  const pasteAndSave = async () => {
    // The browser may be asking for permission: a second press must not save it twice.
    if (pasting.current) return;
    pasting.current = true;
    let problem = "What you copied isn't a link. Paste a web address, such as example.com.";
    try {
      const copied = sharedLink((await navigator.clipboard.readText()).trim());
      if (parseQuickAdd(copied)) return add(copied);
    } catch {
      problem = "This browser didn't let us read what you copied. Paste the link into the box.";
    } finally {
      pasting.current = false;
    }
    setError(problem);
    input.current?.focus();
  };
  // A link handed over in the address (from a phone's share sheet or a browser button) waits
  // for Save: another site must not be able to add bookmarks by linking here.
  useEffect(() => {
    const take = () => {
      const params = new URLSearchParams(location.search);
      const held = takeHeldLink();
      // After the `#` it never reaches a server, which is where the browser button puts it.
      const given = params.has("add")
        ? params
        : new URLSearchParams(location.hash.length > 1 ? location.hash.slice(1) : held);
      const shared = given.get("add");
      if (!shared) return;
      const title = given.get("title")?.trim();
      const notes = given.get("note")?.trim();
      setText(sharedLink(shared));
      setDetails(title || notes ? { title: title ?? "", ...(notes ? { notes } : {}) } : undefined);
      setSaved(undefined);
      setError("");
      for (const name of ["add", "title", "note"]) params.delete(name);
      const rest = params.toString();
      history.replaceState(null, "", `${location.pathname}${rest ? `?${rest}` : ""}`);
      input.current?.focus();
    };
    take();
    addEventListener("hashchange", take);
    return () => removeEventListener("hashchange", take);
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
    if (ready && text.trim()) add(text, details);
  };
  return (
    <form className="bkm-quick" onSubmit={submit}>
      <div className="bkm-field">
        <Link2 size={18} aria-hidden="true" />
        <Input
          ref={input}
          aria-label="Link to save"
          aria-describedby={error ? "bkm-quick-error bkm-quick-help" : "bkm-quick-help"}
          aria-invalid={error ? true : undefined}
          placeholder="Paste a link to save it"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          enterKeyHint="done"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setDetails(undefined);
            setError("");
            setSaved(undefined);
          }}
        />
        {ready && !text && typeof navigator.clipboard?.readText === "function" && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="bkm-paste"
            aria-label="Paste and save the link you copied"
            onClick={() => void pasteAndSave()}
          >
            Paste
          </Button>
        )}
      </div>
      <Button type="submit" disabled={!ready || !text.trim()}>
        Save
      </Button>
      {details && (
        <Input
          aria-label="Title"
          placeholder="Title"
          value={details.title}
          onChange={(event) => setDetails({ ...details, title: event.target.value })}
        />
      )}
      {details?.notes !== undefined && (
        <Textarea
          aria-label="Notes"
          placeholder="Notes"
          rows={3}
          value={details.notes}
          onChange={(event) => setDetails({ ...details, notes: event.target.value })}
        />
      )}
      <p id="bkm-quick-help" className="bkm-muted bkm-quick-help">
        Add tags after the link if you like: example.com #reading
      </p>
      {error && (
        <p id="bkm-quick-error" role="alert" className="bkm-error">
          {error}
        </p>
      )}
      {saved && (
        <div role="alert" className="bkm-notice bkm-duplicate">
          <span>
            You've already saved this link as “{bookmarkTitle(saved.item.data)}”
            {saved.item.data.created && ` (${formatAge(saved.item.data.created)})`}.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onShow(saved.item);
              setSaved(undefined);
              setText((current) => (current === saved.raw ? "" : current));
              setDetails(undefined);
            }}
          >
            Show it
          </Button>
          <Button size="sm" variant="ghost" onClick={() => add(saved.raw, saved.given, true)}>
            Save again
          </Button>
        </div>
      )}
    </form>
  );
}
