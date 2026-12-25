// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Label, Switch } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { useTypingSetting } from "../state/typing";
import { PersonName } from "./chat-app";

/**
 * Who is writing just now, over the end of the conversation so that nothing moves. It is there to
 * be read, and not announced: it comes and goes with every message.
 */
export function TypingNow({ people }: { people: readonly string[] }) {
  const [first, second] = people;
  if (!first) return null;
  return (
    <div className="chat-typing">
      <p>
        <span className="chat-typing-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="chat-typing-who">
          {people.length > 2 ? (
            "Several people are typing…"
          ) : second ? (
            <>
              <PersonName webId={first} first /> and <PersonName webId={second} first /> are typing…
            </>
          ) : (
            <>
              <PersonName webId={first} first /> is typing…
            </>
          )}
        </span>
      </p>
    </div>
  );
}
/** A row for Chat's settings (`ChatSettingsEntry` children). */
export function TypingSwitch() {
  const id = useId();
  const { on, set } = useTypingSetting();
  const needsConnection = useNeedsConnection();
  const [busy, setBusy] = useState(false);
  if (on === undefined) return null;
  return (
    <div className="chat-setting">
      <div>
        <Label htmlFor={id}>Show when I'm typing</Label>
        <p className="chat-hint" id={`${id}-hint`}>
          {on
            ? "People see when you're writing to them, and you see when they're writing to you."
            : "Nobody sees when you're writing, and you don't see when they are."}
        </p>
      </div>
      <Switch
        id={id}
        checked={on}
        disabled={busy || needsConnection.disabled}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(next) => {
          setBusy(true);
          void set(next).finally(() => setBusy(false));
        }}
      />
    </div>
  );
}
