// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ContactGroupData, Snapshot } from "../lib/model";
import { useContactMutations, useStarred } from "../state/contacts-context";
import { isStarredName } from "../state/data";

const ignoreFailure = () => {}; // The controller reports and reconciles write errors.

/** The labels a contact has, as removable chips, and a menu to add others or a new one. */
export function ContactLabels({
  id,
  name,
  groups,
}: {
  id: string;
  name: string;
  groups: readonly Snapshot<ContactGroupData>[];
}) {
  const mutations = useContactMutations();
  const { stars, toggle } = useStarred();
  const heading = useId();
  const field = useId();
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const chips = useRef<HTMLUListElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const has = (group: Snapshot<ContactGroupData>) => group.data.members?.includes(id) ?? false;
  const own = groups.filter(has);
  const set = (group: Snapshot<ContactGroupData>, on: boolean) =>
    void mutations.setLabel(id, `${group.url}#this`, on).catch(ignoreFailure);
  useEffect(() => {
    if (creating) input.current?.focus();
  }, [creating]);
  // Names the open form, so a label saved after it was closed leaves a later one alone.
  const form = useRef({});
  const saving = useRef(false);
  const close = () => {
    form.current = {};
    setCreating(false);
    setDraft("");
    // The Add label button replaces the form on the next render.
    requestAnimationFrame(() => add.current?.focus());
  };
  return (
    <section className="con-labels" aria-labelledby={heading}>
      <h3 id={heading}>Labels</h3>
      <div className="con-labels-row">
        {own.length > 0 && (
          <ul ref={chips} aria-labelledby={heading}>
            {own.map((group, index) => (
              <li key={group.url} className="con-label-chip">
                <span dir="auto">{group.data.name}</span>
                <button
                  type="button"
                  aria-label={`Remove label ${group.data.name}`}
                  onClick={() => {
                    // The chip goes: keep focus on its neighbour, else on Add label.
                    const buttons = chips.current?.querySelectorAll("button") ?? [];
                    (buttons[index + 1] ?? buttons[index - 1] ?? add.current)?.focus();
                    set(group, false);
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {creating ? (
          <form
            className="con-label-new"
            onSubmit={(event) => {
              event.preventDefault();
              const title = draft.trim();
              if (!title || saving.current) return;
              // Starred is a label too, which its own view and buttons look after.
              if (isStarredName(title)) {
                if (!stars.has(id)) toggle(id);
                close();
                return;
              }
              const existing = groups.find(
                (group) => group.data.name.toLocaleLowerCase() === title.toLocaleLowerCase(),
              );
              if (existing) {
                if (!has(existing)) set(existing, true);
                close();
                return;
              }
              // The name stays in the field until the label is saved (it can't be while offline).
              const opened = form.current;
              saving.current = true;
              void mutations
                .createLabel(title)
                .then((label) => {
                  if (form.current === opened) close();
                  return mutations.setLabel(id, label, true);
                })
                .catch(ignoreFailure)
                .finally(() => {
                  saving.current = false;
                });
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              close();
            }}
          >
            <label className="sr-only" htmlFor={field}>
              New label name
            </label>
            <Input
              dir="auto"
              id={field}
              ref={input}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Label name"
              maxLength={80}
              autoComplete="off"
              required
            />
            <Button type="submit" size="sm">
              Add
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
          </form>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={add}
                variant="outline"
                size="sm"
                className="con-label-add"
                aria-label={`Add a label to ${name}`}
              >
                <Plus size={14} aria-hidden="true" />
                Add label
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {groups.map((group) => (
                <DropdownMenuCheckboxItem
                  key={group.url}
                  checked={has(group)}
                  // Stays open, so several labels can be chosen at once.
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(on) => set(group, on === true)}
                >
                  {group.data.name}
                </DropdownMenuCheckboxItem>
              ))}
              {groups.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => setCreating(true)}>New label…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </section>
  );
}
