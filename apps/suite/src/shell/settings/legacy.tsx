// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { fetchRdf } from "@jeswr/fetch-rdf";
import {
  isLegacyTarget,
  isWebId,
  type LegacyContact,
  type LegacyPlan,
  validPlan,
} from "@jeswr/pod-legacy";
import { Alert, AlertDescription, Button, Input } from "@jeswr/suite-ui";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { useEffect, useState } from "react";
import { formatDay } from "@/lib/dates";
import { useSuiteEnvironment } from "../environment";
import { folderName, grantPreview } from "../legacy/presentation";
import { LEGACY_DELETED, useLegacy } from "../legacy/provider";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { RequiresOnline } from "../sync/requires-online";
import { useOptionalUndo } from "../undo/provider";

type Person = { name: string; webId: string };
/** The device clock when a supplied time is not a valid Date; never an Invalid Date. */
function validNow(time: Date | undefined): Date {
  return time instanceof Date && Number.isFinite(time.getTime()) ? time : new Date();
}
export function RecoveryChecklist({
  account,
  issuers,
  provider,
}: {
  account: SuiteAccount;
  issuers: string[] | null;
  provider?: string | undefined;
}) {
  return (
    <section aria-labelledby="recovery-heading">
      <h2 id="recovery-heading">Your recovery checklist</h2>
      <p>
        Keep a copy of your Account ID:{" "}
        <a href={account.webId} rel="noopener noreferrer">
          {account.webId}
        </a>
      </p>
      <p>
        Sign-in provider:{" "}
        {account.issuer ??
          (account.kind === "demo" ? "Fictional demo provider" : "Not available in this session")}
      </p>
      {provider && isWebId(provider) ? (
        <a href={provider} rel="noopener noreferrer">
          Open your provider’s account page
        </a>
      ) : account.issuer && isWebId(account.issuer) ? (
        <a href={account.issuer} rel="noopener noreferrer">
          Open your sign-in provider to find account recovery
        </a>
      ) : null}
      <p>
        {issuers === null
          ? "Could not check backup sign-in providers."
          : issuers.length > 1
            ? `Your profile lists ${issuers.length} sign-in providers.`
            : "Your profile does not list a backup sign-in provider."}{" "}
        A backup provider is another identity provider authorised by your profile. It can help you
        sign in if your usual provider is unavailable. Your provider must support this; this page
        does not change your profile.
      </p>
      <p>
        Last data export: no export history is available yet.{" "}
        <a href="/settings/export">Export your data</a> and keep a recent copy somewhere you can
        reach without this account.
      </p>
      <p>
        Keep your provider’s recovery details up to date. Store recovery codes securely, and tell
        someone you trust where to find your instructions.
      </p>
    </section>
  );
}
export function LegacyEditor({
  initial,
  folders,
  people,
  onSave,
  onDelete,
  now = () => new Date(),
  notice = "",
}: {
  initial: LegacyPlan;
  folders: string[];
  people: Person[];
  onSave(plan: LegacyPlan): Promise<void>;
  onDelete?: (() => Promise<void>) | undefined;
  now?: () => Date;
  /** Shown on mount, e.g. after another tab's change replaced the draft. */
  notice?: string;
}) {
  const [plan, setPlan] = useState(initial);
  const [webId, setWebId] = useState("");
  const [name, setName] = useState("");
  const [scope, setScope] = useState<LegacyContact["scope"]>("containers");
  const [targets, setTargets] = useState<string[]>([]);
  const [folderIri, setFolderIri] = useState("");
  const [message, setMessage] = useState(notice);
  const [saving, setSaving] = useState(false);
  const available = [...new Set([...folders, ...targets])].filter((target) =>
    isLegacyTarget(target, plan.storage),
  );
  const add = () => {
    const contact: LegacyContact = {
      webId,
      displayName: name.trim(),
      scope,
      mode: "read",
      targets:
        scope === "whole-pod"
          ? available.filter((target) => !target.slice(plan.storage.length, -1).includes("/"))
          : targets,
    };
    const updated = { ...plan, contacts: [...plan.contacts, contact] };
    if (!validPlan(updated)) {
      setMessage("Enter a valid HTTPS WebID, a name, and at least one folder inside your pod.");
      return;
    }
    if (plan.contacts.some((c) => c.webId === webId)) {
      setMessage("This WebID is already a legacy contact. Remove it before changing its scope.");
      return;
    }
    setPlan(updated);
    setWebId("");
    setName("");
    setTargets([]);
    setMessage("Contact added to your draft. Save the plan to keep it.");
  };
  return (
    <section aria-labelledby="legacy-heading">
      <h2 id="legacy-heading">Your legacy plan</h2>
      <Alert>
        <AlertDescription>
          Your plan records your wishes only. Nothing is shared until the plan is due AND automatic
          enforcement exists. Automatic enforcement is not available. Contacts receive read-only
          access in the preview; no grants are applied.
        </AlertDescription>
      </Alert>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={plan.enabled}
          onChange={(e) => setPlan({ ...plan, enabled: e.target.checked })}
        />
        Enable legacy plan evaluation
      </label>
      <label>
        Inactivity period
        <select
          value={plan.inactivityMonths}
          onChange={(e) => setPlan({ ...plan, inactivityMonths: Number(e.target.value) })}
        >
          {[3, 6, 12, 18].map((months) => (
            <option value={months} key={months}>
              {months} months
            </option>
          ))}
        </select>
      </label>
      <label>
        Warn me before the due date
        <select
          value={[...plan.warningDays].sort((a, b) => b - a).join(",")}
          onChange={(e) => setPlan({ ...plan, warningDays: e.target.value.split(",").map(Number) })}
        >
          <option value="30,7">30 and 7 days before</option>
          <option value="60,30,7">60, 30 and 7 days before</option>
          <option value="7,1">7 and 1 days before</option>
        </select>
      </label>
      <p>
        Warnings appear in Settings while this app is open. No background email or delivery service
        is connected.
      </p>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={plan.notifyMeBy.includes("tray")}
          onChange={(e) =>
            setPlan({ ...plan, notifyMeBy: e.target.checked ? ["settings", "tray"] : ["settings"] })
          }
        />
        Also notify me in the notification tray
      </label>
      <ul>
        {plan.contacts.map((contact) => (
          <li key={contact.webId}>
            <strong>{contact.displayName}</strong> · {contact.webId}{" "}
            <Button
              variant="outline"
              onClick={() =>
                setPlan({ ...plan, contacts: plan.contacts.filter((c) => c !== contact) })
              }
              aria-label={`Remove ${contact.displayName}`}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <fieldset>
        <legend>Add a legacy contact</legend>
        {people.length > 0 && (
          <label>
            Choose from contacts
            <select
              defaultValue=""
              onChange={(e) => {
                const person = people.find((p) => p.webId === e.target.value);
                if (person) {
                  setWebId(person.webId);
                  setName(person.name);
                }
              }}
            >
              <option value="">Choose a contact with a WebID</option>
              {people.map((person) => (
                <option key={person.webId} value={person.webId}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label htmlFor="legacy-webid">
          Legacy contact WebID
          <Input
            id="legacy-webid"
            value={webId}
            onChange={(e) => setWebId(e.target.value)}
            placeholder="https://alex.example/profile/card#me"
          />
        </label>
        <label htmlFor="legacy-name">
          Display name
          <Input id="legacy-name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Access scope
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as LegacyContact["scope"])}
          >
            <option value="containers">Pick folders</option>
            <option value="whole-pod">Whole pod except settings (listed top-level folders)</option>
          </select>
        </label>
        {scope === "containers" && (
          <fieldset>
            <legend>Folders to include</legend>
            {available.map((folder) => (
              <label className="settings-toggle" key={folder}>
                <input
                  type="checkbox"
                  checked={targets.includes(folder)}
                  onChange={(e) =>
                    setTargets(
                      e.target.checked ? [...targets, folder] : targets.filter((t) => t !== folder),
                    )
                  }
                />
                {folderName(folder)}{" "}
                <span className="legacy-folder-path">{new URL(folder).pathname}</span>
              </label>
            ))}
            <label htmlFor="legacy-folder-iri">
              Another folder IRI
              <Input
                id="legacy-folder-iri"
                value={folderIri}
                onChange={(e) => setFolderIri(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              onClick={() => {
                try {
                  if (!isLegacyTarget(folderIri, plan.storage)) throw new Error();
                  setTargets([...new Set([...targets, folderIri])]);
                  setFolderIri("");
                } catch {
                  setMessage(
                    "Enter a folder IRI inside your pod, ending with /. Settings and its contents are excluded.",
                  );
                }
              }}
            >
              Include folder IRI
            </Button>
          </fieldset>
        )}
        <Button variant="outline" onClick={add}>
          Add legacy contact
        </Button>
      </fieldset>
      <section aria-label="Proposed access preview">
        <h3>Proposed access preview</h3>
        {grantPreview(plan).map((line) => (
          <p key={line}>{line}</p>
        ))}
        {!plan.enabled && <p>Evaluation is disabled. This is a preview of your saved wishes.</p>}
      </section>
      <RequiresOnline>
        <Button
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setMessage("Saving…");
            // A slow device clock must not produce modified < created, which would fail validation.
            void onSave({
              ...plan,
              modified: new Date(Math.max(validNow(now()).getTime(), plan.created.getTime())),
            })
              .then(
                () => setMessage("Legacy plan saved. Nothing has been shared."),
                (error: unknown) =>
                  setMessage(error instanceof Error ? error.message : "Could not save the plan."),
              )
              .finally(() => setSaving(false));
          }}
        >
          Save legacy plan
        </Button>
      </RequiresOnline>
      {onDelete && (
        <RequiresOnline>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => {
              setSaving(true);
              setMessage("Deleting…");
              void onDelete()
                .then(
                  () => setMessage("Legacy plan deleted. Nothing has been shared."),
                  (error: unknown) =>
                    setMessage(
                      error instanceof Error ? error.message : "Could not delete the plan.",
                    ),
                )
                .finally(() => setSaving(false));
            }}
          >
            Delete my legacy plan
          </Button>
        </RequiresOnline>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
/** The folder names a saved plan covers, for one person. */
function coverage(contact: LegacyContact): string {
  if (contact.scope === "whole-pod") return "everything except your settings";
  return new Intl.ListFormat("en-GB").format(contact.targets.map(folderName));
}
/**
 * A plan saved before the editor was hidden: what it says, that it does nothing, and Delete.
 * The plan can come back in full, so deleting offers Undo rather than asking first.
 */
function SavedPlan({
  plan,
  notice,
  onDelete,
}: {
  plan: LegacyPlan;
  notice: string;
  onDelete(): Promise<void>;
}) {
  const [message, setMessage] = useState(notice);
  const [deleting, setDeleting] = useState(false);
  return (
    <section aria-labelledby="legacy-heading">
      <h2 id="legacy-heading">Your saved wishes</h2>
      <Alert>
        <AlertDescription>
          Nobody has been given access, and nobody will be: Solid Suite can't act on this plan. Tell
          the people you trust what you want, and keep instructions somewhere they can find them.
        </AlertDescription>
      </Alert>
      {plan.contacts.length ? (
        <>
          <p>
            After {plan.inactivityMonths} months without activity, you wanted these people to see:
          </p>
          <ul>
            {plan.contacts.map((contact) => (
              <li key={contact.webId}>
                <strong>{contact.displayName}</strong>: {coverage(contact)}
                <br />
                <span className="legacy-folder-path">{contact.webId}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>Your plan names nobody.</p>
      )}
      <p>Written on {formatDay(plan.created)}.</p>
      <DeletePlan
        disabled={deleting}
        onClick={() => {
          setDeleting(true);
          setMessage("Deleting…");
          void onDelete()
            .then(
              () => setMessage(""),
              (error: unknown) => setMessage(failureText(error)),
            )
            .finally(() => setDeleting(false));
        }}
      />
      <p role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
const failureText = (error: unknown) =>
  error instanceof Error ? error.message : "Could not delete the plan.";
function DeletePlan({ disabled, onClick }: { disabled: boolean; onClick(): void }) {
  return (
    <RequiresOnline>
      <Button variant="outline" disabled={disabled} onClick={onClick}>
        Delete my legacy plan
      </Button>
    </RequiresOnline>
  );
}
/** A plan that can't be read or checked: all that is left to do is delete it. */
function UnreadablePlan({
  label,
  children,
  onDelete,
}: {
  label: string;
  children: string;
  onDelete(): Promise<void>;
}) {
  const [message, setMessage] = useState("");
  return (
    <section aria-label={label}>
      <p>{children}</p>
      <DeletePlan
        disabled={message === "Deleting…"}
        onClick={() => {
          setMessage("Deleting…");
          void onDelete().then(
            () => setMessage(""),
            (error: unknown) => setMessage(failureText(error)),
          );
        }}
      />
      <p role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
/**
 * The recovery checklist, and any plan saved earlier. New plans are not offered (LegacyEditor):
 * nothing carries a plan out yet, so filling one in would promise a family something untrue.
 */
export function LegacySettings() {
  const { active } = useAccounts();
  const { session, error, withdraw } = useLegacy();
  const undo = useOptionalUndo();
  const env = useSuiteEnvironment();
  const [profile, setProfile] = useState<{
    account: SuiteAccount;
    issuers: string[] | null;
  } | null>(null);
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const { account } = session;
    void (async () => {
      let issuers: string[] | null = null;
      try {
        const { dataset } = await fetchRdf(account.webId, {
          fetch: session.fetch,
          maxBytes: 1024 * 1024,
        });
        issuers = [...new Agent(account.webId, dataset, DataFactory).oidcIssuer].filter(isWebId);
      } catch {
        /* Unknown, never claim a backup. */
      }
      if (!cancelled) setProfile({ account, issuers });
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);
  if (!active) return null;
  const snapshot = session?.snapshot;
  const plan = snapshot?.plan;
  return (
    <div className="legacy-settings">
      <RecoveryChecklist
        account={active}
        issuers={profile?.account === active ? profile.issuers : null}
        provider={env.NEXT_PUBLIC_SUITE_IDP_ACCOUNT_URL}
      />
      {error && <p role="alert">{error}</p>}
      {withdraw && (
        <UnreadablePlan label="Delete the unverified legacy plan" onDelete={withdraw}>
          You can still delete the saved plan. Deleting does not share anything or change who can
          access your settings.
        </UnreadablePlan>
      )}
      {session && snapshot?.invalid && (
        <UnreadablePlan
          label="Delete the unreadable legacy plan"
          onDelete={() => session.delete(snapshot)}
        >
          Your saved legacy plan could not be read, so nothing is evaluated or shared. You can
          delete it.
        </UnreadablePlan>
      )}
      {session && snapshot && plan && (
        <SavedPlan
          // A change made in another tab replaces the plan and says so.
          key={`${active.id}:${session.revision}`}
          plan={plan}
          // Undo brings a plan back after the session last said it was deleted.
          notice={session.notice === LEGACY_DELETED ? "" : session.notice}
          onDelete={async () => {
            await session.delete(snapshot);
            undo?.push({ label: "Legacy plan deleted", undo: () => session.save(plan, null) });
          }}
        />
      )}
    </div>
  );
}
