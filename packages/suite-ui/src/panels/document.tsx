// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { useId } from "react";
import { Button } from "../components/ui/button.js";
import { Textarea } from "../components/ui/textarea.js";
import { PanelContent, type PanelProps, usePanelRows } from "./shared.js";

export interface OutlineHeading {
  id: string;
  title: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
}

export interface DocumentOutlineProps extends PanelProps {
  headings: readonly OutlineHeading[];
  currentId?: string;
  /** Move the editor selection to this heading. */
  onSelect: (id: string) => void;
}

export function DocumentOutline(props: DocumentOutlineProps) {
  const t = useT();
  const { headings, currentId, onSelect } = props;
  const row = usePanelRows(
    headings.map((item) => item.id),
    currentId,
  );
  return (
    <nav className="suite-panel" aria-label={t("document.outline")}>
      <h2>{t("document.outline")}</h2>
      <PanelContent panel={props}>
        {headings.length === 0 ? (
          <p role="status">{t("document.noHeadings")}</p>
        ) : (
          <ol className="suite-panel-list">
            {headings.map(({ id, title, level }) => (
              <li key={id} style={{ paddingInlineStart: `min(${level - 1}em, 25%)` }}>
                <button
                  type="button"
                  {...row(id)}
                  aria-current={id === currentId ? "location" : undefined}
                  onClick={() => onSelect(id)}
                >
                  <bdi>{title.trim() || t("document.untitled")}</bdi>
                </button>
              </li>
            ))}
          </ol>
        )}
      </PanelContent>
    </nav>
  );
}

export interface ThreadMessage {
  id: string;
  author: string;
  /** A localized display time, formatted by the caller. */
  time?: string;
  body: string;
  onEdit?: () => void;
  onDelete?: () => void;
}

export interface CommentThreadProps extends PanelProps {
  /** Root comment followed by replies. */
  messages: readonly ThreadMessage[];
  label?: string;
  quote?: string;
  onSelect?: () => void;
  resolved?: boolean;
  onResolveChange?: (resolved: boolean) => void;
  onCopyLink?: () => void;
  composer?: {
    value: string;
    onChange: (text: string) => void;
    onSubmit: (text: string) => void;
    disabled?: boolean;
  };
}

export function CommentThread(props: CommentThreadProps) {
  const t = useT();
  const {
    messages,
    label,
    quote,
    onSelect,
    resolved = false,
    onResolveChange,
    onCopyLink,
    composer,
    readOnly,
  } = props;
  const inputId = useId();
  return (
    <article className="suite-panel" aria-label={label ?? t("document.thread")}>
      <PanelContent panel={props}>
        {quote && (
          <blockquote>
            {onSelect ? (
              <Button variant="ghost" onClick={onSelect}>
                <bdi>{quote}</bdi>
              </Button>
            ) : (
              <bdi>{quote}</bdi>
            )}
          </blockquote>
        )}
        {resolved && <p role="status">{t("document.resolved")}</p>}
        {messages.length === 0 ? (
          <p role="status">{t("document.noComments")}</p>
        ) : (
          <ol className="suite-panel-list">
            {messages.map(({ id, author, time, body, onEdit, onDelete }) => (
              <li key={id}>
                <div className="suite-panel-actions">
                  <strong>
                    <bdi>{author}</bdi>
                  </strong>
                  {time && <span className="suite-panel-meta">{time}</span>}
                </div>
                <p className="suite-panel-message" dir="auto">
                  {body}
                </p>
                {!readOnly && (onEdit || onDelete) && (
                  <div className="suite-panel-actions">
                    {onEdit && (
                      <Button size="sm" variant="outline" onClick={onEdit}>
                        {t("document.edit", { name: author })}
                      </Button>
                    )}
                    {onDelete && (
                      <Button size="sm" variant="outline" onClick={onDelete}>
                        {t("document.delete", { name: author })}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {!readOnly && !resolved && composer && (
          <>
            <label htmlFor={inputId}>
              {messages.length ? t("document.replyText") : t("document.commentText")}
              <Textarea
                id={inputId}
                value={composer.value}
                disabled={composer.disabled}
                dir="auto"
                onChange={(event) => composer.onChange(event.target.value)}
              />
            </label>
            <Button
              disabled={composer.disabled || !composer.value.trim()}
              onClick={() => composer.onSubmit(composer.value)}
            >
              {messages.length ? t("document.reply") : t("document.comment")}
            </Button>
          </>
        )}
        <div className="suite-panel-actions">
          {!readOnly && onResolveChange && messages.length > 0 && (
            <Button variant="outline" onClick={() => onResolveChange(!resolved)}>
              {resolved ? t("document.reopen") : t("document.resolve")}
            </Button>
          )}
          {onCopyLink && (
            <Button variant="outline" onClick={onCopyLink}>
              {t("common.copyLink")}
            </Button>
          )}
        </div>
      </PanelContent>
    </article>
  );
}

export interface VersionEntry {
  id: string;
  time: string;
  author: string;
  name?: string;
  current?: boolean;
  /** Adjacent entries with the same host-formatted date heading form a group. */
  group?: string;
}

export interface VersionHistoryPanelProps extends PanelProps {
  versions: readonly VersionEntry[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onNameCurrent?: () => void;
  onCompare?: (id: string) => void;
  onRestore?: (id: string) => void;
  onCopy?: (id: string) => void;
}

export function VersionHistoryPanel(props: VersionHistoryPanelProps) {
  const t = useT();
  const { versions, selectedId, onSelect, onNameCurrent, onCompare, onRestore, onCopy, readOnly } =
    props;
  const selected = versions.find((entry) => entry.id === selectedId);
  const row = usePanelRows(
    versions.map((entry) => entry.id),
    selectedId,
  );
  return (
    <section className="suite-panel" aria-label={t("document.history")}>
      <h2>{t("document.history")}</h2>
      <PanelContent panel={props}>
        {!readOnly && onNameCurrent && (
          <Button variant="outline" onClick={onNameCurrent}>
            {t("document.nameVersion")}
          </Button>
        )}
        {versions.length === 0 ? (
          <p role="status">{t("document.noVersions")}</p>
        ) : (
          <ol className="suite-panel-list">
            {versions.map(({ id, author, time, current, name, group }, i) => (
              <li key={id}>
                {group && group !== versions[i - 1]?.group && <h3>{group}</h3>}
                <button
                  type="button"
                  {...row(id)}
                  aria-pressed={id === selectedId}
                  onClick={() => onSelect(id)}
                >
                  {current && <strong>{t("document.current")}</strong>}
                  {name && <bdi>{name}</bdi>}
                  <span>
                    {time} · <bdi>{author}</bdi>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {selected && (
          <div className="suite-panel-actions">
            {!selected.current && onCompare && (
              <Button variant="outline" onClick={() => onCompare(selected.id)}>
                {t("document.compare")}
              </Button>
            )}
            {!readOnly && !selected.current && onRestore && (
              <Button onClick={() => onRestore(selected.id)}>{t("document.restore")}</Button>
            )}
            {!readOnly && onCopy && (
              <Button variant="outline" onClick={() => onCopy(selected.id)}>
                {t("document.copy")}
              </Button>
            )}
          </div>
        )}
      </PanelContent>
    </section>
  );
}
