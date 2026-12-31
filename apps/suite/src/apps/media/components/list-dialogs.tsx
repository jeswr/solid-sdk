// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type MediaList,
  MediaListChangedError,
  type MediaListItem,
  type MediaRecord,
} from "@jeswr/solid-media-log";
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
import { useId, useRef, useState } from "react";
import { collections, listsWith, missingFrom, viewList } from "../lib/lists";
import { useMediaApp } from "../state/media-context";
import { FormDialog } from "./dialogs";
import { Field, formReader } from "./fields";
import { useLeaving } from "./leaving";
import { listError } from "./list-actions";
import { isOpenToOthers, useListAddition } from "./list-sharing";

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
  const attempt = useRef({});
  // Compared with when saving, as another device may change the same list meanwhile.
  const before = useRef(list?.data);
  /** Changed here in an earlier try, so also typing the former text again is a choice. */
  const touched = useRef({ title: false, description: false });
  return (
    <FormDialog
      title={list ? "Edit list" : "New list"}
      save={list ? "Save" : "Create"}
      onClose={onClose}
      onSubmit={async (form) => {
        const { text } = formReader(form);
        const title = text("title") ?? "";
        const description = text("description");
        const was = before.current;
        if (list && was) {
          // Only what was changed in this form, which still shows the list as it was opened: the
          // other field keeps what another device made of it.
          touched.current.title ||= title !== list.data.title;
          touched.current.description ||= (description ?? "") !== (list.data.description ?? "");
          const changes = {
            ...(touched.current.title ? { title } : {}),
            ...(touched.current.description ? { description } : {}),
          };
          if (Object.keys(changes).length)
            await listActions
              .edit(list, [
                {
                  kind: "details",
                  ...changes,
                  before: { title: was.title, description: was.description },
                },
              ])
              .catch((error: unknown) => {
                // Saving again is meant to replace what is there now.
                if (error instanceof MediaListChangedError) before.current = error.current;
                throw error;
              });
        } else onCreated(await listActions.create({ title, description }, [], attempt.current));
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
  const before = useRef(item.note);
  return (
    <FormDialog
      title={`Note on ${title}`}
      save="Save"
      onClose={onClose}
      onSubmit={async (form) => {
        const note = formReader(form).text("note");
        if ((note ?? "") !== (before.current ?? ""))
          await listActions
            .edit(list, [{ kind: "note", id: item.id, note, before: { note: before.current } }])
            .catch((error: unknown) => {
              if (error instanceof MediaListChangedError)
                before.current = error.current.items.find(({ id }) => id === item.id)?.note;
              throw error;
            });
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
  const { lists, listActions, records, offline, shared } = useMediaApp();
  const id = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const [begun, setBegun] = useState(false);
  const attempt = useRef({});
  const review = useListAddition();
  const saving = !!busy || review.checking;
  const { asking, onOpenChange, question } = useLeaving({
    entered: !!name.trim(),
    saving,
    onClose,
  });
  const one = chosen.length === 1 ? chosen[0] : undefined;
  const what = one ? one.data.title : `${chosen.length} titles`;
  const shown = collections(lists.lists);
  const run = async (key: string, job: () => Promise<string>) => {
    if (saving || offline) return;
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
      const list = await listActions.create({ title: name }, chosen, attempt.current);
      attempt.current = {};
      setName("");
      setBegun(false);
      return `Added ${what} to '${list.data.title}'`;
    });
  const making = begun || !shown.length;
  return (
    <Dialog open backLayer onOpenChange={onOpenChange}>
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
                    disabled={offline || saving || (!one && !missing)}
                    aria-busy={busy === list.url || undefined}
                    onClick={() => {
                      if (on) {
                        void run(list.url, async () => {
                          await listActions.edit(list, [{ kind: "remove", ids: [on.item.id] }]);
                          return `Removed ${what} from '${list.data.title}'`;
                        });
                        return;
                      }
                      setError("");
                      setSaid("");
                      void review.choose(list, () =>
                        run(list.url, async () => {
                          const added = await listActions.add(list, chosen);
                          return `Added ${one ? what : `${added} ${added === 1 ? "title" : "titles"}`} to '${list.data.title}'`;
                        }),
                      );
                    }}
                  >
                    <span className="media-list-check" aria-hidden="true">
                      {!missing && <Check size={16} />}
                    </span>
                    <span>
                      <strong>{list.data.title}</strong>
                      <span className="media-small">
                        {isOpenToOthers(shared[list.url]) && "Shared · "}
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
              readOnly={saving}
              autoFocus
              autoComplete="off"
              maxLength={500}
              placeholder="To watch with Sam"
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" disabled={offline || !name.trim() || saving}>
              {busy === "new" ? "Creating…" : "Create"}
            </Button>
          </form>
        ) : (
          <Button
            variant="outline"
            className="media-list-begin"
            disabled={offline || saving}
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
        {review.notice}
        {offline && <p role="status">You're offline. Reconnect to change your lists.</p>}
        <p role="status" className="media-small media-list-said">
          {busy ? "Saving…" : said}
        </p>
        {question}
        <div className="media-dialog-actions" hidden={asking}>
          <Button disabled={saving} onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
