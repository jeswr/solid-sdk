// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { X } from "lucide-react";
import { useId, useRef, useState } from "react";

/** Suggestions open below the field, which may sit at the bottom of what is on screen. */
const reveal = (list: HTMLElement | null) => list?.scrollIntoView?.({ block: "nearest" });
const same = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

/** Saving a restored form before focusing the field must also include the unfinished tag. */
export function withTypedTags(
  value: readonly string[],
  texts: readonly string[],
  suggestions: readonly string[],
) {
  const next = [...value];
  for (const text of texts) {
    const typed = text.trim().replace(/^#+/, "");
    // Typing "Reading" beside an existing "reading" means that tag.
    const tag = suggestions.find((known) => same(known, typed)) ?? typed;
    if (tag && !next.some((known) => same(known, tag))) next.push(tag);
  }
  return next;
}

/** For a dialog's `onEscapeKeyDown`: the first Escape closes the tag suggestions, not the dialog,
 * which hears the key before the field does. */
export function escapeSuggestionsFirst(event: KeyboardEvent) {
  if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))
    event.preventDefault();
}

/**
 * Tags as chips, with suggestions from tags already in use. Unlike the shared label picker,
 * anything typed can become a tag: Enter, a comma or leaving the field adds it.
 */
export function TagField({
  label,
  value,
  onChange,
  suggestions,
  placeholder,
  typing,
}: {
  label: string;
  value: readonly string[];
  onChange: (tags: string[]) => void;
  suggestions: readonly string[];
  placeholder?: string;
  typing?: { query: string; change(text: string): void };
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState("");
  const query = typing?.query ?? local;
  const setQuery = typing?.change ?? setLocal;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [announcement, setAnnouncement] = useState("");
  const wanted = query.trim().toLocaleLowerCase();
  const matches = suggestions
    .filter((tag) => {
      const name = tag.toLocaleLowerCase();
      // A tag typed in full needs no suggestion, which would only cover the buttons below.
      return !value.includes(tag) && name !== wanted && name.includes(wanted);
    })
    .sort(
      (a, b) =>
        Number(b.toLocaleLowerCase().startsWith(wanted)) -
        Number(a.toLocaleLowerCase().startsWith(wanted)),
    )
    .slice(0, 8);
  const showing = open && matches.length > 0;
  const add = (texts: readonly string[]) => {
    const next = withTypedTags(value, texts, suggestions);
    const added = next.slice(value.length);
    if (added.length) {
      onChange(next);
      setAnnouncement(`${added.join(", ")} added`);
    }
    setQuery("");
    setActive(-1);
    setOpen(false);
  };
  const remove = (tag: string) => {
    onChange(value.filter((item) => item !== tag));
    setAnnouncement(`${tag} removed`);
    input.current?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: closes the list when focus leaves the whole field
    <div
      className="suite-field suite-tags"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (query.trim()) add([query]);
        setOpen(false);
      }}
    >
      <label className="suite-label" htmlFor={id}>
        {label}
      </label>
      <div className="suite-tag-field">
        {value.map((tag) => (
          <span className="suite-tag" key={tag}>
            <span dir="auto" className="suite-tag-label">
              {tag}
            </span>
            <button
              type="button"
              className="suite-tag-remove"
              aria-label={`Remove ${tag}`}
              onClick={() => remove(tag)}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          className="suite-tag-query"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showing}
          aria-controls={showing ? `${id}-options` : undefined}
          aria-activedescendant={showing && active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="done"
          placeholder={value.length ? undefined : placeholder}
          value={query}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            const text = event.target.value;
            setOpen(true);
            setActive(-1);
            setAnnouncement("");
            if (/[,\n]/.test(text)) add(text.split(/[,\n]/));
            else setQuery(text);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
              event.preventDefault();
              setOpen(true);
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive((current) =>
                current < 0 && step < 0
                  ? matches.length - 1
                  : (current + step + matches.length) % matches.length,
              );
            } else if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
              const chosen = showing ? matches[active] : undefined;
              if (!chosen && !query.trim()) return;
              event.preventDefault();
              add([chosen ?? query]);
            } else if (event.key === "Escape" && showing) {
              event.preventDefault();
              setOpen(false);
            } else if (event.key === "Backspace" && !query) {
              const last = value.at(-1);
              if (last !== undefined) remove(last);
            }
          }}
        />
      </div>
      {showing && (
        // Over the content below, so closing the list never moves a button from under the pointer.
        <div ref={reveal} className="suite-tag-options absolute inset-x-0 top-full z-10">
          <div
            id={`${id}-options`}
            role="listbox"
            aria-label={`${label} suggestions`}
            className="suite-tag-list"
          >
            {matches.map((tag, index) => (
              // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the combobox
              // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox handles the keyboard
              <div
                key={tag}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === active}
                className="suite-menu-item"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => add([tag])}
              >
                {tag}
              </div>
            ))}
          </div>
        </div>
      )}
      <span className="suite-sr-only" role="status">
        {announcement}
      </span>
    </div>
  );
}
