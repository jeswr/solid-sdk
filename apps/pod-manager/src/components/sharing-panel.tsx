// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * Per-resource Sharing panel (feature-completeness plan Wave 3, Cluster B).
 *
 * A Sheet attached to any resource that shows, in plain language, WHO has WHICH
 * access — people (by WebID), groups, "Anyone on the web" (public) and "Anyone
 * signed in" (authenticated) — grouped, with roles (Can view / Can edit /
 * Owner), never raw access modes. It lets the user add/remove subjects and
 * change levels, surfaces whether access is inherited from a parent or set
 * directly, and protects the user from ever removing their own Owner.
 *
 * All access-control work happens in `@jeswr/pod-access/roles` via
 * {@link @/lib/resource-acl}; this file is pure UI + orchestration. Refusals
 * (lockout, conflicts, inherited or unsupported rules) surface as plain-language
 * toasts and the model is re-read so the panel always reflects the server.
 */
import { useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  UserCircle,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  toast,
} from "@jeswr/suite-ui";
import { ErrorState } from "@/components/states";
import { SharingError } from "@/lib/errors";
import { nameFromUrl } from "@/lib/pod-data";
import {
  describeCustomModes,
  LEVEL_DESCRIPTION,
  LEVEL_LABEL,
  subjectKey,
  subjectLabel,
  wouldLockOutOwner,
  type AccessEntry,
  type AccessLevel,
  type AccessSubject,
  type CustomAccessEntry,
  type ResourceAccess,
} from "@/lib/resource-acl";
import { useResourceSharing } from "@/components/use-resource-sharing";

const LEVELS: AccessLevel[] = ["viewer", "editor", "manager"];

