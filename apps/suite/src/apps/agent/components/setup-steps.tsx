// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SetupStep } from "../lib/setup-steps";
import { Command } from "./command";

export function SetupSteps({ steps }: { steps: readonly SetupStep[] }) {
  return (
    <ol className="agent-steps">
      {steps.map(({ title, body, command, link }) => (
        <li key={title}>
          <strong>{title}</strong>
          <p>{body}</p>
          {link && (
            <a href={link.href} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          )}
          {command && <Command command={command} label={`Copy ${command}`} />}
        </li>
      ))}
    </ol>
  );
}
