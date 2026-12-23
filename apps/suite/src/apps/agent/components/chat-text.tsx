// AUTHORED-BY Claude Opus 5.6
"use client";
import { chipHref } from "@jeswr/suite-sdk/chips/core";
import { isOwnPodIri } from "@jeswr/suite-sdk/pod-scoped-fetch";
import Link from "next/link";
import { suitePageFor } from "@/lib/pod-links";
import { encodeRef } from "@/lib/refs";
import { messageParts, type TextPart } from "../lib/conversation";

/** The suite's own page for a pod item. Anything outside the owner's pod gets no link. */
function hrefFor(ref: Exclude<TextPart, string>, storage: string): string | undefined {
  if (!isOwnPodIri(ref.iri, storage)) return undefined;
  const href = suitePageFor(ref, storage) ?? chipHref(ref, encodeRef);
  return href.startsWith("/") && !href.startsWith("//") ? href : undefined;
}
/** A message as text. Pod items it names become links that the app builds; nothing is markup. */
export function MessageText({ text, storage }: { text: string; storage: string }) {
  return (
    <p className="agent-chat-text">
      {messageParts(text).map((part, index) => {
        if (typeof part === "string") return part;
        const href = hrefFor(part, storage);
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
