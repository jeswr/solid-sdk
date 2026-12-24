// AUTHORED-BY Claude Opus 5.6
"use client";
import { type SetupStep, WHERE_TO_TYPE } from "../lib/setup-steps";
import { Command } from "./command";

export function SetupSteps({ steps, address }: { steps: readonly SetupStep[]; address?: string }) {
  return (
    <>
      {steps.some(({ command }) => command) && <p className="agent-muted">{WHERE_TO_TYPE}</p>}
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
                <p>
                  Your account address is the web address that says who you are. It lets your agent
                  find what you keep:
                </p>
                <Command command={address} label="Copy your account address" />
              </>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}
