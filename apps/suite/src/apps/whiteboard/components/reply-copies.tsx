// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { BoardDrafts, KeepReply, ReplyCopy, ResumeReplies } from "../lib/drafts";

/** An unconfirmed post belongs to its author, even when the board is no longer shared. */
export function useReplyCopies(drafts: BoardDrafts | null) {
  const [copies, setCopies] = useState(() => drafts?.replies() ?? []);
  const onlyHere = useRef(new Map<string, ReplyCopy>());
  // Only the tab that saw this conversation can put the text back in the
  // composer. The other tabs and later visits just offer it for copying.
  const fields = useRef(new Map<string, string>());
  useEffect(
    () => warnBeforeLeaving(() => onlyHere.current.size > 0, { within: "/whiteboard" }),
    [],
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = (event: StorageEvent) => {
      if (event.key?.includes(":reply:"))
        setCopies([...(drafts?.replies() ?? []), ...onlyHere.current.values()]);
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [drafts]);
  const remove = useCallback(
    (copy: ReplyCopy) => {
      if (!onlyHere.current.delete(copy.messageId) && !drafts?.clearReply(copy)) {
        toast.error("Couldn't remove the copy from this browser.");
        return false;
      }
      fields.current.delete(copy.messageId);
      setCopies((old) => old.filter((c) => c.messageId !== copy.messageId));
      return true;
    },
    [drafts],
  );
  const keepReply: KeepReply = useCallback(
    (copy, field) => {
      if (!drafts?.keepReply(copy)) onlyHere.current.set(copy.messageId, copy);
      if (field) fields.current.set(copy.messageId, field);
      setCopies((old) => [...old, copy]);
      return () => remove(copy);
    },
    [drafts, remove],
  );
  const resumeReplies: ResumeReplies = (board) => {
    const found: ReturnType<ResumeReplies> = new Map();
    for (const copy of copies) {
      const field = fields.current.get(copy.messageId);
      if (field && copy.id === board && copy.draft)
        found.set(field, { text: copy.text, release: () => remove(copy) });
    }
    return found;
  };
  return {
    keepReply,
    resumeReplies,
    list: copies.length ? (
      <ReplyCopies copies={copies} onRemove={remove} temporary={onlyHere.current.size > 0} />
    ) : null,
  };
}

function ReplyCopies({
  copies,
  onRemove,
  temporary,
}: {
  copies: ReplyCopy[];
  onRemove: (copy: ReplyCopy) => boolean;
  temporary: boolean;
}) {
  const summary = useRef<HTMLElement>(null);
  const [confirm, setConfirm] = useState<string>();
  const question = useId();
  const warning = useId();
  const one = copies.length === 1;
  const next = useRef<string | undefined>(undefined);
  const change = (copy: ReplyCopy, asking: boolean) => {
    next.current = copy.messageId;
    setConfirm(asking ? copy.messageId : undefined);
  };
  const focus = (copy: ReplyCopy) => (button: HTMLButtonElement | null) => {
    if (button && next.current === copy.messageId) {
      next.current = undefined;
      button.focus();
    }
  };
  const copyText = async (text: string, field: HTMLTextAreaElement) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Text copied");
    } catch {
      field.focus();
      field.select();
      toast("Text selected. Use your device’s copy command.");
    }
  };
  return (
    <div className="wb-replies">
      {temporary && (
        <p role="status" id={warning}>
          {one
            ? "This browser couldn't save your comment."
            : "This browser couldn't save every comment."}{" "}
          Copy the text before leaving.
        </p>
      )}
      <details>
        <summary ref={summary} aria-describedby={temporary ? warning : undefined}>
          {one ? "1 comment to check" : `${copies.length} comments to check`}
        </summary>
        <p className="wb-muted">
          {one
            ? copies[0]?.draft
              ? "This draft hasn't been posted. Copy the text to finish it on the board."
              : "This comment may not have reached the board. Check before posting again."
            : "Drafts haven't been posted. Check the board before posting other comments again."}
        </p>
        <ul>
          {copies.map((copy) => (
            <li key={copy.messageId}>
              <label>
                {copy.draft ? "Draft" : "Comment"} on {copy.title}
                <textarea value={copy.text} readOnly rows={3} />
              </label>
              {confirm === copy.messageId ? (
                <div>
                  <span id={question}>Remove this copy?</span>
                  <Button
                    ref={focus(copy)}
                    aria-describedby={question}
                    variant="outline"
                    onClick={() => change(copy, false)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") change(copy, false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    aria-describedby={question}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") change(copy, false);
                    }}
                    onClick={() => {
                      if (!onRemove(copy)) return;
                      setConfirm(undefined);
                      if (copies.length > 1) summary.current?.focus();
                      else {
                        const heading = document.querySelector<HTMLElement>(".wb-page h1");
                        if (heading) {
                          heading.tabIndex = -1;
                          heading.focus();
                        }
                      }
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ) : (
                <div>
                  <Button
                    variant="outline"
                    onClick={(event) => {
                      const field = event.currentTarget.closest("li")?.querySelector("textarea");
                      if (field) void copyText(copy.text, field);
                    }}
                  >
                    Copy text
                  </Button>
                  <Button ref={focus(copy)} variant="ghost" onClick={() => change(copy, true)}>
                    Remove copy
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
