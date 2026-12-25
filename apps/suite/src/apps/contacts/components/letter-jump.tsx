// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@jeswr/suite-ui";
import { useRef, useState } from "react";

/** Jumps to a letter's first contact, for lists too long to scroll by hand. */
export function LetterJump({
  letters,
  onJump,
}: {
  letters: readonly string[];
  onJump(letter: string): void;
}) {
  const [open, setOpen] = useState(false);
  const jumped = useRef(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" aria-label="A–Z: jump to a letter">
          A–Z
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="con-letters"
        aria-label="Letters"
        onCloseAutoFocus={(event) => {
          // The jump put focus on the letter's first contact.
          if (jumped.current) event.preventDefault();
          jumped.current = false;
        }}
      >
        {letters.map((letter) => (
          <button
            key={letter}
            type="button"
            aria-label={letter === "#" ? "Other names" : letter}
            onClick={() => {
              jumped.current = true;
              setOpen(false);
              onJump(letter);
            }}
          >
            {letter}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
