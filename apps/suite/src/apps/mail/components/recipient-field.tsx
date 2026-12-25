// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Input } from "@jeswr/suite-ui";
import { type ComponentProps, useId, useMemo, useState } from "react";
import { AddressError, rankRecipients } from "../lib/address";
import type { People } from "../state/people";

/** The address being typed: the text after the last separator outside quotes. */
export function currentToken(value: string): { start: number; query: string } {
  let quoted = false;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "," || char === ";" || char === "\n")) start = i + 1;
  }
  return { start, query: value.slice(start).trim() };
}
export function suggestionsFor(value: string, people: People, limit = 6) {
  const { query } = currentToken(value);
  if (!query) return [];
  try {
    return rankRecipients(query, people.contacts, people.recent, limit);
  } catch (error) {
    if (error instanceof AddressError) return [];
    throw error;
  }
}

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange"> & {
  id: string;
  value: string;
  onValueChange: (value: string) => void;
  people: People;
};

/**
 * An address field that suggests people from Contacts and recent mail for the address being typed.
 * Arrow keys move through suggestions, Enter or Tab accepts one, Escape closes the list.
 */
export function RecipientField({ id, value, onValueChange, people, ...rest }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const suggestions = useMemo(() => suggestionsFor(value, people), [value, people]);
  const shown = open && suggestions.length > 0;
  const accept = (email: string) => {
    // A read-only (busy) field never changes, by keyboard or by click.
    if (rest.readOnly) return;
    const { start } = currentToken(value);
    const before = value.slice(0, start).trimEnd();
    onValueChange(`${before ? `${before} ` : ""}${email}, `);
    setOpen(false);
  };
  return (
    <div className="mail-recipient">
      <Input
        {...rest}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (!shown || rest.readOnly) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((active + step + suggestions.length) % suggestions.length);
          } else if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            accept((suggestions[active] ?? suggestions[0])?.email as string);
          } else if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
          }
        }}
      />
      <div
        id={listId}
        role="listbox"
        aria-label="Suggestions"
        className="mail-suggestions"
        hidden={!shown}
      >
        {shown &&
          suggestions.map((person, index) => (
            <button
              type="button"
              key={person.email}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              // Keeps focus in the field, so blur doesn't close the list before the click.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(person.email)}
            >
              {person.name ? (
                <>
                  <strong>{person.name}</strong> <span className="mail-muted">{person.email}</span>
                </>
              ) : (
                person.email
              )}
            </button>
          ))}
      </div>
    </div>
  );
}
