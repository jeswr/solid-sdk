// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { ArrowUp, X } from "lucide-react";
import { type RefObject, useEffect, useId, useState } from "react";
import { TURN_TEXT_LIMIT } from "../lib/conversation";

const COMMANDS = [
  ["/remember", "Remember something", "Kept once you approve it"],
  ["/propose", "Ask for a draft", "A message you can approve, change or decline"],
  ["/stop", "Stop the agent", "It does nothing more until you resume it"],
] as const;
type Command = (typeof COMMANDS)[number][0];

/** On a touch keyboard Return starts a new line, as in other messaging apps; the button sends. */
const touchKeyboard = () => matchMedia("(pointer: coarse) and (hover: none)").matches;

export function Composer({
  text,
  setText,
  input,
  about,
  clearAbout,
  send,
  recall,
  stop,
}: {
  text: string;
  setText(text: string): void;
  input: RefObject<HTMLTextAreaElement | null>;
  /** The request this message is about, in words. */
  about?: string | undefined;
  clearAbout(): void;
  send(): void;
  /** Bring the last message sent back into the empty box. */
  recall(): void;
  stop(): void;
}) {
  const id = useId();
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const typed = text.toLowerCase();
  const matches =
    dismissed || !/^\/[a-z]*$/.test(typed)
      ? []
      : COMMANDS.filter(([command]) => command.startsWith(typed));
  const open = matches.length > 0;
  const selected = Math.min(active, matches.length - 1);
  // The field grows with what is written, up to the limit that the stylesheet sets.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [text, input]);
  const pick = (command: Command) => {
    setActive(0);
    if (command === "/stop") {
      setText("");
      stop();
      return;
    }
    setText(`${command} `);
    input.current?.focus();
  };
  const counted = text.length >= TURN_TEXT_LIMIT - 1000;
  return (
    <form
      className="agent-composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {open && (
        <div id={`${id}-commands`} role="listbox" aria-label="Commands" className="agent-commands">
          {matches.map(([command, title, explanation], index) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys and Enter work from the message field
            <div
              key={command}
              id={`${id}-${command.slice(1)}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === selected}
              onPointerMove={() => setActive(index)}
              // Keep the keyboard, and the phone's, on the message field.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(command)}
            >
              <span>{command}</span>
              <span>
                {title}
                <small>{explanation}</small>
              </span>
            </div>
          ))}
        </div>
      )}
      {about && (
        <p className="agent-composer-about">
          <span>Changing: {about}</span>
          <IconButton
            size="icon-sm"
            variant="ghost"
            label="Stop changing this request"
            onClick={clearAbout}
          >
            <X size={14} aria-hidden="true" />
          </IconButton>
        </p>
      )}
      <div className="agent-composer-row">
        <label className="sr-only" htmlFor="agent-message">
          Message your agent
        </label>
        <textarea
          ref={input}
          id="agent-message"
          rows={1}
          value={text}
          maxLength={TURN_TEXT_LIMIT}
          placeholder="Message, or / for commands"
          aria-describedby={counted ? `${id}-count` : undefined}
          aria-autocomplete="list"
          aria-controls={open ? `${id}-commands` : undefined}
          aria-activedescendant={
            open
              ? `${id}-${(matches[selected] as (typeof COMMANDS)[number])[0].slice(1)}`
              : undefined
          }
          onChange={(event) => {
            setText(event.target.value);
            setDismissed(false);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (open) {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : matches.length - 1;
                setActive((selected + step) % matches.length);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setDismissed(true);
                return;
              }
              if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
                event.preventDefault();
                pick((matches[selected] as (typeof COMMANDS)[number])[0]);
                return;
              }
            }
            if (event.key === "ArrowUp" && !text) {
              event.preventDefault();
              recall();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey && !touchKeyboard()) {
              event.preventDefault();
              send();
            }
          }}
        />
        <IconButton type="submit" variant="default" label="Send message" disabled={!text.trim()}>
          <ArrowUp size={18} aria-hidden="true" />
        </IconButton>
      </div>
      {counted && (
        <small id={`${id}-count`} role="status">
          {text.length.toLocaleString("en-GB")} / {TURN_TEXT_LIMIT.toLocaleString("en-GB")}{" "}
          characters
        </small>
      )}
    </form>
  );
}
