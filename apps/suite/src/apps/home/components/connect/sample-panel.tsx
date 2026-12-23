// AUTHORED-BY Claude Opus 5.6
"use client";
import { removeSampleData, type SampleRemoval } from "@jeswr/pod-connectors";
import { useEffect, useId, useRef, useState } from "react";
import type { PodSession } from "../../../../lib/session/pod-session";
import type { ConnectorEntry } from "../../lib/connect/catalogue";
import { withConnectorLock } from "../../lib/connect/import-lock";
import type { useConnectors } from "../../state/connectors";
import { createImportWriter } from "./import-service";

/** Invented examples, only when asked for. A real account has to say yes twice. */
export function AddSampleData({
  entry,
  demo,
  disabled,
  onAdd,
}: {
  entry: ConnectorEntry;
  demo: boolean;
  disabled: boolean;
  onAdd: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  return (
    <details>
      <summary>See an example with sample data</summary>
      <p>
        This adds invented examples to your pod, to show what {entry.name} data looks like. None of
        it is yours. You can remove it here afterwards.
      </p>
      {!demo && (
        <label className="hm-connect-check">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)}
          />
          I want invented examples in my pod
        </label>
      )}
      <button
        type="button"
        className="hm-connect-button hm-connect-secondary"
        disabled={disabled || (!demo && !agreed)}
        onClick={onAdd}
      >
        Add sample data
      </button>
    </details>
  );
}

const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);
function removalCopy({ removed, kept }: SampleRemoval): string {
  if (!kept.length) return "Sample data removed.";
  const reason = `${files(kept.length)} ${kept.length === 1 ? "was" : "were"} kept, because ${
    kept.length === 1 ? "it has" : "they have"
  } been changed or hold something else.`;
  return removed.length ? `Sample data removed. ${reason}` : reason;
}

export function RemoveSampleData({
  session,
  entry,
  urls,
  disabled,
  update,
}: {
  session: PodSession;
  entry: ConnectorEntry;
  /** What this browser recorded as sample data; each file is checked again before it goes. */
  urls: readonly string[];
  disabled: boolean;
  update: ReturnType<typeof useConnectors>[1];
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  const controller = useRef<AbortController | null>(null);
  const id = useId();
  useEffect(() => () => controller.current?.abort(), []);
  async function remove() {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    const { signal } = abort;
    setBusy(true);
    setMessage("Removing sample data…");
    try {
      const result = await withConnectorLock(session.storageUrl, entry.id, signal, async () => {
        const writer = createImportWriter(session, entry.id, signal);
        const removal = await removeSampleData(writer, urls, signal);
        update(entry.id, { type: "sample-removed", urls: removal.removed });
        return removal;
      });
      setMessage(removalCopy(result));
    } catch {
      if (signal.aborted) return;
      setMessage("Some sample data couldn't be removed. Check your connection and try again.");
    } finally {
      controller.current = null;
      if (!signal.aborted) {
        setBusy(false);
        // The button may have gone with the sample data; keep the reader where they were.
        status.current?.focus();
      }
    }
  }
  return (
    <section className="hm-connect-sample" aria-labelledby={id} hidden={!urls.length && !message}>
      <h2 id={id}>Sample data</h2>
      {urls.length > 0 && !busy && (
        <p>Your pod has invented {entry.name} examples in it. None of it is yours.</p>
      )}
      <p ref={status} tabIndex={-1} role="status">
        {message}
      </p>
      {urls.length > 0 && (
        <button
          type="button"
          className="hm-connect-button hm-connect-secondary"
          disabled={disabled || busy}
          onClick={() => void remove()}
        >
          Remove sample data
        </button>
      )}
    </section>
  );
}
