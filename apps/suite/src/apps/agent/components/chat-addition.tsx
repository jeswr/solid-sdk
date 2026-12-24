// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ConversationTurn } from "@jeswr/agent-model";
import { Button } from "@jeswr/suite-ui";
import { CalendarPlus, Check, ListPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { encodeRef } from "../../../lib/refs";
import type { PodSession } from "../../../lib/session/pod-session";
import { AddToCalendar } from "../../calendar/components/add-to-calendar";
import { findAdded } from "../../calendar/state/add-to-calendar";
import { discoverCalendars } from "../../calendar/state/repository";
import { dateKey } from "../../calendar/state/view";
import { TaskStore } from "../../tasks/lib/model/store";
import { ensurePrivateIndexAccess, ensurePrivateTasksAccess } from "../../tasks/state/access";
import { type Addition, additionDetail, addTask, startOf, taskAdded } from "../lib/additions";

type State = "checking" | "ready" | "adding" | "added" | "existing" | "failed";

const tasksOf = (session: PodSession) =>
  new TaskStore({
    storage: session.storageUrl,
    webId: session.webId,
    fetch: session.fetch,
    ensurePrivateTasksAccess: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
    ensurePrivateIndexAccess: (url, owner) => ensurePrivateIndexAccess(session, url, owner),
  });
/** Where the thing already is, when an earlier press added it. */
async function findExisting(
  session: PodSession,
  addition: Addition,
  turn: Pick<ConversationTurn, "id" | "createdAt">,
): Promise<{ name: string; href: string } | undefined> {
  if (addition.kind === "task")
    return (await taskAdded(tasksOf(session), addition, turn)) ? TASKS : undefined;
  const { calendars } = await discoverCalendars(session);
  const found = await findAdded(session, calendars, turn.id);
  return (
    found && {
      name: found.calendar.title,
      href: `/calendar/week?${new URLSearchParams({ d: dateKey(startOf(addition.start as string)), event: encodeRef(found.url) })}`,
    }
  );
}
const TASKS = { name: "Tasks", href: "/tasks/inbox" };

/** A task or an event the owner asked for, as it would be written. Only their press adds it. */
export function AdditionCard({
  turn,
  addition,
  session,
}: {
  /** The message that asked for it. */
  turn: Pick<ConversationTurn, "id" | "createdAt">;
  addition: Addition;
  session: PodSession;
}) {
  const [state, setState] = useState<State>("checking");
  const [where, setWhere] = useState(TASKS);
  const { kind, title, start, end } = addition;
  const done = state === "added" || state === "existing";
  // Pressing again could undo what the owner has changed since in Calendar or Tasks.
  const latest = useRef({ session, addition, turn });
  useEffect(() => {
    let open = true;
    const { session, addition, turn } = latest.current;
    findExisting(session, addition, turn)
      .catch(() => undefined)
      .then((found) => {
        if (!open) return;
        if (found) setWhere(found);
        setState(found ? "existing" : "ready");
      });
    return () => {
      open = false;
    };
  }, []);
  const pressed = useRef(false);
  const place = useRef<HTMLParagraphElement>(null);
  // The button that had the focus is gone.
  useEffect(() => {
    if (done && pressed.current) place.current?.focus();
  }, [done]);
  const add = async () => {
    pressed.current = true;
    setState("adding");
    try {
      setState(await addTask(tasksOf(session), addition, turn.id, session.webId));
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
            <Button
              size="sm"
              disabled={state === "adding" || state === "checking"}
              onClick={() => void add()}
            >
              {state === "adding" ? "Adding…" : state === "failed" ? "Try again" : "Add to Tasks"}
            </Button>
          ) : (
            <AddToCalendar
              session={session}
              disabled={state === "checking"}
              entries={[
                {
                  source: turn.id,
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
            {state === "added" ? "Added to Tasks" : `Already in ${where.name}`}
          </p>
          <Link className="agent-proposal-link" href={where.href}>
            {kind === "task" ? "Open Tasks" : "Open in Calendar"}
          </Link>
        </footer>
      )}
    </article>
  );
}
