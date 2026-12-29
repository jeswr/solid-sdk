// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";

/**
 * The exact access an approval grants, from `previewDecision`: every place and the role it gets.
 * The review sheet sends this preview as `decide`'s expected pin, so what is listed here is what
 * is shared, or nothing is.
 */

import type { DecisionPreview } from "@jeswr/pod-access/requests-solid";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useId, useRef } from "react";
import { relativePath } from "../../lib/permissions/view";
import { PREVIEW_CHANGED, targetRoleText } from "../../lib/requests/model";
import { sharedPictures } from "../../lib/requests/pictures";
import { SharedPictures } from "./shared-pictures";

export const PREVIEW_LOADING = "Checking exactly what will be shared…";
export const PREVIEW_SCOPE = "Only the places listed are shared.";
/** A folder role is written for the folder and everything inside it, including later additions. */
export const PREVIEW_FOLDER_SCOPE =
  "A folder includes everything inside it, including items added later. Only the places listed are shared.";

export function PreviewTargets({
  preview,
  label,
  except = [],
}: {
  preview: DecisionPreview;
  label: string;
  /** Places the sheet shows elsewhere already. */
  except?: readonly string[];
}) {
  const targets = preview.targets.filter(({ url }) => !except.includes(url));
  return (
    <ul className="hm-request-targets" aria-label={label}>
      {targets.map((target) => (
        <li key={target.url}>
          <span className="hm-request-target">{relativePath(target.url, preview.storage)}</span>
          <span className="hm-request-muted">{targetRoleText(target.role)}</span>
        </li>
      ))}
    </ul>
  );
}

export interface PreviewPanelProps {
  /** The heading: what sharing (or finishing) grants. */
  title: string;
  preview?: DecisionPreview | undefined;
  /** A plain-language reason the preview couldn't be read; approving waits for a preview. */
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
  /** The preview the owner confirmed before `decide` found the access had changed. */
  previous?: DecisionPreview | undefined;
  /** The one file or folder asked for: only what its app shares with it is shown. */
  asked?: string | undefined;
  /** Every file or folder the request names. Pictures its app adds to them are shown. */
  requested?: readonly string[] | undefined;
}
/** The other files that approving covers: pictures to see, and the rest for whoever wants to know. */
function AlsoShared({ preview, asked }: { preview: DecisionPreview; asked: string }) {
  const shown = [asked, ...sharedPictures(preview.targets, [asked])];
  const others = preview.targets.filter(({ url }) => !shown.includes(url)).length;
  return (
    <>
      <SharedPictures preview={preview} requested={[asked]} />
      {others > 0 && (
        <details className="hm-request-also">
          <summary>
            Also shares {others} {others === 1 ? "part" : "parts"} needed to open it
          </summary>
          <PreviewTargets preview={preview} label="Also shared" except={shown} />
        </details>
      )}
    </>
  );
}

export function PreviewPanel({
  title,
  preview,
  error,
  onRetry,
  previous,
  asked,
  requested,
}: PreviewPanelProps) {
  const headingId = useId();
  const changed = useRef<HTMLDivElement>(null);
  // The button that was pressed is disabled while the new preview loads: put focus on what
  // changed instead of losing it.
  useEffect(() => {
    if (previous) changed.current?.focus();
  }, [previous]);
  if (asked && preview && !previous) return <AlsoShared preview={preview} asked={asked} />;
  return (
    <section className="hm-request-preview" aria-labelledby={headingId}>
      <h3 id={headingId}>{title}</h3>
      {/* Mounted empty, then filled: a live region inserted with its text is often not read. */}
      <div
        role="status"
        ref={changed}
        tabIndex={-1}
        className={previous ? "hm-request-changed" : undefined}
      >
        {previous && (
          <>
            <p>{PREVIEW_CHANGED}</p>
            <p className="hm-request-muted">Before</p>
            <PreviewTargets preview={previous} label="Before" />
            <p className="hm-request-muted">Now</p>
          </>
        )}
      </div>
      {preview ? (
        <>
          <PreviewTargets preview={preview} label={previous ? "Now" : title} />
          {requested && requested.length > 0 && (
            <SharedPictures preview={preview} requested={requested} />
          )}
          <p className="hm-request-muted">
            {preview.targets.some((target) => target.url.endsWith("/"))
              ? PREVIEW_FOLDER_SCOPE
              : PREVIEW_SCOPE}
          </p>
        </>
      ) : error ? (
        <div className="hm-request-note">
          <p role="alert" className="hm-request-error">
            {error}
          </p>
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Check again
            </Button>
          )}
        </div>
      ) : (
        <p role="status" className="hm-request-muted">
          {PREVIEW_LOADING}
        </p>
      )}
    </section>
  );
}
