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
  toast,
} from "@jeswr/suite-ui";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { formParam } from "../lib/form-url";
import { atAddress, type FormModel } from "../lib/questions";
import { type FormTemplate, templates } from "../lib/templates";
import { type AnswerView, answerViews } from "./answers-view";
import { FormPage, type FormView, formViews } from "./form-page";
import { type FormEntry, useForms } from "./forms-context";
import { accessText, copyFillLink, ShareDialog } from "./share-dialog";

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
  const { status, entries, skipped, library, put, reload } = useForms();
  const router = useRouter();
  const [making, setMaking] = useState<string>();
  const [sharing, setSharing] = useState<FormEntry>();
  const [deleting, setDeleting] = useState<FormEntry>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = "Forms · Solid Suite";
  }, []);
  const make = async (id: string, build: (shape: string) => FormModel, open: boolean) => {
    if (!library || making) return;
    setMaking(id);
    try {
      const { formsFolder } = library.store;
      const stored = await library.store.create(build(`${formsFolder}new.ttl#form`));
      put({ ...stored, access: { status: "closed" }, answers: 0 });
      if (open) router.push(address(formParam(stored.url, formsFolder)));
      else toast.success(`Made “${stored.model.label}”`);
    } catch {
      toast.error("Couldn't make the form. Check your connection and try again.");
    } finally {
      setMaking(undefined);
    }
  };
  if (status === "loading") return <LoadingSkeleton preset="grid" label="Loading forms…" />;
  if (status === "error") return <ErrorState error="unreachable" actions={{ retry: reload }} />;
  return (
    <section className="fm-stack">
      <header>
        <AppHeading ref={heading} tabIndex={-1}>
          Forms
        </AppHeading>
        <p className="fm-muted">Ask questions, send a link, and read the answers here.</p>
      </header>
      <section className="fm-stack" aria-labelledby="fm-start">
        <h2 id="fm-start">Start a form</h2>
        <ul className="fm-templates">
          {templates.map((template: FormTemplate) => (
            <li key={template.id}>
              <button
                type="button"
                className="fm-template"
                aria-disabled={!!making || undefined}
                onClick={() => void make(template.id, template.build, true)}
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
                remove={() => setDeleting(form)}
                duplicate={() =>
                  void make(
                    form.url,
                    (shape) => {
                      const label = `Copy of ${form.model.label ?? "untitled form"}`;
                      return atAddress({ ...form.model, label }, shape);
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
      <DeleteForm
        form={deleting}
        close={() => setDeleting(undefined)}
        done={() => heading.current?.focus()}
      />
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
  const { model, access, answers, modified } = form;
  const label = model.label ?? "Untitled form";
  const open = typeof access === "object" && access.status === "open";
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
        <Badge variant={open ? "default" : "outline"}>{accessText(access)}</Badge>
        <Link href={href("answers")}>
          {answers === undefined ? "Answers" : `${answers} ${answers === 1 ? "answer" : "answers"}`}
          <span className="sr-only"> to {label}</span>
        </Link>
        {modified && (
          <span className="fm-muted">
            Edited {modified.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
          </span>
        )}
      </div>
    </li>
  );
}

function DeleteForm({
  form,
  close,
  done,
}: {
  form: FormEntry | undefined;
  close: () => void;
  done: () => void;
}) {
  const { library, drop } = useForms();
  const answers = form?.answers;
  const remove = async (gone: FormEntry) => {
    if (!library) return;
    try {
      // Nobody may still be sending answers to a form that is being deleted.
      if (typeof gone.access === "object" && gone.access.status !== "closed")
        await library.access.close(gone.model.shape);
      await library.store.remove(gone);
      drop(gone.url);
      toast.success("Form deleted");
      done();
    } catch {
      toast.error("Couldn't delete all of the form. Try again.");
    }
  };
  return (
    <AlertDialog open={!!form} onOpenChange={(value) => !value && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{form?.model.label ?? "Untitled form"}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {answers === 0
              ? "The form is deleted. You can't undo this."
              : `The form and ${answers ? `its ${answers} ${answers === 1 ? "answer" : "answers"}` : "all its answers"} are deleted. You can't undo this.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => form && void remove(form)}>
            Delete form
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
