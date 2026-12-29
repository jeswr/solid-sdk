// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Textarea, toast } from "@jeswr/suite-ui";
import { Link2 } from "lucide-react";
import {
  type FormEvent,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { formatAge } from "@/lib/dates";
import { usePodSessionState } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import { takeHeldLink } from "../lib/held-link";
import { type BookmarkItem, bookmarkTitle, cleanTags } from "../lib/library";
import { findSaved, guessTitle, parseQuickAdd, sharedLink } from "../lib/links";
import { draftKey, keepDrafts, type QuickDraft, readDrafts } from "../lib/quick-draft";
import {
  dropUnsent,
  holdUnsent,
  releaseUnsent,
  stillSending,
  unsentKey,
  unsentLinks,
} from "../lib/unsent-links";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";

/** Paste a link, press Enter. Anywhere on the page, pasting a link does the same. */
export function QuickAdd({
  input,
  recover,
  onEdit,
  onShow,
}: {
  input: RefObject<HTMLInputElement | null>;
  recover: RefObject<((item: BookmarkItem) => void) | null>;
  onEdit: (item: BookmarkItem) => void;
  onShow: (item: BookmarkItem) => void;
}) {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const online = useConnectionState() === "online";
  const ready = !!store && snapshot.status === "ready" && online;
  const state = usePodSessionState();
  const unsent = state.status === "ready" ? unsentKey(state.session) : "";
  const key = state.status === "ready" ? draftKey(state.session) : "";
  const [drafts, setDrafts] = useState(() => readDrafts(key));
  const latest = useRef(drafts);
  const persisted = useRef(drafts);
  const { text = "", details } = drafts[0] ?? {};
  const [kept, setKept] = useState(true);
  const [waiting, setWaiting] = useState<QuickDraft>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ item: BookmarkItem; raw: string; given: typeof details }>();
  // Back within the suite can go at once when this device has a copy. Closing the tab
  // itself would lose session storage, so keep the close warning.
  const typed = drafts.length > 1 || !!(text.trim() || details?.title || details?.notes);
  useEffect(
    () =>
      typed
        ? warnBeforeLeaving(undefined, { within: "/bookmarks", save: async () => kept })
        : undefined,
    [typed, kept],
  );
  const pasting = useRef(false);
  const open = useRef(false);
  /** The link that is back in the box. Its kept copy stays until the box is emptied or saved. */
  const returned = useRef<string>(undefined);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      if (returned.current) releaseUnsent(returned.current);
    };
  }, []);
  const change = useCallback(
    (draft?: QuickDraft, incoming = false) => {
      // Keep earlier typing under a link from the share sheet. A failed submission
      // already has a copy in unsent-links until the person changes it.
      const previous = incoming && !returned.current ? latest.current : latest.current.slice(1);
      const next =
        draft && (draft.text || draft.details?.title || draft.details?.notes)
          ? [draft, ...previous]
          : previous;
      const ok = !!key && keepDrafts(key, next, persisted.current);
      if (ok) persisted.current = next;
      if (returned.current) {
        if (incoming) releaseUnsent(returned.current);
        else dropUnsent(unsent, returned.current);
        returned.current = undefined;
      }
      latest.current = next;
      setDrafts(next);
      setKept(ok);
      // "Save again" must not submit an earlier title or note after either is edited.
      setSaved(undefined);
      return ok;
    },
    [key, unsent],
  );
  // Undo can arrive after a deleted row's save failed. Make the words immediately
  // editable again, keeping anything typed since just underneath this draft.
  useImperativeHandle(
    recover,
    () => (item) => {
      if (returned.current === item.id) return;
      const { url, tags = [], title = "", notes } = item.data;
      const kept = change(
        {
          text: [url, ...tags.map((tag) => `#${tag}`)].join(" "),
          details: { title, notes },
        },
        true,
      );
      if (kept) dropUnsent(unsent, item.id);
      else returned.current = item.id;
      input.current?.focus();
    },
    [change, input, unsent],
  );
  const send = (item: BookmarkItem, raw: string, given: typeof details) => {
    const first = latest.current[0];
    const submitted = first?.text === raw && first.details === given ? first : undefined;
    const stored = holdUnsent(unsent, item);
    // Don't drop the draft until the tab or the pod has the submitted copy. A
    // clipboard save can arrive over unfinished typing, like a shared link.
    const fallback = submitted ?? { text: raw, details: given };
    if (!stored) {
      if (!submitted) change(fallback, true);
      setWaiting(fallback);
      setKept(false);
    } else if (submitted) change();
    void store?.add([item]).then((ok) => {
      const deleted = !stillSending(item.id);
      if (!stored) {
        releaseUnsent(item.id);
        if (open.current) {
          setWaiting((current) => (current === fallback ? undefined : current));
          if ((ok || deleted) && latest.current[0] === fallback) change();
        }
      }
      if (deleted) return;
      // Said only once it is true: it is in the list meanwhile, which shows that it is being saved.
      if (ok) {
        dropUnsent(unsent, item.id);
        if (!open.current) return;
        toast(`Saved “${bookmarkTitle(item.data)}”`, {
          action: { label: "Add details", onClick: () => onEdit(item) },
        });
        return;
      }
      // The link goes back in the box unless something else is there, or the box has gone (another
      // app or account was opened). Then the kept copy is the only one, and stays for next time.
      if (!stored || latest.current.length || !open.current) return releaseUnsent(item.id);
      returned.current = item.id;
      latest.current = [{ text: raw, details: given }];
      setDrafts(latest.current);
    });
  };
  const resume = useRef(() => {});
  resume.current = () => {
    for (const item of unsentLinks(unsent)) {
      const { url, title, notes, tags = [] } = item.data;
      const raw = [url, ...tags.map((tag) => `#${tag}`)].join(" ");
      // A lost reply may be the only failure. "Save again" deliberately saves a
      // second copy, so an older bookmark for this URL alone proves nothing.
      const saved = snapshot.items.some(
        ({ data }) =>
          data.url === url &&
          (!title || data.title === title) &&
          data.notes === notes &&
          (data.tags?.length ?? 0) === tags.length &&
          tags.every((tag) => data.tags?.includes(tag)),
      );
      if (saved) dropUnsent(unsent, item.id);
      else send(item, raw, { title: title ?? "", ...(notes ? { notes } : {}) });
    }
  };
  // Once the list is known, finish saving what an earlier page was still saving when it closed.
  useEffect(() => {
    if (ready) resume.current();
  }, [ready]);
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
    setSaved(undefined);
    setError("");
    send(item, raw, given);
  };
  /** One press for a link copied elsewhere. Only a link is shown: anything else stays unseen. */
  const pasteAndSave = async () => {
    // The browser may be asking for permission: a second press must not save it twice.
    if (pasting.current) return;
    pasting.current = true;
    let problem = "What you copied isn't a link. Paste a web address, such as example.com.";
    try {
      const copied = sharedLink((await navigator.clipboard.readText()).trim());
      if (!open.current) return;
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
      change(
        {
          text: sharedLink(shared),
          details: title || notes ? { title: title ?? "", ...(notes ? { notes } : {}) } : undefined,
        },
        true,
      );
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
  }, [input, change]);
  const paste = useRef((_text: string) => {});
  paste.current = (pasted) => {
    // Recently deleted covers this page, and any question about the link with it.
    if (input.current?.closest("[hidden]")) return;
    if (!parseQuickAdd(pasted, { strict: true })) return;
    if (ready) add(pasted);
    else if (!latest.current.length) change({ text: pasted });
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
    if (ready && text.trim() && waiting !== latest.current[0]) add(text, details);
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
            const value = event.target.value;
            // Keep details while typing tags, even half a tag. Supplied details belong
            // to the original address. Only take the person's own typing to another.
            const same = text.trimStart().split(/\s/, 1)[0] === value.trimStart().split(/\s/, 1)[0];
            const given = same
              ? details
              : details?.editedTitle || details?.editedNotes
                ? {
                    ...details,
                    title: details.editedTitle ? details.title : "",
                    notes: details.editedNotes ? details.notes : undefined,
                  }
                : undefined;
            change({ text: value, details: given });
            setError("");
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
      <Button type="submit" disabled={!ready || !text.trim() || waiting === drafts[0]}>
        Save
      </Button>
      {details && (
        <Input
          dir="auto"
          aria-label="Title"
          placeholder="Title"
          value={details.title}
          onChange={(event) =>
            change({ text, details: { ...details, title: event.target.value, editedTitle: true } })
          }
        />
      )}
      {details?.notes !== undefined && (
        <Textarea
          dir="auto"
          aria-label="Notes"
          placeholder="Notes"
          rows={3}
          value={details.notes}
          onChange={(event) =>
            change({ text, details: { ...details, notes: event.target.value, editedNotes: true } })
          }
        />
      )}
      <p id="bkm-quick-help" className="bkm-muted bkm-quick-help">
        Add tags after the link if you like: example.com #reading
      </p>
      {!kept && (
        <p role="alert" className="bkm-error">
          Couldn't update the draft on this device. Copy your link before leaving.
        </p>
      )}
      {drafts.length > 1 && (
        <p role="status" className="bkm-muted bkm-quick-help">
          Your previous draft will return when you save or clear this link.
        </p>
      )}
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
              // Showing the earlier bookmark doesn't save any new details or tags.
              if (
                !saved.given &&
                !parseQuickAdd(saved.raw)?.tags.length &&
                latest.current[0]?.text === saved.raw &&
                !latest.current[0].details
              )
                change();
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
