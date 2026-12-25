// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { RefreshCw, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { ANOTHER_ANSWER } from "../lib/another-answer";
import { plainText } from "../lib/chips";
import { pageReader, type Reading } from "../lib/read-aloud";

const SERVER: Reading = { available: false };

/** Read an answer aloud, where this device has a voice of its own. */
export function ReadAloud({ message, text }: { message: string; text: string }) {
  const reader = pageReader();
  const { available, message: read } = useSyncExternalStore(
    reader.subscribe,
    reader.get,
    () => SERVER,
  );
  useEffect(() => () => reader.stop(message), [reader, message]);
  const reading = read === message;
  if (!available && !reading) return null;
  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      label={reading ? "Stop reading" : "Read aloud"}
      data-reading={reading || undefined}
      onClick={() =>
        reader.toggle(message, plainText(text), () =>
          toast.error("This answer couldn't be read aloud."),
        )
      }
    >
      {reading ? <Square size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
    </IconButton>
  );
}

/** Ask for the newest answer in another way. */
export function AnotherAnswer({ ask }: { ask(words: string): void }) {
  const asked = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton variant="ghost" size="icon-sm" label="Another answer">
          <RefreshCw size={14} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          // Asking moves the focus to the message box, and this button is gone by then.
          if (asked.current) event.preventDefault();
          asked.current = false;
        }}
      >
        {ANOTHER_ANSWER.map(({ label, words }) => (
          <DropdownMenuItem
            key={label}
            onSelect={() => {
              asked.current = true;
              ask(words);
            }}
          >
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
