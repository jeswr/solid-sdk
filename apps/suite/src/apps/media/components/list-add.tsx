// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaList, MediaRecord } from "@jeswr/solid-media-log";
import { Command, CommandInput, CommandItem, CommandList } from "@jeswr/suite-ui";
import { Check, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { missingFrom, suggestTitles } from "../lib/lists";
import { KIND_LABELS, onePerWork } from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { listError } from "./list-actions";
import { useListAddition } from "./list-sharing";

/** Fills a list by typing: what is on the shelf is found, and anything else can be added to both. */
export function AddByTyping({ list }: { list: MediaList }) {
  const { records, listActions, offline, addForList } = useMediaApp();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const review = useListAddition();
  const busy = saving || review.checking;
  const area = useRef<HTMLDivElement>(null);
  const works = useMemo(() => onePerWork(records), [records]);
  const typed = query.trim();
  const found = useMemo(() => suggestTitles(works, typed), [works, typed]);
  const shown = open && !!typed && !busy;
  const add = (record: MediaRecord) => {
    if (busy || offline) return;
    const { title } = record.data;
    setError("");
    void review.choose(list, async () => {
      setSaving(true);
      try {
        const added = await listActions.add(list, [record]);
        setQuery("");
        setSaid(added ? `Added ${title}` : `${title} is already on this list`);
      } catch (cause) {
        setError(listError(cause, `Couldn't add ${title}. Try again.`));
      } finally {
        setSaving(false);
      }
    });
  };
  return (
    <div ref={area} className="media-list-add">
      <Command
        shouldFilter={false}
        label="Add a title to this list"
        loop
        onFocus={() => setOpen(true)}
        onBlur={(event) => {
          if (!area.current?.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !query) return;
          event.stopPropagation();
          if (!busy) setQuery("");
        }}
      >
        <CommandInput
          value={query}
          onValueChange={(value) => {
            setQuery(value);
            setOpen(true);
            setSaid("");
            setError("");
          }}
          disabled={offline}
          readOnly={busy}
          placeholder="Add a title"
          aria-label="Add a title to this list"
          enterKeyHint="done"
        />
        {/* Always there, as the box refers to it. */}
        <CommandList hidden={!shown} label="Titles">
          {shown &&
            found.map((record) => {
              const { title, kind, creator, year } = record.data;
              const on = !missingFrom(list.data, [record], records).length;
              return (
                <CommandItem
                  key={record.id}
                  value={record.id}
                  disabled={on}
                  onSelect={() => add(record)}
                >
                  <MediaCover data={record.data} />
                  <span className="media-row-main">
                    <span className="media-row-title">{title}</span>
                    <span className="media-small">
                      {[KIND_LABELS[kind], creator, year].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {on && (
                    <span className="media-small media-list-on">
                      <Check size={14} aria-hidden="true" />
                      On this list
                    </span>
                  )}
                </CommandItem>
              );
            })}
          {shown && (
            <CommandItem
              value="new"
              onSelect={() => {
                setQuery("");
                addForList(list, typed);
              }}
            >
              <span className="media-list-plus">
                <Plus size={18} aria-hidden="true" />
              </span>
              <span className="media-row-main">
                <span className="media-row-title">Add “{typed}”</span>
                <span className="media-small">Something new, for your shelf and this list</span>
              </span>
            </CommandItem>
          )}
        </CommandList>
      </Command>
      {review.notice}
      <p role="status" className="media-small">
        {saving ? "Adding…" : said}
      </p>
      {error && (
        <p role="alert" className="media-form-error">
          {error}
        </p>
      )}
    </div>
  );
}
