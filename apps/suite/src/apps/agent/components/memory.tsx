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
import { type FormEvent, useRef, useState } from "react";
import { ConflictError } from "../lib/client";
import { useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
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
  const work = useApprovalWork();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState("");
  const [forgetting, setForgetting] = useState<KeptMemory>();
  const [forgetError, setForgetError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const kept = query.status === "ready" ? loadedRecords(query.data) : [];
  const waiting =
    work.memories.status === "ready"
      ? waitingForOwner([], loadedRecords(work.memories.data)).memories.length
      : 0;
  const { signMemory } = createAgentSigner(session, client);
  const run = (task: () => Promise<void>, done: string, failure: string) =>
    void device.requireKey(() => {
      setBusy(true);
      setProblem("");
      setStatus("");
      void task()
        .then(
          () => setStatus(done),
          (error) =>
            setProblem(
              error instanceof ConflictError
                ? "It changed while you were looking at it. Check it and try again."
                : failure,
            ),
        )
        .finally(() => {
          setBusy(false);
          query.reload();
        });
    });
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
    );
  };
  const forget = async (memory: KeptMemory) => {
    setBusy(true);
    setForgetError("");
    setStatus("");
    try {
      await forgetMemory(client, memory);
      setForgetting(undefined);
      setStatus("Forgotten.");
    } catch (error) {
      setForgetError(
        error instanceof ConflictError
          ? "It changed while you were looking at it. Close this, check it and try again."
          : "Couldn't make your agent forget it. Try again.",
      );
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
      <p role="status" className={status ? "agent-muted" : "sr-only"}>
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
          <ul className="agent-requests" aria-label="What your agent remembers">
            {rows.map((row) => {
              const words = row.memory?.fact ?? UNREADABLE_MEMORY;
              return (
                <li key={row.id} className="agent-card">
                  <p className={row.memory ? "agent-plaintext agent-memory-fact" : undefined}>
                    {words}
                  </p>
                  <p className="agent-muted">
                    {row.memory ? (
                      <MemoryOrigin stored={row} />
                    ) : (
                      "It wasn't written in a way this app understands, so it can't show you what it says."
                    )}
                  </p>
                  {!row.approved && (
                    <p className="agent-notice" data-tone="warn">
                      Your agent isn't using this, because your approval of it no longer counts. The
                      device you approved it with may have been removed.
                    </p>
                  )}
                  <div className="agent-card-foot">
                    {!row.approved && row.memory && (
                      <Button
                        disabled={busy}
                        aria-label={`Keep using it: ${words}`}
                        onClick={() =>
                          run(
                            () => renewMemory(client, row, signMemory),
                            "Your agent can use that again.",
                            "Couldn't save your approval. Try again.",
                          )
                        }
                      >
                        Keep using it
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      disabled={busy}
                      aria-label={`Forget: ${words}`}
                      onClick={() => {
                        setForgetError("");
                        setForgetting(row);
                      }}
                    >
                      Forget
                    </Button>
                  </div>
                  {!row.memory && <MemoryFile stored={row} />}
                </li>
              );
            })}
          </ul>
        )}
      </QueryRows>
      <AlertDialog
        open={forgetting !== undefined}
        onOpenChange={(open) => {
          if (!open && !busy) setForgetting(undefined);
        }}
      >
        <AlertDialogContent className="agent-app" aria-busy={busy}>
          <AlertDialogTitle>Make your agent forget this?</AlertDialogTitle>
          <AlertDialogDescription>
            It will be deleted from your pod, and this can't be undone. Messages where you talked
            about it stay in Chat.
          </AlertDialogDescription>
          {forgetting && (
            <p className="agent-plaintext agent-memory-fact">
              {forgetting.memory?.fact ?? UNREADABLE_MEMORY}
            </p>
          )}
          {forgetError && <p role="alert">{forgetError}</p>}
          <div className="agent-row">
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => forgetting && void forget(forgetting)}
            >
              {busy ? "Forgetting…" : "Forget it"}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </Screen>
  );
}
