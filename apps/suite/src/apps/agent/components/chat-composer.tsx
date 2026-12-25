// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { ArrowUp, Mic, Paperclip, Square, X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { useDictation } from "../../tasks/components/composer/use-dictation";
import { MAX_FILES, PICKER_KINDS } from "../lib/attachments";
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
  files,
  count,
  busy,
  add,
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
  /** The files that go with it, as shown above the words. */
  files: ReactNode;
  count: number;
  /** More files are being made ready. */
  busy: boolean;
  add(files: File[]): void;
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const over = count - MAX_FILES;
  // Sent while still speaking, a message waits for the last words.
  const sending = useRef(false);
  const [complete, setComplete] = useState(false);
  // Only where the browser turns speech into words on this device: the sound goes nowhere else.
  const dictation = useDictation((words) => {
    setText([text.trimEnd(), words].filter(Boolean).join(" ").slice(0, TURN_TEXT_LIMIT));
    setComplete(sending.current);
    input.current?.focus();
  });
  // Tasks has the same button, and its words for what went wrong.
  const heard = dictation.message.replaceAll("task", "message");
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
  const submit = () => {
    if (dictation.listening) {
      sending.current = true;
      dictation.toggle();
    } else send();
  };
  useEffect(() => {
    if (!dictation.listening) sending.current = false;
  }, [dictation.listening]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, with the last words in the box
  useEffect(() => {
    if (!complete) return;
    setComplete(false);
    send();
  }, [complete]);
  const counted = text.length >= TURN_TEXT_LIMIT - 1000;
  return (
    <form
      className="agent-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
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
      {files}
      {over > 0 && (
        <p id={`${id}-over`} role="alert" className="agent-composer-over">
          A message can bring {MAX_FILES} files. Remove {over} to send it.
        </p>
      )}
      <div className="agent-composer-row">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={PICKER_KINDS}
          aria-label="Choose pictures or files"
          onChange={({ currentTarget }) => {
            const chosen = [...(currentTarget.files ?? [])];
            currentTarget.value = "";
            add(chosen);
          }}
        />
        <IconButton
          type="button"
          variant="ghost"
          label="Add pictures or files"
          onClick={() => picker.current?.click()}
        >
          <Paperclip size={18} aria-hidden="true" />
        </IconButton>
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
          onPaste={(event) => {
            const { files: pasted, types } = event.clipboardData;
            // Words copied from a document can bring a picture of themselves. They stay words.
            // A file copied from a folder can bring its own name, which is no message.
            const lines = event.clipboardData.getData("text/plain").split(/[\r\n]+/);
            const called = [...pasted].map(({ name }) => name);
            const named = lines.every((line) => called.some((name) => line.trim().endsWith(name)));
            if (!pasted.length || (types.includes("text/plain") && !named)) return;
            event.preventDefault();
            add([...pasted]);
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
            if (event.key === "ArrowUp" && !text && !count) {
              event.preventDefault();
              recall();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey && !touchKeyboard()) {
              event.preventDefault();
              submit();
            }
          }}
        />
        {dictation.available && (
          <IconButton
            type="button"
            variant="ghost"
            label={dictation.listening ? "Stop listening" : "Speak your message"}
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
          >
            {dictation.listening ? (
              <Square size={16} aria-hidden="true" />
            ) : (
              <Mic size={18} aria-hidden="true" />
            )}
          </IconButton>
        )}
        <IconButton
          type="submit"
          variant="default"
          label="Send message"
          disabled={busy || over > 0 || (!text.trim() && !count && !dictation.listening)}
          aria-describedby={over > 0 ? `${id}-over` : undefined}
        >
          <ArrowUp size={18} aria-hidden="true" />
        </IconButton>
      </div>
      <small role="status" className={dictation.listening || heard ? undefined : "sr-only"}>
        {dictation.listening ? "Listening…" : heard}
      </small>
      {counted && (
        <small id={`${id}-count`} role="status">
          {text.length.toLocaleString("en-GB")} / {TURN_TEXT_LIMIT.toLocaleString("en-GB")}{" "}
          characters
        </small>
      )}
    </form>
  );
}
