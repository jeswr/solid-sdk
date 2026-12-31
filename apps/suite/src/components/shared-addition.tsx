// AUTHORED-BY Codex GPT-6
"use client";
import { readGrants } from "@jeswr/pod-access/roles";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";

/** Music and Media publish copies in a folder. Inspect access without changing the folder. */
export async function folderAudience(
  session: Pick<PodSession, "webId" | "storageUrl" | "fetch">,
  folder: string,
) {
  const { grants } = await readGrants(folder, {
    fetch: wacView(session.fetch, session.storageUrl),
    root: session.storageUrl,
    model: "wac",
    kind: "folder",
  });
  const people = new Set<string>();
  const groups = new Set<string>();
  let general: string | undefined;
  for (const { agent } of grants) {
    switch (agent.type) {
      case "webid":
        if (agent.id !== session.webId) people.add(agent.id);
        break;
      case "group":
        groups.add(agent.id);
        break;
      case "public":
        general = "Anyone with the link";
        break;
      case "authenticated":
        general ??= "Anyone signed in";
        break;
      default:
        throw new Error("Can't describe who has access");
    }
  }
  const parts = [
    people.size === 1 ? [...people][0] : people.size && `${people.size} people`,
    groups.size && `${groups.size} group${groups.size === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return {
    audience:
      general ??
      (parts.length ? `Shared with ${parts.join(" and ")}` : "Nobody else has access right now"),
    // Compare identities, not labels. One person could have replaced another.
    approval: JSON.stringify([folder, general, [...people].sort(), [...groups].sort()]),
  };
}

interface Choice {
  kind: "album" | "playlist" | "list";
  name: string;
  /** A badge can be stale, or missing while a background read is in progress. */
  prepare: () => Promise<{
    warning: string | undefined;
    /** Recheck a shared folder on confirmation. Photos checks again in its own write queue. */
    approval?: string | undefined;
    add: () => void;
  }>;
}

interface Question {
  name: string;
  warning: string;
  add: () => void;
  opener: HTMLElement | null;
}

/** Keep the picker and its selection underneath the question. Only a positive answer can write. */
export function useSharedAddition(open = true) {
  const [question, setQuestion] = useState<Question>();
  const [checking, setChecking] = useState("");
  const [error, setError] = useState("");
  const reading = useRef<object | null>(null);
  useEffect(() => {
    if (!open) {
      setQuestion(undefined);
      setChecking("");
      setError("");
    }
    return () => {
      reading.current = null;
    };
  }, [open]);

  async function check(choice: Choice, approved?: string) {
    if (reading.current || (question && approved === undefined)) return;
    const { kind, name, prepare } = choice;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const attempt = {};
    reading.current = attempt;
    setChecking(`Checking who can open this ${kind}…`);
    setError("");
    let result: Awaited<ReturnType<Choice["prepare"]>> | undefined;
    try {
      result = await prepare();
    } catch {
      if (reading.current === attempt)
        setError(`Couldn't check who can open “${name}”. Nothing was added. Try again.`);
    }
    if (reading.current !== attempt) return;
    reading.current = null;
    setChecking("");
    if (!result) return;
    const { warning, approval, add } = result;
    if (approved !== undefined && approved !== approval) {
      setError(
        `Sharing changed for “${name}”. Nothing was added. Check who can open it and try again.`,
      );
    } else if (warning && approved === undefined) {
      setQuestion({
        name,
        warning,
        opener,
        add: approval === undefined ? add : () => void check(choice, approval),
      });
    } else add();
  }

  return {
    choose: (choice: Choice) => check(choice),
    checking: !!checking || !!question,
    notice: (
      <>
        {checking && <p role="status">{checking}</p>}
        {error && (
          <p role="alert" className="wrap-anywhere">
            {error}
          </p>
        )}
        {question && (
          <AlertDialog open backLayer onOpenChange={(next) => !next && setQuestion(undefined)}>
            <AlertDialogContent
              className="max-h-[calc(100dvh-2rem)] overflow-y-auto wrap-anywhere"
              onCloseAutoFocus={(event) => {
                if (question.opener?.isConnected) {
                  event.preventDefault();
                  question.opener.focus({ preventScroll: true });
                }
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>Add to “{question.name}” and share?</AlertDialogTitle>
                <AlertDialogDescription>{question.warning}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={question.add}>Add and share</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </>
    ),
  };
}
