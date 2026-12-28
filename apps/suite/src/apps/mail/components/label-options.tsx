// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { Ellipsis } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { sessionToast } from "@/lib/session/session-toast";
import { type FolderView, mailErrorMessage } from "../lib/client";
import { useMail } from "../state/mail-context";

/** Renames or deletes the label that is open. */
export function LabelOptions({ folder }: { folder: FolderView }) {
  const { client, invalidate, session } = useMail();
  const notify = sessionToast(session);
  const router = useRouter();
  const nameId = useId();
  const [open, setOpen] = useState<"rename" | "delete">();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const show = (what: "rename" | "delete") => {
    setName(folder.title);
    setError("");
    setOpen(what);
  };
  const save = async (work: () => Promise<void>) => {
    setSaving(true);
    setError("");
    try {
      await work();
      setOpen(undefined);
    } catch (cause) {
      setError(mailErrorMessage(cause));
    } finally {
      setSaving(false);
      invalidate();
    }
  };
  const remove = () =>
    save(async () => {
      const { failed } = await client.deleteLabel(folder.iri);
      if (failed.length)
        throw new TypeError(
          `Couldn't take the label off ${failed.length} ${failed.length === 1 ? "message" : "messages"}, so it is still here. Try again.`,
        );
      notify(`Label “${folder.title}” deleted`);
      router.push("/mail/inbox");
    });
  const problem = error && (
    <p id={`${nameId}-error`} role="alert">
      {error}
    </p>
  );
  const cancel = (
    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(undefined)}>
      Cancel
    </Button>
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Label options" variant="ghost">
            <Ellipsis size={18} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => show("rename")}>Rename label</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => show("delete")}>Delete label</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={!!open} onOpenChange={(next) => !next && !saving && setOpen(undefined)}>
        <DialogContent>
          {open === "delete" ? (
            <>
              <DialogTitle>Delete the label “{folder.title}”?</DialogTitle>
              <DialogDescription>
                No message is deleted. Messages that are in no other folder move to Archive.
              </DialogDescription>
              <div className="mail-form">
                {problem}
                <div className="mail-actions">
                  <Button variant="destructive" disabled={saving} onClick={() => void remove()}>
                    {saving ? "Deleting…" : "Delete label"}
                  </Button>
                  {cancel}
                </div>
              </div>
            </>
          ) : (
            <>
              <DialogTitle>Rename label</DialogTitle>
              <DialogDescription>Messages with this label keep it.</DialogDescription>
              <form
                className="mail-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(() => client.renameLabel(folder.iri, name));
                }}
              >
                <label htmlFor={nameId}>Label name</label>
                <Input
                  dir="auto"
                  id={nameId}
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={100}
                  aria-invalid={!!error}
                  aria-describedby={error ? `${nameId}-error` : undefined}
                />
                {problem}
                <div className="mail-actions">
                  <Button type="submit" disabled={saving || !name.trim()}>
                    {saving ? "Saving…" : "Save name"}
                  </Button>
                  {cancel}
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
