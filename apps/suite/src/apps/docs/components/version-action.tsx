// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { type ReactNode, useId } from "react";
import { Hint } from "./common";

/** A button that says why it can't be used. Apart from the version history, which is large. */
export function VersionAction({
  reason,
  children,
  run,
  busy = false,
  variant = "default",
}: {
  reason: string | undefined;
  children: ReactNode;
  run: () => void;
  busy?: boolean;
  variant?: "default" | "outline" | "ghost";
}) {
  const id = useId();
  return (
    <>
      <Hint text={reason}>
        <Button
          variant={variant}
          aria-disabled={!!reason || busy}
          aria-describedby={reason ? id : undefined}
          onClick={() => {
            if (!reason && !busy) run();
          }}
        >
          {children}
        </Button>
      </Hint>
      {reason && (
        <span id={id} className="su-sr-only">
          {reason}
        </span>
      )}
    </>
  );
}
