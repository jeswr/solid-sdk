// AUTHORED-BY Claude Opus 5.6
"use client";
import Link from "next/link";
import { messageParts, pageFor } from "../lib/chips";

/** A message as text. Pod items it names become links that the app builds; nothing is markup. */
export function MessageText({ text, storage }: { text: string; storage: string }) {
  return (
    <p className="agent-chat-text">
      {messageParts(text).map((part, index) => {
        if (typeof part === "string") return part;
        const href = pageFor(part, storage);
        const key = `${index}-${part.iri}`;
        return href ? (
          <Link key={key} href={href}>
            {part.label}
          </Link>
        ) : (
          <span key={key}>{part.label}</span>
        );
      })}
    </p>
  );
}
