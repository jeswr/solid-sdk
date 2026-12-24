// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Label } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

export function ChatSearchField({
  query = "",
  page = false,
  main = false,
}: {
  query?: string;
  /** The search page's own field, focused when it opens. */
  page?: boolean;
  /** Shown in the page rather than the sidebar, so the search shortcut can always reach it. */
  main?: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(query);
  useEffect(() => setValue(query), [query]);
  useEffect(() => {
    if (page) input.current?.focus();
  }, [page]);
  return (
    <search aria-label={page ? "Message search" : "Search messages"}>
      <form
        className="chat-search-form"
        onSubmit={(event) => {
          event.preventDefault();
          router.push(`/chat/search?q=${encodeURIComponent(value.trim())}`);
        }}
      >
        <Label className="sr-only" htmlFor={id}>
          {page ? "Search messages in joined rooms" : "Search messages"}
        </Label>
        <div className="chat-search-controls">
          <Input
            ref={input}
            id={id}
            type="search"
            placeholder="Search messages"
            value={value}
            data-chat-search={page || main ? "page" : "sidebar"}
            aria-describedby={page ? `${id}-hint` : undefined}
            onChange={(event) => setValue(event.target.value)}
          />
          {page && <Button type="submit">Search</Button>}
        </div>
        {page && (
          <p id={`${id}-hint`} className="chat-hint">
            from:name in:room on:YYYY-MM-DD has:link
          </p>
        )}
      </form>
    </search>
  );
}
