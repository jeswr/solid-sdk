// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import type { SolidOsFile } from "@/lib/solid-os/graph";
import { openWorkspace, type SolidOsKind, type SolidOsWorkspace } from "@/lib/solid-os/workspace";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useDiscardQuestion } from "./discard-question";

interface Item {
  title: string;
  file: SolidOsFile;
}

const layout = "max-h-[85dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto";

/** Only look for files when asked. Always open a fresh version for editing. */
export function SolidOsFiles<T extends Item>({
  session,
  kind,
  title,
  newLabel,
  read,
  editor,
  close,
}: {
  session: PodSession;
  kind: SolidOsKind;
  title: string;
  newLabel: string;
  read: (file: SolidOsFile) => T;
  editor: (workspace: SolidOsWorkspace, item: T | undefined) => ReactNode;
  close: () => void;
}) {
  const inputId = useId();
  const [list, setList] = useState<{ workspace: SolidOsWorkspace; items: T[] }>();
  const [chosen, setChosen] = useState<{ item?: T }>();
  const [address, setAddress] = useState("");
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    async function load() {
      const workspace = await openWorkspace(session);
      const files = await workspace.find(kind);
      const items = files.flatMap((file) => {
        try {
          return [read(file)];
        } catch {
          return [];
        }
      });
      if (current) setList({ workspace, items });
    }
    if (attempt) setFailed(false);
    void load().catch(() => setFailed(true));
    return () => {
      current = false;
    };
  }, [session, kind, read, attempt]);

  async function open(workspace: SolidOsWorkspace, url: string) {
    setOpening(true);
    setFailed(false);
    try {
      setChosen({ item: read(await workspace.open(kind, url)) });
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }

  if (chosen && list) return editor(list.workspace, chosen.item);
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className={layout}>
        <DialogTitle className="pe-10">{title}</DialogTitle>
        <DialogDescription>Choose a file or enter its address on this pod.</DialogDescription>
        {list ? (
          <fieldset disabled={opening} className="grid min-w-0 gap-4">
            <Button onClick={() => setChosen({})}>{newLabel}</Button>
            <label htmlFor={inputId} className="grid gap-1">
              Address on this pod
              <Input
                id={inputId}
                type="url"
                aria-label="Address on this pod"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            </label>
            <Button
              variant="outline"
              disabled={!address.trim()}
              onClick={() => void open(list.workspace, address.trim())}
            >
              Open
            </Button>
            {failed && <p role="alert">Check the address and your access to the file.</p>}
            {list.items.length === 0 && <p>No files found here.</p>}
            {list.items.map((item) => (
              <div className="grid min-w-0 gap-1" key={item.file.id}>
                <Button
                  className="justify-start"
                  variant="secondary"
                  onClick={() => void open(list.workspace, item.file.id)}
                >
                  <span className="truncate">{item.title}</span>
                </Button>
                <small className="truncate text-muted-foreground" title={item.file.id}>
                  {item.file.id}
                </small>
              </div>
            ))}
          </fieldset>
        ) : failed ? (
          <>
            <p role="alert">Couldn’t open this pod.</p>
            <Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>
          </>
        ) : (
          <p role="status">Looking for files…</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SolidOsEditor({
  title,
  file,
  children,
  dirty,
  save,
  close,
}: {
  title: string;
  file: SolidOsFile | undefined;
  children: ReactNode;
  dirty: boolean;
  save: () => Promise<{ file: SolidOsFile; registered: boolean }>;
  close: () => void;
}) {
  const inputId = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof save>>>();
  const address = saved?.file.id ?? file?.id;
  const changed = dirty && !saved;
  const discard = useDiscardQuestion(changed, "Discard changes?", close);
  useEffect(() => (changed ? warnBeforeLeaving() : undefined), [changed]);
  async function commit() {
    setSaving(true);
    setFailed(false);
    try {
      setSaved(await save());
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={() => {
        if (!saving) discard.close();
      }}
    >
      <DialogContent className={layout} showCloseButton={!saving}>
        <DialogTitle className="pe-10">{title}</DialogTitle>
        <DialogDescription>
          {file ? "Anyone who can read this file can see your changes." : "New files are private."}
        </DialogDescription>
        {address && (
          <label htmlFor={inputId} className="grid gap-1">
            File address
            <Input id={inputId} readOnly aria-label="File address" value={address} />
          </label>
        )}
        {saved ? (
          <>
            <p role="status">
              {saved.registered
                ? "Saved."
                : "Saved. Couldn’t add the address to your private index."}
            </p>
            <Button onClick={close}>Done</Button>
          </>
        ) : (
          <>
            <fieldset className="grid min-w-0 gap-3" disabled={saving}>
              {children}
            </fieldset>
            {failed && (
              <p role="alert">
                Couldn’t confirm this save. Check the file and your access before trying again.
              </p>
            )}
            <DialogFooter data-form-actions>
              <Button variant="outline" disabled={saving} onClick={discard.close}>
                Cancel
              </Button>
              <Button disabled={saving || !dirty} onClick={() => void commit()}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </>
        )}
        {discard.question}
      </DialogContent>
    </Dialog>
  );
}
