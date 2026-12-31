// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
"use client";

/**
 * Issue editor — create (no `?id=`) or edit/delete an existing issue (`?id=` =
 * the issue's resource URL). A query parameter (not a path segment) so the page
 * prerenders under `output: "export"`. New titles and assignees are validated
 * on entry. An imported title or assignee the editor can't represent can be
 * left untouched. Conditional writes use the read ETag (412 → reopen).
 * Mirrors the Task editor.
 */
import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Loader2, Save, Trash2 } from "lucide-react";
import { WorkflowError, issuesStore, isWebId, type Issue, type IssuePriority, type IssueState, type IssueTrackerChoice } from "@/lib/issues";
import { useStore, useItem } from "@/components/use-productivity";
import { PeoplePicker } from "@/components/people-picker";
import { useSession } from "@/components/session-provider";
import { ErrorState } from "@/components/states";
import { MissingEtagError, ResourceWriteError } from "@/lib/errors";
import {
  Button,
  Input,
  Label,
  Skeleton,
  Textarea,
  toast,
} from "@jeswr/suite-ui";

const STATES: { value: IssueState; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "in-progress", label: "In progress" },
  { value: "closed", label: "Closed" },
];

export default function IssueEditorPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <IssueEditorRoute />
    </Suspense>
  );
}

function IssueEditorRoute() {
  const url = useSearchParams().get("id") ?? undefined;
  const { webId, activeStorage } = useSession();
  return <IssueEditor key={JSON.stringify([webId, activeStorage, url])} url={url} />;
}

