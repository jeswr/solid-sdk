// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import { useLayoutEffect, useMemo, useState } from "react";
import { mailErrorMessage } from "../lib/client";
import { useMail } from "../state/mail-context";

/** Single and grouped saves both belong to this visit and this signed-in session. */
export function useFileAction() {
  const { client, session, account } = useMail();
  const [progress, setProgress] = useState("");
  // MailProvider gives each pod session its own client. A single pod may have several mailboxes.
  const owner = useMemo(
    () => ({
      client,
      account,
      active: undefined as AbortController | undefined,
      pending: new Map<string, string>(),
    }),
    [client, account],
  );
  useLayoutEffect(() => {
    setProgress("");
    return () => owner.active?.abort();
  }, [owner]);

  const run = async (work: (signal: AbortSignal, check: () => void) => Promise<void>) => {
    // A second press can come before the page shows the first one.
    if (owner.active && !owner.active.signal.aborted) return;
    const controller = new AbortController();
    owner.active = controller;
    const check = () => {
      // Sign-out can precede the render that unmounts this reader.
      if (session.active?.() === false) controller.abort();
      controller.signal.throwIfAborted();
    };
    try {
      check();
      await work(controller.signal, check);
    } catch (error) {
      if (!controller.signal.aborted && session.active?.() !== false)
        toast.error(mailErrorMessage(error));
    } finally {
      if (!controller.signal.aborted) {
        owner.active = undefined;
        setProgress("");
      }
    }
  };
  return { client, session, run, progress, setProgress, pending: owner.pending };
}
