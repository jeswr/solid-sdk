// AUTHORED-BY Claude Opus 5.6
"use client";
import { Bell, Flag, Rows3, User } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { Chip, ComposeContext } from "../../lib/compose/quick-add";
import {
  acceptSuggestion,
  anticipates,
  type Suggestion,
  type SuggestToken,
  suggestionsFor,
  tokenAt,
} from "../../lib/compose/suggest";
import { labelColour } from "../../lib/views/label-colours";
import { useTasks } from "../../state/tasks-context";
import { LabelDot } from "../label-chip";
import { ProjectDot } from "../project-dot";

function SuggestionIcon({ suggestion }: { suggestion: Suggestion }) {
  const { projects } = useTasks();
  if (suggestion.kind === "project")
    return (
      <ProjectDot
        colour={projects.find((project) => project.url === suggestion.id)?.tracker.color}
      />
    );
  if (suggestion.kind === "label")
    return <LabelDot colour={labelColour(suggestion.label, projects)} />;
  if (suggestion.kind === "section") return <Rows3 size={16} aria-hidden="true" />;
  if (suggestion.kind === "assignee") return <User size={16} aria-hidden="true" />;
  if (suggestion.kind === "reminder") return <Bell size={16} aria-hidden="true" />;
  return (
    <Flag
      className="tsk-flag"
      data-priority={suggestion.id.slice(1)}
      size={16}
      aria-hidden="true"
    />
  );
}

/** The words quick add understood, drawn behind the field so the text itself stays plain. */
function Highlights({ text, chips }: { text: string; chips: readonly Chip[] }) {
  const parts: { at: number; text: string; kind?: Chip["kind"] }[] = [];
  let cursor = 0;
  for (const chip of chips) {
    if (chip.span.start === chip.span.end || chip.span.start < cursor) continue;
    parts.push({ at: cursor, text: text.slice(cursor, chip.span.start) });
    parts.push({
      at: chip.span.start,
      text: text.slice(chip.span.start, chip.span.end),
      kind: chip.kind,
    });
    cursor = chip.span.end;
  }
  parts.push({ at: cursor, text: text.slice(cursor) });
  return parts.map((part) =>
    part.kind ? (
      <mark key={part.at} data-kind={part.kind}>
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

export function TitleField({
  id,
  label,
  placeholder,
  text,
  chips,
  context,
  invalid,
  describedBy,
  ref,
  onChange,
  onPick,
  onSubmit,
  onEscape,
  onPaste,
}: {
  id: string;
  label: string;
  placeholder: string;
  text: string;
  chips: readonly Chip[];
  context: Pick<ComposeContext, "projects" | "labels" | "sections" | "people">;
  invalid: boolean;
  describedBy: string | undefined;
  ref: Ref<HTMLTextAreaElement>;
  onChange: (text: string) => void;
  /** A project or label whose name cannot be typed as one word. */
  onPick: (suggestion: Suggestion) => void;
  onSubmit: () => void;
  onEscape: () => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => field.current as HTMLTextAreaElement);
  const listId = useId();
  const [token, setToken] = useState<SuggestToken>();
  /** The option chosen with the arrows or the pointer, if any. */
  const [chosen, setChosen] = useState<number>();
  const suggestions = token ? suggestionsFor(token, context) : [];
  const open = suggestions.length > 0;
  const first = suggestions[0];
  const current =
    chosen !== undefined
      ? suggestions[Math.min(chosen, suggestions.length - 1)]
      : token && first && anticipates(token, first)
        ? first
        : undefined;
  const locate = (element: HTMLTextAreaElement) => {
    setToken(
      element.selectionStart === element.selectionEnd
        ? tokenAt(element.value, element.selectionStart)
        : undefined,
    );
    setChosen(undefined);
  };
  const accept = (suggestion: Suggestion) => {
    const next = acceptSuggestion(text, token as SuggestToken, suggestion);
    onChange(next.text);
    if (!suggestion.insert) onPick(suggestion);
    setToken(undefined);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const keydown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const down = event.key === "ArrowDown";
        const from = current ? suggestions.indexOf(current) : down ? -1 : 0;
        setChosen((from + (down ? 1 : suggestions.length - 1)) % suggestions.length);
        return;
      }
      if (current && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        accept(current);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setToken(undefined);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    } else if (event.key === "Enter") {
      event.preventDefault();
      onSubmit();
    }
  };
  return (
    <div className="tsk-title-field">
      <label className="tsk-sr-only" htmlFor={id}>
        {label}
      </label>
      <div className="tsk-title-box">
        {/* In flow, so the field grows with the text; the textarea lies exactly over it. */}
        <div className="tsk-title-highlight" aria-hidden="true">
          {text ? <Highlights text={text} chips={chips} /> : placeholder}
          {"\u200b"}
        </div>
        <textarea
          id={id}
          ref={field}
          rows={1}
          placeholder={placeholder}
          value={text}
          enterKeyHint="done"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-activedescendant={
            open && current ? `${listId}-${suggestions.indexOf(current)}` : undefined
          }
          data-suggesting={open || undefined}
          onChange={(event) => {
            onChange(event.target.value.replace(/[\r\n]+/g, " "));
            locate(event.target);
          }}
          onClick={(event) => locate(event.currentTarget)}
          onBlur={() => setToken(undefined)}
          onKeyDown={keydown}
          onPaste={onPaste}
        />
      </div>
      <span className="tsk-sr-only" role="status">
        {open
          ? `${suggestions.length} ${suggestions.length === 1 ? "suggestion" : "suggestions"}, use the arrow keys`
          : ""}
      </span>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={
            {
              "#": "Projects",
              "/": "Sections",
              "+": "People",
              "@": "Labels",
              "!": "Priority and reminders",
            }[(token as SuggestToken).marker]
          }
          className="tsk-suggestions"
        >
          {suggestions.map((suggestion, index) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field keeps focus and handles the keys.
            <div
              key={suggestion.id}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={suggestion === current}
              onPointerMove={() => setChosen(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(suggestion)}
            >
              <SuggestionIcon suggestion={suggestion} />
              {suggestion.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
