// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { CalendarPlus, Check, ListPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PodSession } from "../../../lib/session/pod-session";
import { AddToCalendar } from "../../calendar/components/add-to-calendar";
import { TaskStore } from "../../tasks/lib/model/store";
import { ensurePrivateIndexAccess, ensurePrivateTasksAccess } from "../../tasks/state/access";
import { type Addition, additionDetail, addTask, startOf } from "../lib/additions";

type State = "ready" | "adding" | "added" | "existing" | "failed";

/** A task or an event the owner asked for, as it would be written. Only their press adds it. */
export function AdditionCard({
  id,
  addition,
  session,
}: {
  /** The message that asked for it. */
  id: string;
  addition: Addition;
  session: PodSession;
}) {
  const [state, setState] = useState<State>("ready");
  const { kind, title, start, end } = addition;
  const done = state === "added" || state === "existing";
  const place = useRef<HTMLParagraphElement>(null);
  // The button that had the focus is gone.
  useEffect(() => {
    if (done) place.current?.focus();
  }, [done]);
  const add = async () => {
    setState("adding");
    const store = new TaskStore({
      storage: session.storageUrl,
      webId: session.webId,
      fetch: session.fetch,
      ensurePrivateTasksAccess: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
      ensurePrivateIndexAccess: (url, owner) => ensurePrivateIndexAccess(session, url, owner),
    });
    try {
      setState(await addTask(store, addition, id, session.webId));
    } catch {
      setState("failed");
    }
  };
  const Icon = kind === "task" ? ListPlus : CalendarPlus;
  return (
    <article className="agent-inline-proposal" data-state={done ? "sent" : "pending"}>
      <header>
        <Icon size={18} aria-hidden="true" />
        <div>
          <h3>{title}</h3>
          <p>{additionDetail(addition, Date.now())}</p>
        </div>
      </header>
      {state === "failed" && (
        <p role="alert" className="agent-addition-failed">
          The task may not have been added. Try again. Trying again won't add it twice.
        </p>
      )}
      {!done && (
        <div className="agent-proposal-actions">
          {kind === "task" ? (
            <Button size="sm" disabled={state === "adding"} onClick={() => void add()}>
              {state === "adding" ? "Adding…" : state === "failed" ? "Try again" : "Add to Tasks"}
            </Button>
          ) : (
            <AddToCalendar
              session={session}
              entries={[
                {
                  source: id,
                  name: title,
                  // A day stays text: an all-day event. Events always have a start.
                  start: end ? startOf(start as string) : (start as string),
                  end: end ? startOf(end) : undefined,
                },
              ]}
            />
          )}
        </div>
      )}
      {done && (
        <footer>
          <p ref={place} role="status" tabIndex={-1} className="agent-focus-target">
            <Check size={14} aria-hidden="true" />
            {state === "added" ? "Added to Tasks" : "Already in Tasks"}
          </p>
          <Link className="agent-proposal-link" href="/tasks/inbox">
            Open Tasks
          </Link>
        </footer>
      )}
    </article>
  );
}
