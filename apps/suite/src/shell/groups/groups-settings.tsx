// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type DeletionReview,
  GROUP_PRIVACY,
  GROUP_UNSAFE,
  type GroupDirectory,
  type SharedGroup,
  type UnreadableGroup,
  type UnverifiedFolder,
} from "@jeswr/suite-groups";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  PeoplePicker,
  type SharingPerson,
} from "@jeswr/suite-ui";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useAccounts } from "../session/accounts-provider";
import { loadSharingContacts } from "../share/contacts";
import { useNeedsConnection } from "../sync/requires-online";
import { type GroupsSession, groupDirectory } from "./client";
import { familySpaces } from "./family-spaces";
import { foreignFiles, removeForeignFile } from "./foreign-files";
import { UnreadableGroups } from "./unreadable-groups";
import { RESOLVED, UnverifiedNotice } from "./unverified-notice";

const profile = () => ({ loading: false });
/** Lists the foreign files for `set`; a failed listing keeps the last one. */
async function refreshForeign(
  session: GroupsSession,
  directory: GroupDirectory,
  set: (found: string[]) => void,
) {
  try {
    set(await foreignFiles(session, directory.container));
  } catch {
    /* Listing is advisory: the folder's own checks are unaffected. */
  }
}
/** Whether `error` says that the groups folder is not safe and all it lacks is public access. */
async function canRepair(directory: GroupDirectory | undefined, error: unknown) {
  if (!directory || !(error instanceof Error) || error.message !== GROUP_UNSAFE) return false;
  return directory.repairable().catch(() => false);
}
const people = (count: number) => `${count} ${count === 1 ? "member" : "members"}`;
export function GroupsSettings() {
  const { active, fetch, isActiveAccount } = useAccounts();
  const session = useMemo(
    () =>
      active && {
        fetch: (async (input, init) => {
          if (!isActiveAccount(active.id)) throw new Error("Group session changed");
          const response = await fetch(input, init);
          if (!isActiveAccount(active.id)) throw new Error("Group session changed");
          return response;
        }) as typeof fetch,
        webId: active.webId,
        storageUrl: active.storageUrl,
        mode: active.kind,
      },
    [active, fetch, isActiveAccount],
  );
  return session ? <GroupsPanel key={`${active?.id}:${session.webId}`} session={session} /> : null;
}
function GroupsPanel({ session }: { session: GroupsSession }) {
  const connection = useNeedsConnection();
  const [directory, setDirectory] = useState<GroupDirectory>();
  const [ready, setReady] = useState(false);
  const [groups, setGroups] = useState<SharedGroup[]>([]);
  const [unverified, setUnverified] = useState<UnverifiedFolder[]>([]);
  const [name, setName] = useState("");
  const [members, setMembers] = useState<SharingPerson[]>([]);
  const [contacts, setContacts] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [resolved, setResolved] = useState("");
  // Bumped after the owner resolves an unverified folder, to move focus to the outcome.
  const [outcome, setOutcome] = useState(0);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  /** The group whose deletion is asked about; what it can open is read while the question shows. */
  const [deleting, setDeleting] = useState<{ group: SharedGroup; review?: DeletionReview }>();
  // The groups folder only lost its public access, which one button gives back.
  const [repair, setRepair] = useState(false);
  const [family, setFamily] = useState(false);
  const [spaces, setSpaces] = useState<string[]>([]);
  const [role, setRole] = useState<"viewer" | "editor">("editor");
  const [contactError, setContactError] = useState("");
  // Documents among the groups that can't be used as one; the others are listed without them.
  const [unreadable, setUnreadable] = useState<UnreadableGroup[]>([]);
  // Files others left in the public groups folder; listed for removal, never read (sst-kk3o).
  const [foreign, setForeign] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    let found: GroupDirectory | undefined;
    void groupDirectory(session)
      .then(async (directory) => {
        found = directory;
        // The directory is kept even when listing is refused, so the owner can resolve a
        // folder changed outside the suite.
        if (live) setDirectory(directory);
        void refreshForeign(session, directory, (found) => live && setForeign(found));
        const pending = await directory.unverified();
        if (live) setUnverified(pending);
        const { groups, unreadable } = await directory.listing();
        if (live) {
          setGroups(groups);
          setUnreadable(unreadable);
          setReady(true);
        }
      })
      .catch(async (error) => {
        const repairable = await canRepair(found, error);
        if (!live) return;
        setRepair(repairable);
        if (!repairable) setMessage(error.message);
      });
    void loadSharingContacts(session).then(
      ({ people }) => {
        if (live) setContacts(people);
      },
      () => {
        if (live)
          setContactError(
            "Your contacts could not be loaded. You can still add people by account ID.",
          );
      },
    );
    return () => {
      live = false;
    };
  }, [session]);
  useEffect(() => {
    if (outcome) (alertRef.current ?? statusRef.current)?.focus();
  }, [outcome]);
  /**
   * The owner's decision on an unverified folder; focus then moves to what happened. Keep is bound
   * to the documents the owner was shown, so a folder that changed since is not kept.
   */
  async function resolve(folder: UnverifiedFolder, decision: "keep" | "discard") {
    setResolved("");
    // Announced only when the decision and the refresh after it both succeeded: a failed refresh
    // shows its error alone, never next to the outcome.
    if (
      await act((directory) =>
        directory.verifyFolder(
          folder.folder,
          decision,
          folder.documents,
          Object.fromEntries(folder.contents.map((content) => [content.url, content.etag])),
        ),
      )
    )
      setResolved(RESOLVED[folder.folder][decision]);
    setOutcome((count) => count + 1);
  }
  /** A Family group's name when it is a listed (trusted) group, otherwise its address. */
  const familyName = (id: string) => groups.find((group) => group.id === id)?.name ?? id;
  /** Runs `action`, then refreshes; true only when both succeeded. */
  async function act(action: (directory: GroupDirectory) => Promise<unknown>) {
    if (!directory || writing.current || connection.disabled) return false;
    writing.current = true;
    setBusy(true);
    setMessage("");
    const refresh = async () => {
      setUnverified(await directory.unverified());
      const { groups, unreadable } = await directory.listing();
      setGroups(groups);
      setUnreadable(unreadable);
      setReady(true);
      setRepair(false);
      await refreshForeign(session, directory, setForeign);
    };
    try {
      await action(directory);
      await refresh();
      return true;
    } catch (error) {
      const repairable = await canRepair(directory, error);
      setRepair(repairable);
      if (!repairable)
        setMessage(error instanceof Error ? error.message : "The group change could not be saved");
      try {
        await refresh();
      } catch {
        /* Keep the last confirmed list while storage is unavailable. */
      }
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  /** Runs `action` and announces `done`, or the error, where focus then goes. */
  async function announce(action: (directory: GroupDirectory) => Promise<unknown>, done: string) {
    setResolved("");
    if (await act(action)) setResolved(done);
    setOutcome((count) => count + 1);
  }
  /** Asks at once, then reads what the group can open: on a large pod that takes a while. */
  async function askDelete(group: SharedGroup) {
    if (!directory || writing.current || connection.disabled) return;
    setDeleting({ group });
    setMessage("");
    try {
      const review = await directory.grants(group.id);
      // Dropped when the question was cancelled, or asked about another group, meanwhile.
      setDeleting((now) => (now?.group === group ? { group, review } : now));
    } catch (error) {
      setDeleting((now) => (now?.group === group ? undefined : now));
      setMessage(error instanceof Error ? error.message : "The group could not be checked");
      setOutcome((count) => count + 1);
    }
  }
  const familyOptions = (id: string) => (
    <FamilyOptions id={id} spaces={spaces} setSpaces={setSpaces} role={role} setRole={setRole} />
  );
  return (
    <>
      <header>
        <h2>Share with your groups</h2>
        <p>Share with your family, team or club from any app.</p>
      </header>
      <p>{GROUP_PRIVACY}</p>
      <p>
        Someone you remove from a group loses what you shared with it. They keep what you shared
        with them directly, and any copies they made.
      </p>
      {repair && (
        <section aria-label="Repair group sharing">
          <h2>Group sharing has stopped working</h2>
          <p>
            Your groups folder isn't public any more, so nobody's server can check who is in your
            groups. Your groups are still stored.
          </p>
          <p>
            Repairing lets anyone read the names and members of your groups again, and any other
            file in that folder. Only you can change them.
          </p>
          <div className="settings-choice-row">
            <Button
              disabled={busy || connection.disabled}
              onClick={() =>
                void announce((directory) => directory.repairAccess(), "Group sharing repaired.")
              }
            >
              Repair group access
            </Button>
          </div>
        </section>
      )}
      {message && (
        <p ref={alertRef} role="alert" tabIndex={-1}>
          {message}
        </p>
      )}
      {resolved && (
        <p ref={statusRef} role="status" tabIndex={-1}>
          {resolved}
        </p>
      )}
      {busy && <p role="status">Saving groups…</p>}
      {connection.disabled && <p role="status">{connection.reason}</p>}
      {unverified.map((folder) => (
        <UnverifiedNotice
          key={folder.folder}
          folder={folder}
          busy={busy || connection.disabled}
          family={familyName}
          resolve={(decision) => void resolve(folder, decision)}
        />
      ))}
      {foreign.length > 0 && (
        <section aria-label="Other files in your groups folder">
          <h2>Other files in your groups folder</h2>
          <p>
            These files are not groups. Someone else or another app put them in your public groups
            folder, so anyone may be able to read them. Groups never use them.
          </p>
          <ul>
            {foreign.map((url) => (
              <li key={url} className="su-account-id">
                {url}{" "}
                <Button
                  variant="ghost"
                  aria-label={`Remove ${url}`}
                  disabled={busy || connection.disabled}
                  onClick={() =>
                    void act((directory) => removeForeignFile(session, directory.container, url))
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Your groups">
        <h2>Your groups</h2>
        <UnreadableGroups groups={unreadable} />
        {ready && !groups.length && !unreadable.length && <p>No groups yet.</p>}
        {groups.length > 0 && (
          <ul className="settings-groups">
            {groups.map((group) => (
              <GroupRow
                key={group.id}
                group={group}
                own={session.webId}
                contacts={contacts}
                busy={busy || connection.disabled}
                act={act}
                onDelete={() => void askDelete(group)}
                familyOptions={familyOptions(`family-${group.id}`)}
                setup={async (directory) => {
                  const results = await directory.setupFamily(
                    group.id,
                    familySpaces(session, spaces, role),
                  );
                  if (results.some((result) => !result.delivered))
                    setMessage("Family saved. Some invitations could not be delivered.");
                }}
              />
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Create group">
        <h2>{family ? "Set up Family" : "New group"}</h2>
        <fieldset className="settings-group-form" disabled={!ready || busy || connection.disabled}>
          <div>
            <Label htmlFor="group-name">Group name</Label>
            <Input id="group-name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <PeoplePicker
            contacts={{ people: contacts, state: { kind: "ready" } }}
            value={members}
            onChange={setMembers}
            query={query}
            onQueryChange={setQuery}
            useProfile={profile}
          />
          {contactError && <p role="status">{contactError}</p>}
          {family && familyOptions("family")}
          <div className="settings-choice-row">
            <Button
              disabled={!name.trim()}
              onClick={() =>
                void act(async (directory) => {
                  const group = await directory.create(
                    name,
                    members.map((member) => member.webId),
                  );
                  setName("");
                  setMembers([]);
                  setQuery("");
                  if (family) {
                    const results = await directory.setupFamily(
                      group.id,
                      familySpaces(session, spaces, role),
                    );
                    if (results.some((result) => !result.delivered))
                      setMessage("Family created. Some invitations could not be delivered.");
                  }
                  setFamily(false);
                })
              }
            >
              {family ? "Create Family" : "Create group"}
            </Button>
            {family ? (
              <Button
                variant="outline"
                onClick={() => {
                  setFamily(false);
                  setName("");
                }}
              >
                Cancel
              </Button>
            ) : (
              !groups.some((group) => group.family) && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setFamily(true);
                    setName("Family");
                  }}
                >
                  Set up Family
                </Button>
              )
            )}
          </div>
        </fieldset>
      </section>
      {deleting && (
        <DeleteQuestion
          {...deleting}
          storage={session.storageUrl}
          busy={busy || connection.disabled}
          onCancel={() => setDeleting(undefined)}
          onDelete={(review) => {
            setDeleting(undefined);
            void announce(
              (directory) => directory.delete(review),
              `Deleted "${deleting.group.name}".`,
            );
          }}
        />
      )}
    </>
  );
}
/** What a Family group shares as it is set up; the group's own page and the new group share it. */
function FamilyOptions({
  id,
  spaces,
  setSpaces,
  role,
  setRole,
}: {
  id: string;
  spaces: readonly string[];
  setSpaces(change: (before: string[]) => string[]): void;
  role: "viewer" | "editor";
  setRole(role: "viewer" | "editor"): void;
}) {
  return (
    <>
      <fieldset>
        <legend>Share with the whole family</legend>
        {[
          ["calendar", "Family calendar"],
          ["photos", "Family photo album"],
          ["tasks", "Family task list"],
        ].map(([key, label]) => (
          <label key={key} className="settings-toggle">
            <input
              type="checkbox"
              checked={spaces.includes(key as string)}
              onChange={(event) =>
                setSpaces((before) =>
                  event.target.checked
                    ? [...before, key as string]
                    : before.filter((value) => value !== key),
                )
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <label htmlFor={`${id}-role`}>
        Members can
        <select
          id={`${id}-role`}
          value={role}
          onChange={(event) => setRole(event.target.value as "viewer" | "editor")}
        >
          <option value="viewer">See what is shared</option>
          <option value="editor">See and change what is shared</option>
        </select>
      </label>
      <p>Each member is sent one invitation. If it can't be delivered, they still have access.</p>
    </>
  );
}
/** A place in the pod as a path; other addresses in full. */
const pathIn = (url: string, storage: string) => {
  if (!url.startsWith(storage)) return url;
  try {
    return decodeURIComponent(url.slice(storage.length)) || "Your whole pod";
  } catch {
    return url.slice(storage.length);
  }
};
function DeleteQuestion({
  group,
  review,
  storage,
  busy,
  onCancel,
  onDelete,
}: {
  group: SharedGroup;
  review?: DeletionReview;
  storage: string;
  busy: boolean;
  onCancel(): void;
  onDelete(review: DeletionReview): void;
}) {
  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete "{group.name}"?</AlertDialogTitle>
          <AlertDialogDescription>
            Its members lose everything shared with this group, also what other people shared with
            it. The shared files themselves stay. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!review ? (
          <p role="status">Checking what you shared with this group…</p>
        ) : review.resources.length ? (
          <div>
            <p>You shared this with the group:</p>
            <ul className="settings-group-shared">
              {review.resources.map((url) => (
                <li key={url} title={url}>
                  {pathIn(url, storage)}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p>You haven't shared anything with this group.</p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy || !review}
            onClick={() => review && onDelete(review)}
          >
            Delete group
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
/** One group: its name and size, opening to edit it, and a menu. */
function GroupRow({
  group,
  own,
  contacts,
  busy,
  act,
  onDelete,
  familyOptions,
  setup,
}: {
  group: SharedGroup;
  /** The owner's own account ID, shown as "You". */
  own: string;
  contacts: SharingPerson[];
  busy: boolean;
  act(action: (directory: GroupDirectory) => Promise<unknown>): Promise<unknown>;
  onDelete(): void;
  familyOptions: ReactNode;
  setup(directory: GroupDirectory): Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(group.name);
  const [members, setMembers] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const id = useId();
  const nameOf = (member: string) =>
    member === own
      ? "You"
      : (contacts.find((person) => person.webId === member)?.displayName ?? member);
  return (
    <li>
      <section aria-label={group.name}>
        <div className="settings-group-row">
          <h3>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpen(!open)}
            >
              <span>
                {group.name}
                <span className="settings-group-about">
                  {people(group.members.length)}
                  {group.family ? " · Family group" : ""}
                </span>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          </h3>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="ghost" label={`Options for ${group.name}`}>
                <MoreHorizontal size={20} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setOpen(true)}>Edit</DropdownMenuItem>
              <DropdownMenuItem disabled={busy} variant="destructive" onSelect={onDelete}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <fieldset id={id} className="settings-group-form" hidden={!open} disabled={busy}>
          <div>
            <Label htmlFor={`${id}-name`}>Group name</Label>
            <div className="settings-group-line">
              <Input
                id={`${id}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                variant="outline"
                disabled={!name.trim() || name === group.name}
                onClick={() => void act((directory) => directory.rename(group.id, name))}
              >
                Rename
              </Button>
            </div>
          </div>
          <ul className="settings-group-members" aria-label={`Members of ${group.name}`}>
            {group.members.map((member) => (
              <li key={member} title={member}>
                <span>{nameOf(member)}</span>
                <Button
                  variant="ghost"
                  aria-label={`Remove ${nameOf(member)} from ${group.name}`}
                  onClick={() => void act((directory) => directory.removeMember(group.id, member))}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <PeoplePicker
            contacts={{
              people: contacts.filter((person) => !group.members.includes(person.webId)),
              state: { kind: "ready" },
            }}
            value={members}
            onChange={setMembers}
            query={query}
            onQueryChange={setQuery}
            useProfile={profile}
          />
          {members.length > 0 && (
            <div className="settings-choice-row">
              <Button
                onClick={() =>
                  void act(async (directory) => {
                    for (const member of members) await directory.addMember(group.id, member.webId);
                    setMembers([]);
                    setQuery("");
                  })
                }
              >
                Add to {group.name}
              </Button>
            </div>
          )}
          <details>
            <summary>{group.family ? "Family setup" : "Make this your Family group"}</summary>
            <div className="settings-group-form">
              {familyOptions}
              <div className="settings-choice-row">
                <Button variant="outline" onClick={() => void act(setup)}>
                  {group.family ? "Save and invite new members" : "Make Family group"}
                </Button>
              </div>
            </div>
          </details>
        </fieldset>
      </section>
    </li>
  );
}
