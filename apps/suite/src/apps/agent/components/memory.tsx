// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Input,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { useLeftUnsaved } from "../../../shell/unsaved/use-left-unsaved";
import { ConflictError } from "../lib/client";
import { useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { memoryCategoryLabel } from "../lib/mandate-rules";
import {
  addMemory,
  factProblem,
  forgetMemory,
  type KeptMemory,
  readMemories,
  renewMemory,
  waitingForOwner,
} from "../lib/memory";
import { loadedRecords } from "../lib/readers";
import { createAgentSigner } from "../lib/sign";
import { useApprovalWork } from "../lib/use-queue";
import { createAgentVerifier } from "../lib/verify";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { MemoryFile, MemoryOrigin, MemoryPermission, UNREADABLE_MEMORY } from "./memories";
import { QueryRows, Screen } from "./states";

const words = (row: KeptMemory) => row.memory?.fact ?? UNREADABLE_MEMORY;

/** What the agent uses, and apart from it what is only in the folder: that is never the owner's. */
function MemoryLists({
  rows,
  busy,
  onForget,
  onApprove,
}: {
  rows: readonly KeptMemory[];
  busy: boolean;
  onForget(row: KeptMemory): void;
  onApprove(row: KeptMemory): void;
}) {
  const approved = rows.filter((row) => row.approved);
  const others = rows.filter((row) => !row.approved);
  const text = (row: KeptMemory) => (
    <p className={row.memory ? "agent-plaintext agent-memory-fact" : undefined}>{words(row)}</p>
  );
  const unreadable = (row: KeptMemory) =>
    !row.memory &&
    "It wasn't written in a way this app understands, so it can't show you what it says.";
  return (
    <>
      {approved.length > 0 ? (
        <ul className="agent-requests" aria-label="What your agent remembers">
          {approved.map((row) => (
            <li key={row.id} className="agent-card">
              {text(row)}
              <p className="agent-muted">
                {unreadable(row) || <MemoryOrigin stored={row} approved />}
              </p>
              <div className="agent-card-foot">
                <Button
                  variant="outline"
                  disabled={busy}
                  aria-label={`Forget: ${words(row)}`}
                  onClick={() => onForget(row)}
                >
                  Forget
                </Button>
              </div>
              {!row.memory && <MemoryFile stored={row} />}
            </li>
          ))}
        </ul>
      ) : (
        <p className="agent-muted">Your agent isn't using any memories.</p>
      )}
      {others.length > 0 && (
        <section className="agent-section" aria-labelledby="agent-memory-ignored">
          <h2 id="agent-memory-ignored">Not approved</h2>
          <p className="agent-muted">
            Your agent ignores these. Another app may have put them in your pod, or the device you
            approved them on may have been removed.
          </p>
          <ul className="agent-requests" aria-labelledby="agent-memory-ignored">
            {others.map((row) => (
              <li key={row.id} className="agent-card">
                {text(row)}
                <p className="agent-muted">
                  {row.refused
                    ? row.refusedByOwner
                      ? "You turned this down or had it forgotten, and something has put it back. If you do want it remembered, type it again above."
                      : "Something in your pod says you turned this down, but that can't be checked. Your agent doesn't use it. If you do want it remembered, type it again above."
                    : unreadable(row) ||
                      `Approve it only if it is true and you want your agent to use it. It would be kept with: ${row.memory?.categories.map(memoryCategoryLabel).join(", ")}.`}
                </p>
                <div className="agent-card-foot">
                  {row.memory && !row.refused && (
                    <Button
                      disabled={busy}
                      aria-label={`Approve: ${words(row)}`}
                      onClick={() => onApprove(row)}
                    >
                      Approve
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={busy}
                    aria-label={`Delete: ${words(row)}`}
                    onClick={() => onForget(row)}
                  >
                    Delete
                  </Button>
                </div>
                {!row.memory && <MemoryFile stored={row} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** What the agent remembers: every memory in the owner's words, and a way to add or end one. */
export function MemoryScreen() {
  const { client, session } = useAgentWorkspace();
  const device = useApprovalDevice();
  const query = useSteady(
    useAgentQuery(client.paths.memory, (c) =>
      readMemories(c, session.webId, createAgentVerifier(session)),
    ),
    client.paths.memory,
  );
  const leftUnsaved = useLeftUnsaved(session);
  const work = useApprovalWork();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState("");
  const [forgetting, setForgetting] = useState<KeptMemory>();
  const [forgetError, setForgetError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLElement>(null);
  // Every button waits while a change is saved, so the one that was pressed loses the focus.
  const next = useRef<HTMLElement>(null);
  useEffect(() => {
    if (busy || !next.current) return;
    next.current.focus();
    next.current = null;
  }, [busy]);
  const kept = query.status === "ready" ? loadedRecords(query.data) : [];
  const verifier = createAgentVerifier(session);
  const waiting =
    work.memories.status === "ready"
      ? waitingForOwner([], loadedRecords(work.memories.data)).memories.length
      : 0;
  const { signMemory } = createAgentSigner(session, client);
  const run = (
    task: () => Promise<void>,
    done: string,
    failure: string,
    place: RefObject<HTMLElement | null>,
  ) => {
    const pressed = document.activeElement as HTMLElement | null;
    void device.requireKey(() => {
      setBusy(true);
      setProblem("");
      setStatus("");
      void task()
        .then(
          () => {
            next.current = place.current;
            setStatus(done);
          },
          (error) => {
            next.current = pressed;
            setProblem(
              error instanceof ConflictError
                ? "It changed while you were looking at it. Check it and try again."
                : failure,
            );
            leftUnsaved({
              app: "Agent",
              what: "agent's memory",
              detail: "Open Memory in Agent and tell it again.",
            });
          },
        )
        .finally(() => {
          setBusy(false);
          query.reload();
        });
    });
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const fact = text.trim();
    const refusal = await factProblem(fact, kept);
    if (refusal) {
      setStatus("");
      setProblem(refusal);
      input.current?.focus();
      return;
    }
    run(
      async () => {
        await addMemory(client, session.webId, fact, signMemory);
        setText("");
      },
      "Your agent will remember that.",
      "Couldn't save that. Your agent may not be set up yet. Try again.",
      input,
    );
  };
  const ask = (memory: KeptMemory) => {
    setForgetError("");
    setForgetting(memory);
  };
  // Without a key here, nothing can be signed that would keep a memory from coming back.
  const signed = device.status === "ready";
  const deleteOnly = !signed && device.status !== "checking" && !forgetting?.refusedByOwner;
  const forget = async (memory: KeptMemory) => {
    setBusy(true);
    setForgetError("");
    setStatus("");
    try {
      await forgetMemory(client, memory, verifier, signed ? signMemory : undefined);
      opener.current = said.current;
      setForgetting(undefined);
      setStatus(memory.approved && signed ? "Forgotten." : "Deleted.");
    } catch (error) {
      setForgetError(
        error instanceof ConflictError
          ? "It changed while you were looking at it. Close this, check it and try again."
          : memory.approved
            ? "Couldn't make your agent forget it. Try again."
            : "Couldn't delete it. Try again.",
      );
      leftUnsaved({
        app: "Agent",
        act: "delete",
        what: "agent's memory",
        detail: "Your agent may still use it. Open Memory in Agent to try again.",
      });
    } finally {
      setBusy(false);
      query.reload();
    }
  };
  return (
    <Screen
      title="Memory"
      lead="What your agent remembers about you. It uses these when it answers you and plans your days."
    >
      <form className="agent-card agent-remember" onSubmit={(event) => void add(event)}>
        <label htmlFor="agent-remember">Tell your agent something to remember</label>
        <div className="agent-remember-row">
          <Input
            id="agent-remember"
            ref={input}
            value={text}
            autoComplete="off"
            placeholder="I prefer trains to flying"
            aria-invalid={problem ? true : undefined}
            aria-describedby="agent-remember-help"
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" disabled={busy || !text.trim()}>
            Remember
          </Button>
        </div>
        <p id="agent-remember-help" className="agent-muted">
          It is kept in your pod, in your own words.
        </p>
        {problem && (
          <p role="alert" className="agent-notice" data-tone="bad">
            {problem}
          </p>
        )}
      </form>
      <p
        ref={said}
        role="status"
        tabIndex={-1}
        className={status ? "agent-muted agent-focus-target" : "sr-only"}
      >
        {status}
      </p>
      {waiting > 0 && (
        <p className="agent-notice">
          {waiting === 1
            ? "One more thing is waiting for your approval."
            : `${waiting} more things are waiting for your approval.`}{" "}
          <Link href="/agent/approvals">See what it wants to remember</Link>
        </p>
      )}
      <MemoryPermission memories={kept} />
      <QueryRows
        query={query}
        empty={{
          title: "Nothing remembered yet",
          body: "Tell your agent something above, or start a message in Chat with /remember. It only keeps what you approve.",
        }}
      >
        {(rows) => (
          <MemoryLists
            rows={rows}
            busy={busy}
            onForget={(row) => {
              opener.current = document.activeElement as HTMLElement | null;
              ask(row);
            }}
            onApprove={(row) =>
              run(
                () => renewMemory(client, row, signMemory),
                "Your agent will remember that.",
                "Couldn't save your approval. Try again.",
                said,
              )
            }
          />
        )}
      </QueryRows>
      <AlertDialog
        open={forgetting !== undefined}
        onOpenChange={(open) => {
          if (!open && !busy) setForgetting(undefined);
        }}
      >
        <AlertDialogContent
          className="agent-app"
          aria-busy={busy}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          {forgetting && (
            <>
              <AlertDialogTitle>
                {forgetting.approved ? "Make your agent forget this?" : "Delete this?"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                It will be deleted from your pod, and this can't be undone.
                {forgetting.approved && " Messages where you talked about it stay in Chat."}
              </AlertDialogDescription>
              <p className="agent-plaintext agent-memory-fact">{words(forgetting)}</p>
              {deleteOnly && (
                <p className="agent-notice" data-tone="warn">
                  This device isn't set up to approve things, so it can only delete the file. If a
                  backup or another app puts the file back, your agent could use it again. Set up
                  this device first to rule that out.
                </p>
              )}
              {forgetError && <p role="alert">{forgetError}</p>}
              <div className="agent-row">
                <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
                {deleteOnly && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setForgetting(undefined);
                      void device.requireKey(() => ask(forgetting));
                    }}
                  >
                    Set up this device
                  </Button>
                )}
                <Button
                  variant="destructive"
                  disabled={busy || device.status === "checking"}
                  onClick={() => void forget(forgetting)}
                >
                  {busy
                    ? "Deleting…"
                    : deleteOnly
                      ? "Only delete it"
                      : forgetting.approved
                        ? "Forget it"
                        : "Delete it"}
                </Button>
              </div>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </Screen>
  );
}