/** The Share button + the Sheet it opens, attachable to any resource row. */
export function SharingPanel({
  resourceUrl,
  trigger,
}: {
  resourceUrl: string;
  /** Optional custom trigger; defaults to an outline "Share" button. */
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {trigger ?? (
          <Button variant="outline">
            <Users className="size-4" aria-hidden="true" />
            Share
          </Button>
        )}
      </SheetTrigger>
      <SheetContent side="right" className="flex max-h-dvh! w-full flex-col gap-0 rounded-none! p-0 sm:max-w-md">
        <SheetHeader className="border-b border-border p-6">
          <SheetTitle className="truncate">Share “{nameFromUrl(resourceUrl)}”</SheetTitle>
          <SheetDescription>
            Choose who can see or change this, in plain language. Only you keep
            full control unless you grant it.
          </SheetDescription>
        </SheetHeader>
        {/* Mount the body only while open so the read runs on demand. */}
        {open ? <SharingBody resourceUrl={resourceUrl} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function SharingBody({ resourceUrl }: { resourceUrl: string }) {
  const { access, loading, error, ownerWebId, backend, reload } =
    useResourceSharing(resourceUrl);

  if (error) {
    return (
      <div className="p-6">
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }
  if (loading || !access || !ownerWebId || !backend) {
    return (
      <div className="space-y-3 p-6" aria-busy="true" aria-label="Loading access settings">
        <Skeleton className="h-10 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    );
  }

  if (access.readOnly) return <ReadOnlyAccess access={access} ownerWebId={ownerWebId} />;

  return (
    <SharingEditor
      access={access}
      ownerWebId={ownerWebId}
      backend={backend}
      reload={reload}
    />
  );
}

function SharingEditor({
  access,
  ownerWebId,
  backend,
  reload,
}: {
  access: ResourceAccess;
  ownerWebId: string;
  backend: NonNullable<ReturnType<typeof useResourceSharing>["backend"]>;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);

  /** Run a mutation, then re-read; surface errors honestly (fail-closed). */
  async function run(
    action: () => Promise<void>,
    success: string,
  ): Promise<void> {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      reload();
    } catch (e) {
      const msg = mutationMessage(e);
      toast.error(msg.title, { description: msg.description });
      // Reconcile with the live ACL after a failure too: a 409/412 means the
      // document changed under us, and a network error after the PUT may have
      // landed — never keep rendering the stale pre-mutation snapshot (roborev).
      reload();
    } finally {
      setBusy(false);
    }
  }

  function setLevel(subject: AccessSubject, level: AccessLevel) {
    // Re-selecting the subject's current level is a no-op (no write).
    const current = access.entries.find(
      (e) => subjectKey(e.subject) === subjectKey(subject),
    );
    if (current && current.level === level) return;
    // Client-side self-lockout guard (the backend also refuses, fail-closed).
    if (wouldLockOutOwner(access, ownerWebId, { subject, level })) {
      toast.error("You can't remove your own access.", {
        description: "You'd lock yourself out of managing this. You stay as Owner.",
      });
      return;
    }
    void run(() => backend.setAccess(access, subject, level), "Access updated.");
  }

  function remove(subject: AccessSubject) {
    if (wouldLockOutOwner(access, ownerWebId, { subject, remove: true })) {
      toast.error("You can't remove your own access.", {
        description: "You'd lock yourself out of managing this. You stay as Owner.",
      });
      return;
    }
    void run(() => backend.removeAccess(access, subject), "Access removed.");
  }

  const publicEntry = access.entries.find((e) => e.subject.kind === "public");
  const authedEntry = access.entries.find((e) => e.subject.kind === "authenticated");
  const named = access.entries.filter(
    (e) => e.subject.kind === "agent" || e.subject.kind === "group",
  );
  const customFor = (kind: AccessSubject["kind"]) =>
    access.custom.filter((c) => c.subject.kind === kind);
  const publicCustom = customFor("public");
  const authedCustom = customFor("authenticated");
  const namedCustom = access.custom.filter(
    (c) => c.subject.kind === "agent" || c.subject.kind === "group" || c.subject.kind === "app",
  );
  // App (ACP client) rows are shown read-only so access is never hidden.
  const readOnly = access.entries.filter((e) => e.subject.kind === "app");

  return (
    <div className="flex-1 overflow-y-auto">
      {access.inherited ? <InheritanceNotice /> : null}

      <section className="flex flex-col gap-2 p-4" aria-label="People and groups">
        <h3 className="px-1 text-sm font-medium text-muted-foreground">People and groups</h3>
        {named.length === 0 && namedCustom.length === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">
            No people or groups added yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {namedCustom.map((entry) => (
              <CustomRow
                key={`custom:${entry.subject.kind}:${entry.subject.id}`}
                entry={entry}
                isSelf={entry.subject.kind === "agent" && entry.subject.id === ownerWebId}
                busy={busy}
                onRemove={() => remove(entry.subject)}
              />
            ))}
            {named.map((entry) => (
              <EntryRow
                key={`${entry.subject.kind}:${entry.subject.id}`}
                entry={entry}
                isSelf={entry.subject.kind === "agent" && entry.subject.id === ownerWebId}
                busy={busy}
                onSetLevel={(level) => setLevel(entry.subject, level)}
                onRemove={() => remove(entry.subject)}
              />
            ))}
          </ul>
        )}
        <AddPersonForm
          busy={busy}
          onAdd={(subject, level) => setLevel(subject, level)}
        />
      </section>

      {readOnly.length > 0 ? (
        <section className="flex flex-col gap-2 border-t border-border p-4" aria-label="Other access">
          <h3 className="px-1 text-sm font-medium text-muted-foreground">Other access</h3>
          <ul className="flex flex-col gap-1.5">
            {readOnly.map((entry) => (
              <li
                key={`${entry.subject.kind}:${entry.subject.id}`}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-3"
              >
                <Globe className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={entry.subject.id}>
                    {subjectLabel(entry.subject)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground" title={entry.subject.id}>
                    {entry.subject.id}
                  </p>
                </div>
                <Badge variant="secondary" className="font-normal">
                  {LEVEL_LABEL[entry.level]}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="px-1 text-xs text-muted-foreground">
            App access is shown here but can&apos;t be changed from this panel. Review
            apps in{" "}
            <Link href="/connected-apps" className="font-medium text-primary underline-offset-4 hover:underline">
              Connected apps
            </Link>
            .
          </p>
        </section>
      ) : null}

      <section className="flex flex-col gap-2 border-t border-border p-4" aria-label="General access">
        <h3 className="px-1 text-sm font-medium text-muted-foreground">General access</h3>
        <PublicToggle
          icon={Globe}
          title="Anyone on the web"
          subtitle="Anyone with the link — no sign-in needed."
          entry={publicEntry}
          custom={publicCustom[0]}
          busy={busy}
          onSetLevel={(level) => setLevel({ kind: "public", id: "" }, level)}
          onRemove={() => remove({ kind: "public", id: "" })}
        />
        <PublicToggle
          icon={UserCircle}
          title="Anyone signed in"
          subtitle="Any signed-in person, on any pod."
          entry={authedEntry}
          custom={authedCustom[0]}
          busy={busy}
          onSetLevel={(level) => setLevel({ kind: "authenticated", id: "" }, level)}
          onRemove={() => remove({ kind: "authenticated", id: "" })}
        />
      </section>

      <p className="flex items-center gap-1.5 border-t border-border p-4 text-sm text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />
        You always keep full control of your own data.
      </p>
      <p className="px-4 pb-4 text-xs text-muted-foreground">
        Access that matches none of these levels (for example add-only access) is
        listed as Custom access. It can be removed here but not edited.
      </p>
    </div>
  );
}

/**
 * A folder whose own access differs between the folder and its contents: its raw access is
 * listed in plain words with nothing to change, so it is never hidden (int10 630 P-7).
 */
function ReadOnlyAccess({ access, ownerWebId }: { access: ResourceAccess; ownerWebId: string }) {
  const list = (label: string, entries: readonly CustomAccessEntry[]) => (
    <section className="flex flex-col gap-2 border-t border-border p-4" aria-label={label}>
      <h3 className="px-1 text-sm font-medium text-muted-foreground">{label}</h3>
      {entries.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">Nobody else.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {entries.map((entry) => {
            const who = entry.subject.id || subjectLabel(entry.subject);
            return (
              <li
                key={`${entry.subject.kind}:${entry.subject.id}`}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-3"
              >
                <UserCircle className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={entry.subject.id || undefined}>
                    {who}
                    {entry.subject.kind === "agent" && entry.subject.id === ownerWebId ? (
                      <span className="ml-1 text-muted-foreground">(you)</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground">{describeCustomModes(entry.modes)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
  return (
    <div className="flex-1 overflow-y-auto">
      <p role="status" className="p-4 text-sm text-muted-foreground">
        This folder&apos;s access is set differently for the folder and for what&apos;s inside it,
        so it&apos;s shown here but can&apos;t be changed from this panel.
      </p>
      {list("This folder", access.custom)}
      {list("What's inside", access.contents ?? [])}
    </div>
  );
}

/** One person/group row: name, level picker, inheritance badge, remove. */
function EntryRow({
  entry,
  isSelf,
  busy,
  onSetLevel,
  onRemove,
}: {
  entry: AccessEntry;
  isSelf: boolean;
  busy: boolean;
  onSetLevel: (level: AccessLevel) => void;
  onRemove: () => void;
}) {
  const Icon = entry.subject.kind === "group" ? Users : UserCircle;
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={entry.subject.id || undefined}>
          {/* Show a stable, distinguishing identifier for agents AND groups so
              two group grants are never visually identical (roborev). The full
              IRI stays available via the title attribute for accessibility. */}
          {entry.subject.kind === "agent" || entry.subject.kind === "group"
            ? entry.subject.id
            : subjectLabel(entry.subject)}
          {entry.subject.kind === "group" ? (
            <span className="ml-1 text-muted-foreground">(group)</span>
          ) : null}
          {isSelf ? <span className="ml-1 text-muted-foreground">(you)</span> : null}
        </p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {entry.source === "inherited" ? (
            <Badge variant="secondary" className="font-normal">
              Inherited
            </Badge>
          ) : null}
          {LEVEL_DESCRIPTION[entry.level]}
        </p>
      </div>
      <LevelPicker
        level={entry.level}
        // The owner's own Owner row has no valid level change: a downgrade is a
        // self-lockout (blocked) and re-selecting Owner is a no-op.
        disabled={busy || (isSelf && entry.level === "manager")}
        onChange={onSetLevel}
      />
      {/* The owner can't remove their own access (self-lockout). Inherited
          access is removed on the folder that grants it, not per item. */}
      {!isSelf ? (
        <Button
          variant="ghost"
          size="icon"
          disabled={busy || entry.source === "inherited"}
          title={entry.source === "inherited" ? INHERITED_REMOVAL_HINT : undefined}
          aria-label={`Remove access for ${entry.subject.id || subjectLabel(entry.subject)}`}
          onClick={onRemove}
        >
          <Trash2 className="size-4 text-destructive" aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

/** A subject whose access matches no level: plain-word modes and a remove action. */
function CustomRow({
  entry,
  isSelf,
  busy,
  onRemove,
}: {
  entry: CustomAccessEntry;
  isSelf: boolean;
  busy: boolean;
  onRemove: () => void;
}) {
  const who = entry.subject.id || subjectLabel(entry.subject);
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
      <UserCircle className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={entry.subject.id || undefined}>
          {who}
          {isSelf ? <span className="ml-1 text-muted-foreground">(you)</span> : null}
        </p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Badge variant="secondary" className="font-normal">
            Custom access
          </Badge>
          {entry.source === "inherited" ? (
            <Badge variant="secondary" className="font-normal">
              Inherited
            </Badge>
          ) : null}
          {describeCustomModes(entry.modes)}
        </p>
      </div>
      {!isSelf ? (
        <Button
          variant="ghost"
          size="icon"
          disabled={busy || entry.source === "inherited"}
          title={entry.source === "inherited" ? INHERITED_REMOVAL_HINT : undefined}
          aria-label={`Remove custom access for ${who}`}
          onClick={onRemove}
        >
          <Trash2 className="size-4 text-destructive" aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

/** Public / authenticated row with an inline level picker + "off". */
function PublicToggle({
  icon: Icon,
  title,
  subtitle,
  entry,
  custom,
  busy,
  onSetLevel,
  onRemove,
}: {
  icon: typeof Globe;
  title: string;
  subtitle: string;
  entry?: AccessEntry;
  /** Access that matches no level: shown as on, never as "off". */
  custom?: CustomAccessEntry;
  busy: boolean;
  onSetLevel: (level: AccessLevel) => void;
  onRemove: () => void;
}) {
  if (!entry && custom) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="secondary" className="font-normal">
              Custom access
            </Badge>
            {custom.source === "inherited" ? (
              <Badge variant="secondary" className="font-normal">
                Inherited
              </Badge>
            ) : null}
            {describeCustomModes(custom.modes)}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          disabled={busy || custom.source === "inherited"}
          title={custom.source === "inherited" ? INHERITED_REMOVAL_HINT : undefined}
          aria-label={`Turn off ${title}`}
          onClick={onRemove}
        >
          <Trash2 className="size-4 text-destructive" aria-hidden="true" />
        </Button>
      </div>
    );
  }
  const on = entry !== undefined;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {on && entry?.source === "inherited" ? (
            <Badge variant="secondary" className="font-normal">
              Inherited
            </Badge>
          ) : null}
          {on && entry ? LEVEL_DESCRIPTION[entry.level] : subtitle}
        </p>
      </div>
      {on ? (
        <>
          <LevelPicker
            level={entry.level}
            disabled={busy}
            onChange={onSetLevel}
            // Public/authenticated should never be Owner — drop that option.
            allowed={["viewer", "editor"]}
          />
          <Button
            variant="ghost"
            size="icon"
            disabled={busy || entry.source === "inherited"}
            title={entry.source === "inherited" ? INHERITED_REMOVAL_HINT : undefined}
            aria-label={`Turn off ${title}`}
            onClick={onRemove}
          >
            <Trash2 className="size-4 text-destructive" aria-hidden="true" />
          </Button>
        </>
      ) : (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => onSetLevel("viewer")}>
          Turn on
        </Button>
      )}
    </div>
  );
}

/** A small dropdown to choose a level (plain-language, no raw modes). */
function LevelPicker({
  level,
  disabled,
  onChange,
  allowed = LEVELS,
}: {
  level: AccessLevel;
  disabled?: boolean;
  onChange: (level: AccessLevel) => void;
  allowed?: AccessLevel[];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} className="shrink-0 gap-1">
          {LEVEL_LABEL[level]}
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {allowed.map((l) => (
          <DropdownMenuItem
            key={l}
            onSelect={() => onChange(l)}
            className="flex flex-col items-start gap-0.5"
          >
            <span className="flex w-full items-center justify-between font-medium">
              {LEVEL_LABEL[l]}
              {l === level ? <Check className="size-4 text-primary" aria-hidden="true" /> : null}
            </span>
            <span className="text-xs text-muted-foreground">{LEVEL_DESCRIPTION[l]}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Add a person (WebID) or group (group-doc IRI) at a chosen level. */
function AddPersonForm({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (subject: AccessSubject, level: AccessLevel) => void;
}) {
  const [value, setValue] = useState("");
  const [kind, setKind] = useState<"agent" | "group">("agent");
  const [level, setLevel] = useState<AccessLevel>("viewer");

  const trimmed = value.trim();
  const valid = isHttpUrl(trimmed);

  function submit() {
    if (!valid) return;
    onAdd({ kind, id: trimmed }, level);
    setValue("");
  }

  return (
    <form
      className="mt-1 flex flex-col gap-2 rounded-xl border border-dashed border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Label htmlFor="share-add" className="text-xs text-muted-foreground">
        Add by {kind === "agent" ? "WebID" : "group address"}
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id="share-add"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={
            kind === "agent"
              ? "https://example.org/profile/card#me"
              : "https://example.org/groups/team#it"
          }
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
        <LevelPicker level={level} disabled={busy} onChange={setLevel} />
        <Button type="submit" size="sm" disabled={busy || !valid}>
          {busy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="size-4" aria-hidden="true" />
          )}
          Add
        </Button>
      </div>
      <div className="flex items-center gap-3 text-xs">
        <button
          type="button"
          className={kind === "agent" ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}
          onClick={() => setKind("agent")}
        >
          A person
        </button>
        <button
          type="button"
          className={kind === "group" ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}
          onClick={() => setKind("group")}
        >
          A group
        </button>
        {trimmed && !valid ? (
          <span className="text-destructive">Enter a full web address (https://…).</span>
        ) : null}
      </div>
    </form>
  );
}

const INHERITED_REMOVAL_HINT = "Inherited from the folder — remove it on that folder.";

/** Inherited-access banner: what a change here does, and what it can't do. */
function InheritanceNotice() {
  return (
    <div className="flex items-start gap-3 border-b border-border bg-accent/30 p-4 text-sm">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="flex-1">
        <p className="font-medium">Access is inherited from the folder it lives in.</p>
        <p className="mt-0.5 text-muted-foreground">
          Your first change here creates access settings specific to this item,
          keeping everyone&apos;s current access. To remove inherited access, change
          it on the folder.
        </p>
      </div>
    </div>
  );
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Turn a mutation error into honest, plain-language toast copy. */
function mutationMessage(e: unknown): { title: string; description: string } {
  if (e instanceof SharingError) {
    return {
      title:
        e.code === "owner-lockout"
          ? "You can't remove your own access."
          : "Couldn't update access.",
      // SharingError messages are already plain-language (lib/resource-acl).
      description: e.message,
    };
  }
  return {
    title: "Couldn't update access.",
    description: "Check your connection and try again. The current settings are shown.",
  };
}
