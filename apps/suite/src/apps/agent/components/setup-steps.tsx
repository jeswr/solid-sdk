// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SetupStep } from "../lib/setup-steps";
import { Command } from "./command";

export function SetupSteps({ steps, address }: { steps: readonly SetupStep[]; address?: string }) {
  return (
    <ol className="agent-steps">
      {steps.map(({ title, body, command, link, needsAddress }) => (
        <li key={title}>
          <strong>{title}</strong>
          <p>{body}</p>
          {link && (
            <a href={link.href} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          )}
          {command && <Command command={command} label={`Copy ${command}`} />}
          {needsAddress && address && (
            <>
              <p>Your account address is:</p>
              <Command command={address} label="Copy your account address" />
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
