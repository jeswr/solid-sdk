// AUTHORED-BY Claude Opus 5.5
"use client";
import { Forward, Reply, ReplyAll } from "lucide-react";
import Link from "next/link";
import { encodeRef } from "@/lib/refs";
import type { ReplyMode } from "../lib/client";

/** Where a reply, reply-all or forward of a message is composed. */
export function replyHref(iri: string, mode: ReplyMode): string {
  return `/mail/compose?reply=${encodeRef(iri)}&mode=${mode}`;
}

/** Reply, Reply all and Forward for one message; each opens a prefilled draft. */
export function ReplyActions({ iri, others }: { iri: string; others: number }) {
  return (
    <nav className="mail-reply-actions" aria-label="Answer this message">
      <Link className="mail-action-link" href={replyHref(iri, "reply")}>
        <Reply size={16} className="suite-rtl-mirror" aria-hidden="true" />
        Reply
      </Link>
      {others > 1 && (
        <Link className="mail-action-link" href={replyHref(iri, "all")}>
          <ReplyAll size={16} className="suite-rtl-mirror" aria-hidden="true" />
          Reply all
        </Link>
      )}
      <Link className="mail-action-link" href={replyHref(iri, "forward")}>
        <Forward size={16} className="suite-rtl-mirror" aria-hidden="true" />
        Forward
      </Link>
    </nav>
  );
}