function IssueEditor({ url }: { url?: string }) {
  const isNew = !url;

  const router = useRouter();
  const store = useStore<Issue>(issuesStore) as ReturnType<typeof issuesStore> | undefined;
  const { issueAssignments } = useSession();
  const { data: item, loading, error } = useItem(store, url);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [state, setState] = useState<IssueState>("open");
  const [boards, setBoards] = useState<IssueTrackerChoice[]>([]);
  const [tracker, setTracker] = useState("");
  const [priority, setPriority] = useState<IssuePriority | "">("");
  const [assignee, setAssignee] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const [etag, setEtag] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!isNew || !store?.trackerChoices) return;
    let active = true;
    void store.trackerChoices().then(choices => {
      if (active) setBoards(choices);
    }).catch(() => {
      if (active) setBoards([]);
    });
    return () => { active = false; };
  }, [isNew, store]);

  useEffect(() => {
    if (item) {
      setTitle(item.data.title);
      setDescription(item.data.description ?? "");
      setState(item.data.state);
      setPriority(item.data.priority ?? "");
      setAssignee(item.data.assignee ?? "");
      setEtag(item.etag);
    }
  }, [item]);

  const ready = Boolean(store) && (isNew || Boolean(item) || !loading);
  const titleChanged = title !== item?.data.title;
  const assigneeChanged = assignee !== (item?.data.assignee ?? "");
  const assigneeInvalid = assigneeChanged && assignee.trim() !== "" && !isWebId(assignee.trim());

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!store || !issueAssignments || saving) return;
    if (titleChanged && !title.trim()) {
      toast.error("Please enter a title.");
      return;
    }
    if (assigneeInvalid) {
      toast.error("Assignee must be a WebID (an https:// URL), or left blank.");
      return;
    }
    setSaving(true);
    try {
      const issue: Issue = {
        // Preserve the exact original text (including Markdown indentation)
        // so a different edit doesn't look like a title or description change.
        title: titleChanged ? title.trim() : title,
        description: description === item?.data.description ? description : description.trim() || undefined,
        state,
        ...(tracker ? { tracker } : {}),
        created: item?.data.created, // preserve original open date on edit
        assignee: assigneeChanged ? assignee.trim() || undefined : item?.data.assignee,
        creator: item?.data.creator,
        priority: priority || undefined,
      };
      if (isNew) {
        const { url: created } = await issueAssignments.createFromUser(store, issue, mentions);
        if (!mounted.current) return;
        setMentions([]);
        toast.success("Issue created");
        router.replace(`/issues/edit?id=${encodeURIComponent(created)}`);
      } else if (url && item) {
        await issueAssignments.updateFromUser(store, { ...item, etag }, issue, mentions);
        if (!mounted.current) return;
        setMentions([]);
        toast.success("Issue saved");
        router.push("/issues");
      }
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ResourceWriteError && err.status === 412) {
        toast.error("This issue changed elsewhere. Reopen it and try again.");
      } else if (err instanceof WorkflowError || err instanceof MissingEtagError) {
        toast.error(err.message);
      } else {
        toast.error("Could not save this issue. Please try again.");
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  async function onDelete() {
    if (!store || !url) return;
    setDeleting(true);
    try {
      await store.remove(url);
      if (!mounted.current) return;
      toast.success("Issue deleted");
      router.push("/issues");
    } catch {
      if (!mounted.current) return;
      toast.error("Could not delete this issue. Please try again.");
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <ol className="flex items-center gap-1">
          <li>
            <Link href="/issues" className="hover:text-foreground hover:underline">
              Issues
            </Link>
          </li>
          <ChevronRight className="size-4" aria-hidden="true" />
          <li aria-current="page" className="font-medium text-foreground">
            {isNew ? "New issue" : "Edit issue"}
          </li>
        </ol>
      </nav>

      {error ? (
        <ErrorState error={error} />
      ) : !ready ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <form onSubmit={onSave} className="flex max-w-xl flex-col gap-5">
          {isNew && boards.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="issue-tracker">Tracker</Label>
              <select
                id="issue-tracker"
                value={tracker}
                onChange={e => {
                  const id = e.target.value;
                  setTracker(id);
                  setState(boards.find(board => board.id === id)?.initial ?? "open");
                }}
                className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm"
              >
                <option value="">My issues</option>
                {boards.map(board => <option key={board.id} value={board.id}>{board.title}</option>)}
              </select>
              {tracker && (
                <p className="text-sm text-muted-foreground">
                  People with access to this tracker can read this issue.
                </p>
              )}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="issue-title">Title</Label>
            <Input
              id="issue-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Summarise the issue"
              required={titleChanged || Boolean(title)}
              autoFocus={isNew}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="issue-state">State</Label>
              <select
                id="issue-state"
                value={state}
                disabled={Boolean(tracker)}
                onChange={(e) => setState(e.target.value as IssueState)}
                className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {STATES.filter(s => !item?.data.allowedStates || item.data.allowedStates.includes(s.value)).map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="issue-priority">Priority</Label>
              <select
                id="issue-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as IssuePriority | "")}
                className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="">No priority</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="issue-assignee">Assignee WebID (optional)</Label>
              <Input
                id="issue-assignee"
                type={!assigneeChanged && assignee && !isWebId(assignee) ? "text" : "url"}
                inputMode="url"
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
                placeholder="https://…/profile#me"
                aria-invalid={assigneeInvalid}
              />
              {assigneeInvalid && (
                <p className="text-xs text-destructive">Enter a full https:// WebID, or leave blank.</p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="issue-description">Description (optional)</Label>
            <Textarea
              id="issue-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add any details…"
            />
          </div>

          <fieldset className="flex flex-col gap-1.5" disabled={saving}>
            <legend className="mb-1.5 text-sm font-medium">Mention people (optional)</legend>
            <PeoplePicker value={mentions} onChange={setMentions} label="Mention people" resolveOnPaste={false} />
            <p className="text-sm text-muted-foreground">
              When you save, new assignees and people selected here get the issue title and link.
              This doesn’t grant access.
            </p>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
              {isNew ? "Create issue" : "Save changes"}
            </Button>
            <Button type="button" variant="ghost" asChild>
              <Link href="/issues">Cancel</Link>
            </Button>
            {!isNew && !url?.includes("#") && (
              <Button
                type="button"
                variant="destructive"
                className="ml-auto"
                onClick={onDelete}
                disabled={deleting}
              >
                {deleting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                Delete
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
