// AUTHORED-BY Claude Opus 5.6
"use client";
import type { PlaceData } from "@jeswr/solid-places";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { Bookmark, MoreHorizontal, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { PlacesFilter } from "../lib/address";
import {
  cleanName,
  inList,
  type ListChange,
  listNames,
  MAX_EACH,
  MAX_NAME,
  nameProblem,
  type PlaceList,
  sameList,
  WANT_TO_GO,
} from "../lib/lists";

/** Names a new list, or renames one. */
export function ListNameDialog({
  lists,
  renaming,
  close,
  submit,
}: {
  lists: readonly PlaceList[];
  /** The list's name until now; absent for a new list. */
  renaming?: string | undefined;
  close: () => void;
  submit: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(renaming ?? "");
  const [problem, setProblem] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="pl-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{renaming === undefined ? "New list" : "Rename list"}</DialogTitle>
        </DialogHeader>
        <form
          className="pl-form"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const found = nameProblem(name, lists, renaming);
            if (found) return setProblem(found);
            const chosen = cleanName(name);
            // The same name in other capitals is the list that is there already.
            const there =
              renaming === undefined && lists.find((list) => sameList(list.name, chosen));
            close();
            submit(there ? there.name : chosen);
          }}
        >
          <div className="pl-field">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={MAX_NAME}
              autoComplete="off"
              placeholder="Lisbon in spring"
              aria-invalid={!!problem || undefined}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onFocus={(event) => event.target.select()}
              onChange={(event) => {
                setName(event.target.value);
                setProblem("");
              }}
            />
            {problem && (
              <p id={`${id}-problem`} role="alert" className="pl-problem">
                {problem}
              </p>
            )}
          </div>
          <div className="pl-form-end">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit">{renaming === undefined ? "Add to list" : "Rename"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
/** Ticks for every list, and a way to make another. The menu stays open for a second choice. */
export function AddToList({
  data,
  lists,
  disabled,
  relist,
}: {
  data: PlaceData;
  lists: readonly PlaceList[];
  disabled: boolean;
  relist: (change: ListChange) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [naming, setNaming] = useState(false);
  const names = lists.map(({ name }) => name);
  if (!names.some((name) => sameList(name, WANT_TO_GO))) names.unshift(WANT_TO_GO);
  const full = listNames(data).length >= MAX_EACH;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="outline" size="sm" disabled={disabled}>
            <Bookmark size={16} aria-hidden="true" />
            Add to a list
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="pl-menu">
          {full && <DropdownMenuLabel>A place can be in {MAX_EACH} lists</DropdownMenuLabel>}
          {names.map((name) => {
            const checked = inList(data, name);
            return (
              <DropdownMenuCheckboxItem
                key={name.toLowerCase()}
                checked={checked}
                disabled={full && !checked}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(on) => relist(on ? { add: name } : { remove: name })}
              >
                <span className="pl-one-line">{name}</span>
              </DropdownMenuCheckboxItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={full} onSelect={() => setNaming(true)}>
            <Plus size={16} aria-hidden="true" />
            New list
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {naming && (
        <ListNameDialog
          lists={lists}
          close={() => {
            setNaming(false);
            setTimeout(() => trigger.current?.focus());
          }}
          submit={(add) => relist({ add })}
        />
      )}
    </>
  );
}
/** The lists a place is in, each a way to see the rest of it. */
export function InLists({ data, show }: { data: PlaceData; show: (list: string) => void }) {
  const names = listNames(data);
  if (!names.length) return null;
  return (
    <ul className="pl-chips" aria-label="In your lists">
      {names.map((name) => (
        <li key={name}>
          <Button variant="secondary" size="sm" title={name} onClick={() => show(name)}>
            <Bookmark size={14} aria-hidden="true" />
            <span className="pl-one-line">{name}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
/** One choice of what to see: every place, those with a star, or one list. */
export function ListSelect({
  filter,
  lists,
  change,
}: {
  filter: PlacesFilter;
  lists: readonly PlaceList[];
  change: (next: Pick<PlacesFilter, "saved" | "list">) => void;
}) {
  const { saved, list } = filter;
  // The list in the address may have gone, and the control must still say what it is showing.
  const names = lists.map(({ name }) => name);
  const known = list && names.find((name) => sameList(name, list));
  if (list && !known) names.push(list);
  return (
    <Select
      value={list ? `list ${known ?? list}` : saved ? "saved" : "all"}
      onValueChange={(value) =>
        change({
          saved: value === "saved",
          list: value.startsWith("list ") ? value.slice(5) : undefined,
        })
      }
    >
      <SelectTrigger aria-label="Filter by list">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All places</SelectItem>
        <SelectItem value="saved">
          <Star size={16} aria-hidden="true" />
          Saved
        </SelectItem>
        {names.length > 0 && <SelectSeparator />}
        {names.map((name) => (
          <SelectItem key={name} value={`list ${name}`}>
            <Bookmark size={16} aria-hidden="true" />
            <span className="pl-one-line">{name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
/** For the list that is being shown. */
export function ListOptions({
  name,
  lists,
  disabled,
  rename,
  remove,
}: {
  name: string;
  lists: readonly PlaceList[];
  disabled: boolean;
  rename: (to: string) => void;
  remove: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={trigger} variant="ghost" label={`Options for the list ${name}`}>
            <MoreHorizontal size={16} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem disabled={disabled} onSelect={() => setRenaming(true)}>
            <Pencil size={16} aria-hidden="true" />
            Rename list
          </DropdownMenuItem>
          <DropdownMenuItem disabled={disabled} onSelect={remove}>
            <Trash2 size={16} aria-hidden="true" />
            Delete list
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {renaming && (
        <ListNameDialog
          lists={lists}
          renaming={name}
          close={() => {
            setRenaming(false);
            setTimeout(() => trigger.current?.focus());
          }}
          submit={rename}
        />
      )}
    </>
  );
}
