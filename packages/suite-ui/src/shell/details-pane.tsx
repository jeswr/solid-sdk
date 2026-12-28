// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { X } from "lucide-react";
import { type ReactNode, useId } from "react";
import { IconButton } from "../components/ui/icon-button.js";
import { useShellNames } from "./names.js";

export interface DetailsPaneProps {
  title: string;
  preview?: ReactNode;
  metadata?: readonly { label: string; value: ReactNode }[];
  access?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  onClose?: (() => void) | undefined;
  /** The content brings its own heading and close button; `title` still names the region. */
  bare?: boolean;
  /** False when the surface around the pane already shows `title`. */
  heading?: boolean;
}

export function DetailsPane({
  title,
  preview,
  metadata = [],
  access,
  actions,
  children,
  onClose,
  bare = false,
  heading = true,
}: DetailsPaneProps) {
  const titleId = useId();
  const t = useT();
  const names = useShellNames();
  if (bare)
    return (
      <aside className="suite-details-pane" data-bare="" aria-label={title}>
        {children}
      </aside>
    );
  return (
    <aside
      className="suite-details-pane"
      {...(heading ? { "aria-labelledby": titleId } : { "aria-label": title })}
    >
      {heading && (
        <div className="suite-details-heading">
          <h2 id={titleId}>{title}</h2>
          {onClose && (
            <IconButton
              variant="ghost"
              type="button"
              data-slot="details-pane-close"
              className="suite-shell-icon-button"
              onClick={onClose}
              label={names.close(t("shell.details"))}
            >
              <X size={20} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      )}
      {preview}
      {metadata.length > 0 && (
        <dl className="suite-details-metadata">
          {metadata.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {access && (
        <section aria-label="Who has access">
          <h3>Who has access</h3>
          {access}
        </section>
      )}
      {actions && <div className="suite-details-actions">{actions}</div>}
      {children}
    </aside>
  );
}
