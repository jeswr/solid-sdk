// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { formParam } from "../lib/form-url";
import { atAddress, hasClosed } from "../lib/questions";
import { type FormTemplate, templates } from "../lib/templates";
import { type AnswerView, answerViews } from "./answers-view";
import { FormPage, type FormView, formViews } from "./form-page";
import { type FormEntry, useForms } from "./forms-context";
import { accessText, copyFillLink, isOpen, ShareDialog } from "./share-dialog";
import { useDeleteForm } from "./use-delete-form";
import { useMakeForm } from "./use-make-form";

/** The day it was here, as `formatDay` takes it. */
const localDay = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** The address bar names the open form and what is showing, so Back and reload both work. */
function address(name: string, view?: FormView, answers?: AnswerView) {
  const params = new URLSearchParams({ form: name });
  if (view && view !== "questions") params.set("view", view);
  if (answers && answers !== "summary") params.set("show", answers);
  return `/forms?${params}`;
}
const oneOf = <T extends string>(known: readonly T[], value: string | null): T =>
  known.find((item) => item === value) ?? (known[0] as T);

export function FormsHome() {
  const forms = useForms();
  const router = useRouter();
  const params = useSearchParams();
  const name = params.get("form");
  const { library } = forms;
  const entry = forms.entries.find(
    ({ url }) => library && (formParam(url, library.store.formsFolder) === name || url === name),
  );
  if (!name) return <FormsList />;
  if (entry)
    return (
      <FormPage
        key={entry.url}
        entry={entry}
        view={oneOf(formViews, params.get("view"))}
        answerView={oneOf(answerViews, params.get("show"))}
        go={(view, answers) => router.push(address(name, view, answers), { scroll: false })}
      />
    );
  if (forms.status === "loading")
    return <LoadingSkeleton preset="document" label="Opening form…" />;
  if (forms.status === "error")
    return <ErrorState error="unreachable" actions={{ retry: forms.reload }} />;
  return (
    <EmptyState
      headingLevel={2}
      title="This form isn't here"
      body="It may have been deleted, or it belongs to another account."
      primaryAction={
        <Button asChild>
          <Link href="/forms">See all forms</Link>
        </Button>
      }
    />
  );
}

function FormsList() {
  const { status, entries, skipped, library, reload } = useForms();
  const { make, making } = useMakeForm();
  const [sharing, setSharing] = useState<FormEntry>();
  const heading = useRef<HTMLHeadingElement>(null);
  const deleting = useDeleteForm(() => heading.current?.focus());
  useEffect(() => {
    document.title = "Forms · Solid Suite";
  }, []);
  if (status === "loading") return <LoadingSkeleton preset="grid" label="Loading forms…" />;
  if (status === "error") return <ErrorState error="unreachable" actions={{ retry: reload }} />;
  return (
    <section className="fm-stack">
      <AppHeading ref={heading} tabIndex={-1}>
        Forms
      </AppHeading>
      <section className="fm-stack" aria-labelledby="fm-start">
        <h2 id="fm-start">Start a form</h2>
        <ul className="fm-templates">
          {templates.map((template: FormTemplate) => (
            <li key={template.id}>
              <button
                type="button"
                className="fm-template"
                aria-disabled={!!making || undefined}
                onClick={() => void make(template.id, template.build)}
              >
                <strong>{making === template.id ? "Making it…" : template.name}</strong>
                <span className="fm-muted">{template.about}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="fm-stack" aria-labelledby="fm-yours">
        <h2 id="fm-yours">Your forms</h2>
        {skipped > 0 && (
          <p className="fm-muted">
            {skipped === 1 ? "One file" : `${skipped} files`} in your forms folder couldn't be
            opened as a form.
          </p>
        )}
        {!entries.length ? (
          <EmptyState title="No forms yet" body="Pick a starting point above to make your first." />
        ) : (
          <ul className="fm-grid">
            {entries.map((form) => (
              <Card
                key={form.url}
                form={form}
                href={(view) =>
                  address(formParam(form.url, library?.store.formsFolder ?? ""), view)
                }
                share={() => setSharing(form)}
                remove={() => deleting.remove(form)}
                duplicate={() =>
                  void make(
                    form.url,
                    (shape) => {
                      const label = `Copy of ${form.model.label ?? "untitled form"}`;
                      const { closes, ...model } = form.model;
                      // A copy of a form whose last day has passed is made to be used again.
                      const again = hasClosed(form.model) || !closes ? model : { ...model, closes };
                      return atAddress({ ...again, label }, shape);
                    },
                    false,
                  )
                }
              />
            ))}
          </ul>
        )}
      </section>
      {sharing && <ShareDialog form={sharing} close={() => setSharing(undefined)} />}
      <DeleteForm form={deleting.asking} close={deleting.cancel} confirm={deleting.confirm} />
      <IconButton
        className="fm-fab"
        size="icon"
        variant="default"
        label="New form"
        disabled={!!making}
        onClick={() => void make()}
      >
        <Plus />
      </IconButton>
    </section>
  );
}

function Card({
  form,
  href,
  share,
  duplicate,
  remove,
}: {
  form: FormEntry;
  href: (view?: FormView) => string;
  share: () => void;
  duplicate: () => void;
  remove: () => void;
}) {
  const { model, access, answers, modified, fresh } = form;
  const label = model.label ?? "Untitled form";
  const open = isOpen(access) && !hasClosed(model);
  return (
    <li className="fm-card fm-form-card">
      <div className="fm-card-head">
        <h3>
          <Link href={href()}>{label}</Link>
        </h3>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton variant="ghost" size="icon-sm" label={`More for ${label}`}>
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={share}>Share</DropdownMenuItem>
            {open && (
              <DropdownMenuItem onSelect={() => void copyFillLink(model.shape)}>
                Copy link
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={duplicate}>Duplicate</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={remove}>
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {model.description && <p className="fm-muted fm-clamp">{model.description}</p>}
      <div className="fm-card-foot">
        <Badge variant={open ? "default" : "outline"}>{accessText(access, model)}</Badge>
        <Link href={href("answers")}>
          {answers === undefined ? "Answers" : `${answers} ${answers === 1 ? "answer" : "answers"}`}
          <span className="sr-only"> to {label}</span>
        </Link>
        {!!fresh && <Badge>{fresh} new</Badge>}
        {modified && <span className="fm-muted">Edited {formatDay(localDay(modified))}</span>}
      </div>
    </li>
  );
}

function DeleteForm({
  form,
  close,
  confirm,
}: {
  form: FormEntry | undefined;
  close: () => void;
  confirm: () => void;
}) {
  const answers = form?.answers;
  return (
    <AlertDialog open={!!form} onOpenChange={(value) => !value && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{form?.model.label ?? "Untitled form"}”?</AlertDialogTitle>
          <AlertDialogDescription>
            The form and{" "}
            {answers ? `its ${answers} ${answers === 1 ? "answer" : "answers"}` : "all its answers"}{" "}
            are deleted. You can't undo this.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            Delete form
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
