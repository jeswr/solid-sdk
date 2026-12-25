// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter } from "next/navigation";
import { Fragment, useMemo } from "react";
import { composeHref } from "../lib/client";
import { linkParts } from "../lib/quotes";

/** Plain text with its web and email addresses as links. An email address opens a new message. */
export function MailText({ text }: { text: string }) {
  const router = useRouter();
  const parts = useMemo(() => {
    let at = 0;
    return linkParts(text).map((part) => {
      const start = at;
      at += part.text.length;
      return { ...part, start, compose: part.href && composeHref(part.href) };
    });
  }, [text]);
  return parts.map(({ text, href, compose, start }) =>
    href ? (
      <a
        key={start}
        href={href}
        title={href}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        onClick={(event) => {
          if (!compose || event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          router.push(compose);
        }}
      >
        {text}
      </a>
    ) : (
      <Fragment key={start}>{text}</Fragment>
    ),
  );
}
