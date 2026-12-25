// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaList, MediaListItem, MediaRecord } from "@jeswr/solid-media-log";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { Check, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useBackLayer } from "@/shell/lib/back-layer";
import { collections, listsWith, missingFrom, viewList } from "../lib/lists";
import { useMediaApp } from "../state/media-context";
import { FormDialog } from "./dialogs";
import { Field, formReader } from "./fields";
import { listError } from "./list-actions";

function LongText({
  label,
  name,
  value,
  hint,
  rows = 3,
}: {
  label: string;
  name: string;
  value: string | undefined;
  hint?: string;
  rows?: number;
}) {
  const id = useId();
  return (
    <div className="media-field">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        name={name}
        rows={rows}
        maxLength={20000}
        defaultValue={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <p id={`${id}-hint`} className="media-small">
          {hint}
        </p>
      )}
    </div>
  );
}
/** A new list, or the name and description of one that is there. */
export function ListDetailsDialog({
  list,
  onClose,
  onCreated,
}: {
  list?: MediaList | undefined;
  onClose: () => void;
  onCreated: (list: MediaList) => void;
}) {
  const { listActions } = useMediaApp();
  return (
    <FormDialog
      title={list ? "Edit list" : "New list"}
      save={list ? "Save" : "Create"}
      onClose={onClose}
      onSubmit={async (form) => {
        const { text } = formReader(form);
        const title = text("title") ?? "";
        const description = text("description");
        if (list) await listActions.edit(list, [{ kind: "details", title, description }]);
        else onCreated(await listActions.create({ title, description }));
        onClose();
      }}
    >
      {(saving) => (
        <>
          <Field
            label="Name"
            name="title"
            required
            autoFocus
            maxLength={500}
            autoComplete="off"
            placeholder="To watch with Sam"
            defaultValue={list?.data.title}
            readOnly={saving}
          />
          <LongText label="Description" name="description" value={list?.data.description} />
        </>
      )}
    </FormDialog>
  );
}
export function ListNoteDialog({
  list,
  item,
  title,
  onClose,
}: {
  list: MediaList;
  item: MediaListItem;
  title: string;
  onClose: () => void;
}) {
  const { listActions } = useMediaApp();
  return (
    <FormDialog
      title={`Note on ${title}`}
      save="Save"
      onClose={onClose}
      onSubmit={async (form) => {
        const note = formReader(form).text("note");
        await listActions.edit(list, [{ kind: "note", id: item.id, note }]);
        onClose();
      }}
    >
      {() => (
        <LongText
          label="Why is it on this list?"
          name="note"
          value={item.note}
          hint="Part of the list, so it goes along when you copy the list for someone."
        />
      )}
    </FormDialog>
  );
}
/** Puts one or more titles on lists, or takes one off. Each press is saved at once. */
export function AddToListDialog({
  chosen,
  onClose,
}: {
  chosen: readonly MediaRecord[];
  onClose: () => void;
}) {
  const { lists, listActions, records, offline } = useMediaApp();
  const id = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const [begun, setBegun] = useState(false);
  useBackLayer(true, onClose);
  const one = chosen.length === 1 ? chosen[0] : undefined;
  const what = one ? one.data.title : `${chosen.length} titles`;
  const shown = collections(lists.lists);
  const run = async (key: string, job: () => Promise<string>) => {
    if (busy || offline) return;
    setBusy(key);
    setError("");
    setSaid("");
    try {
      setSaid(await job());
    } catch (cause) {
      setError(listError(cause, "Couldn't save this. Try again."));
    } finally {
      setBusy(undefined);
    }
  };
  const create = () =>
    run("new", async () => {
      const list = await listActions.create({ title: name }, chosen);
      setName("");
      setBegun(false);
      return `Added ${what} to '${list.data.title}'`;
    });
  const making = begun || !shown.length;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="media-dialog">
        <DialogHeader>
          <DialogTitle>Add to a list</DialogTitle>
          <DialogDescription>{what}</DialogDescription>
        </DialogHeader>
        {shown.length > 0 && (
          <ul className="media-list-choices" aria-label="Your lists">
            {shown.map((list) => {
              const missing = missingFrom(list.data, chosen, records).length;
              const on = one && listsWith([list], one, records)[0];
              return (
                <li key={list.url}>
                  <button
                    type="button"
                    aria-pressed={!missing}
                    disabled={offline || (!one && !missing)}
                    aria-busy={busy === list.url || undefined}
                    onClick={() =>
                      void run(list.url, async () => {
                        if (on) {
                          await listActions.edit(list, [{ kind: "remove", ids: [on.item.id] }]);
                          return `Removed ${what} from '${list.data.title}'`;
                        }
                        const added = await listActions.add(list, chosen);
                        return `Added ${one ? what : `${added} ${added === 1 ? "title" : "titles"}`} to '${list.data.title}'`;
                      })
                    }
                  >
                    <span className="media-list-check" aria-hidden="true">
                      {!missing && <Check size={16} />}
                    </span>
                    <span>
                      <strong>{list.data.title}</strong>
                      <span className="media-small">
                        {!one && !missing
                          ? "All of them are on it"
                          : !one && missing < chosen.length
                            ? `${chosen.length - missing} of ${chosen.length} are on it`
                            : `${viewList(list.data, records).items.length} on it`}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {making ? (
          <form
            className="media-list-new"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) void create();
            }}
          >
            <Label htmlFor={id}>Name of the new list</Label>
            <Input
              id={id}
              value={name}
              autoFocus
              autoComplete="off"
              maxLength={500}
              placeholder="To watch with Sam"
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" disabled={offline || !name.trim() || busy === "new"}>
              {busy === "new" ? "Creating…" : "Create"}
            </Button>
          </form>
        ) : (
          <Button
            variant="outline"
            className="media-list-begin"
            disabled={offline}
            onClick={() => setBegun(true)}
          >
            <Plus size={16} aria-hidden="true" />
            New list
          </Button>
        )}
        {error && (
          <p role="alert" className="media-form-error">
            {error}
          </p>
        )}
        {offline && <p role="status">You're offline. Reconnect to change your lists.</p>}
        <p role="status" className="media-small media-list-said">
          {busy ? "Saving…" : said}
        </p>
        <div className="media-dialog-actions">
          <Button onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
