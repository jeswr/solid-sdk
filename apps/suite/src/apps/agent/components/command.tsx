// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

/** A command to run on the agent's computer, with a button that copies it. */
export function Command({ command, label = "Copy command" }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="agent-command">
      <code>{command}</code>
      <Button
        variant="outline"
        size="sm"
        aria-label={copied ? label.replace(/^Copy/, "Copied") : label}
        onClick={() =>
          void navigator.clipboard.writeText(command).then(
            () => {
              setCopied(true);
              toast.success("Command copied");
            },
            () => toast.error("Couldn't copy the command. Select it and copy it instead."),
          )
        }
      >
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
