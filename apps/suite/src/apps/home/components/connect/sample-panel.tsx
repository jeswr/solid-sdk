// AUTHORED-BY Claude Opus 5.6
"use client";
import { removeSampleData, type SampleDocument, type SampleRemoval } from "@jeswr/pod-connectors";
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
function removalCopy({ removed, kept, changed }: SampleRemoval): string {
  const own = changed.some(({ mixed }) => mixed) ? " Everything that isn't an example stays." : "";
  if (changed.length)
    return `${files(changed.length)} of sample data ${changed.length === 1 ? "is" : "are"} not as we added ${
      changed.length === 1 ? "it" : "them"
    }, so your own changes may be in there. ${
      own
        ? `Remove the examples in ${changed.length === 1 ? "it" : "them"} too?${own}`
        : `Remove ${changed.length === 1 ? "it" : "them"} too?`
    }`;
  if (!kept.length) return "Sample data removed.";
  const reason = `${files(kept.length)} ${kept.length === 1 ? "was" : "were"} kept, because ${
    kept.length === 1 ? "it" : "they"
  } may hold something else too.`;
  return removed.length ? `Sample data removed. ${reason}` : reason;
}

export function RemoveSampleData({
  session,
  entry,
  documents,
  disabled,
  update,
}: {
  session: PodSession;
  entry: ConnectorEntry;
  /** What this browser recorded as sample data; each file is checked again before it goes. */
  documents: readonly SampleDocument[];
  disabled: boolean;
  update: ReturnType<typeof useConnectors>[1];
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  /** Sample files that somebody may have edited, in the version the question is about. */
  const [changed, setChanged] = useState<readonly SampleDocument[]>([]);
  const status = useRef<HTMLParagraphElement>(null);
  const controller = useRef<AbortController | null>(null);
  const id = useId();
  useEffect(() => () => controller.current?.abort(), []);
  async function remove(chosen: readonly SampleDocument[]) {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    const { signal } = abort;
    setBusy(true);
    setChanged([]);
    setMessage("Removing sample data…");
    try {
      const result = await withConnectorLock(session.storageUrl, entry.id, signal, async () => {
        const writer = createImportWriter(session, entry.id, signal);
        const removal = await removeSampleData(writer, chosen, signal);
        update(entry.id, { type: "sample-removed", urls: removal.removed });
        return removal;
      });
      setChanged(result.changed);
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
    <section
      className="hm-connect-sample"
      aria-labelledby={id}
      hidden={!documents.length && !message}
    >
      <h2 id={id}>Sample data</h2>
      {documents.length > 0 && !busy && !changed.length && (
        <p>Your pod has invented {entry.name} examples in it.</p>
      )}
      <p ref={status} tabIndex={-1} role="status">
        {message}
      </p>
      {documents.length > 0 && (
        <div className="hm-connect-actions">
          {changed.length > 0 ? (
            <>
              <button
                type="button"
                className="hm-connect-button"
                disabled={disabled || busy}
                onClick={() => {
                  setChanged([]);
                  setMessage(`Kept ${files(changed.length)}.`);
                  status.current?.focus();
                }}
              >
                Keep {changed.length === 1 ? "it" : "them"}
              </button>
              <button
                type="button"
                className="hm-connect-button hm-connect-secondary"
                disabled={disabled || busy}
                onClick={() => void remove(changed)}
              >
                {changed.some(({ mixed }) => mixed)
                  ? "Remove the examples"
                  : "Remove with the changes"}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="hm-connect-button hm-connect-secondary"
              disabled={disabled || busy}
              onClick={() => void remove(documents)}
            >
              Remove sample data
            </button>
          )}
        </div>
      )}
    </section>
  );
}
