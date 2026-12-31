// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RoleGrant, readGrants, removeGrant } from "@jeswr/pod-access/roles";
import {
  GROUP_UNSAFE,
  GROUP_UNSUPPORTED,
  type SharedGroup,
  type UnreadableGroup,
} from "@jeswr/suite-groups";
import { useT } from "@jeswr/suite-i18n/react";
import { Avatar, AvatarFallback, Button, RoleSelect, type SharingPerson } from "@jeswr/suite-ui";
import {
  createContext,
  type Ref,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useDisplayPreferences } from "../settings/display";
import {
  bounded,
  SAVE_RELOAD_TIMEOUT_MS,
  SAVE_WRITE_TIMEOUT_MS,
  ShareTimeoutError,
} from "../share/bounded";
import styles from "../share/share.module.css";
import { useShareNames, useShareSession } from "../share/share-people";
import { useNeedsConnection } from "../sync/requires-online";
import { type GroupsSession, groupDirectory } from "./client";
import { UnreadableGroups } from "./unreadable-groups";

/**
 * For an app that keeps its own files in step with a group's access: called with the group before
 * its removal is sent. The returned function is called once the removal has settled, also when it
 * failed or timed out, or the dialog has closed meanwhile: what applies then has to be read.
 * A context, because the sharing dialog renders the groups by itself.
 */
export const GroupRemovalContext = createContext<((group: string) => () => void) | undefined>(
  undefined,
);
const memberCount = ({ members }: SharedGroup) =>
  members.length === 1 ? "1 member" : `${members.length} members`;
/** Roles a group can hold. */
export type GroupRole = "viewer" | "editor";

/** A folder can coordinate its own permission with documents stored in other apps.
 * Once the folder is confirmed its row must refresh even if a document fails. */
export type GroupChangeHandler = (
  change: { id: string; name: string; before: GroupRole | null; role: GroupRole | null },
  signal: AbortSignal,
  folderSaved: () => void,
) => Promise<void>;

/** A companion with its own verified access rules. Only that target uses
 * the app's handler. Group membership and suitability still go through
 * the directory, and every other target uses the normal SDK path. */
export interface GroupPart {
  resource: string;
  read(signal?: AbortSignal): Promise<readonly RoleGrant[]>;
  change(
    id: string,
    role: GroupRole | null,
    signal: AbortSignal,
    expected?: GroupRole | null,
  ): Promise<void>;
}
/** The dialog's one Add button shares with the groups that were picked through this. */
export interface GroupSharingHandle {
  /**
   * `complete` once every group has access; a failure is shown in the group section. `members`
   * are the people in the groups that got access, for the dialog to tell.
   */
  share(
    groups: readonly string[],
    role: GroupRole,
  ): Promise<{ complete: boolean; members: string[] }>;
}
/**
 * Shared by every suite sharing dialog; group identity stays symbolic in the ACL. Lists the groups
 * with access; the dialog's own picker offers the others (`onChoices`) and adds them (`ref`).
 */
export function GroupSharing({
  session,
  url,
  disabled,
  onSaved,
  onRemoved,
  onShared,
  onUnsupported,
  onRetryRead,
  changeGroup,
  hold,
  removeOnly = false,
  noGroupGrants = false,
  targets = [url],
  part,
  onChoices,
  ref,
}: {
  session: GroupsSession;
  url: string;
  disabled?: boolean;
  onSaved?(incomplete?: boolean): void;
  changeGroup?: GroupChangeHandler | undefined;
  /**
   * AUTHORED-BY Claude Opus 5.6: a group's access to every target was removed. `unclear`: saving
   * took too long, so it may have been.
   */
  onRemoved?(group: { id: string; name: string }, unclear?: boolean, reduced?: boolean): void;
  /** AUTHORED-BY Claude Opus 5.6: this pod can't share with groups. */
  onUnsupported?(): void;
  /** Give focus back to the picker before its retry button disappears. */
  onRetryRead?(): void;
  /** AUTHORED-BY Claude Opus 5.6: a group was given access. */
  onShared?(group: { id: string; name: string }): void;
  /**
   * AUTHORED-BY Claude Opus 5.5: take the dialog's hold for one group write; call the returned
   * release once the write settles or times out, never earlier (also not on unmount: sst-5446).
   */
  hold?(): () => void;
  /**
   * AUTHORED-BY Claude Opus 5.6: name the groups that have access and let the owner remove it,
   * without offering to add one (for items that aren't shared with groups from their own app).
   */
  removeOnly?: boolean;
  /** The opening read already checked every target and found no groups on any of them. */
  noGroupGrants?: boolean;
  targets?: string[] | undefined;
  part?: GroupPart | undefined;
  /**
   * Told which groups can be added, including those that an unfinished save left with access to
   * only part of the item, and which already have access to all of it. Both are empty until the
   * list and its grants have loaded.
   */
  onChoices?(groups: SharingPerson[], shared: SharingPerson[]): void;
  ref?: Ref<GroupSharingHandle>;
}) {
  const connection = useNeedsConnection();
  const { accountIds } = useDisplayPreferences();
  const rowId = useId();
  const t = useT();
  const onRemoval = useContext(GroupRemovalContext);
  const [groups, setGroups] = useState<SharedGroup[]>([]);
  const [unreadable, setUnreadable] = useState<UnreadableGroup[]>([]);
  const [grants, setGrants] = useState<RoleGrant[]>([]);
  /** The groups with access to every target. */
  const [complete, setComplete] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [saving, setSaving] = useState(false);
  // Unmounting (the dialog closed) asks a share in flight to stop; its hold lasts until it
  // settles or times out, since the write may still land. A removal only narrows access, so it
  // runs on under the timeout alone.
  const closing = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    closing.current = controller;
    return () => controller.abort();
  }, []);
  const writing = useRef(false);
  const [revision, setRevision] = useState(0);
  // A successful share reloads both the dialog and this list. A new handler
  // for the same session and target must not start a second, overlapping
  // reload just as the group becomes available for removal.
  const targetKey = [part?.resource, ...targets].join("\n");
  async function readTarget(target: string, signal?: AbortSignal) {
    if (target === part?.resource) return part.read(signal);
    const { grants } = await readGrants(target, {
      fetch: signal ? (input, init) => session.fetch(input, { ...init, signal }) : session.fetch,
      root: session.storageUrl,
      model: "wac",
      kind: target.endsWith("/") ? "folder" : "resource",
    });
    return grants;
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision reloads grants after a mutation; targetKey covers the targets and companion read by readTarget.
  useEffect(() => {
    const request = new AbortController();
    setReady(false);
    setUnsupported(false);
    setReadFailed(false);
    async function read(signal: AbortSignal) {
      const directory = await groupDirectory(session);
      const { groups, unreadable } = await directory.listing();
      signal.throwIfAborted();
      // A group stays listed while ANY backing resource still holds it, so a partly failed
      // removal never hides access that remains on another target.
      const held = new Map<string, RoleGrant>();
      // Adding a group writes `targets`, so those are what it takes to have access.
      const wanted = new Set(targets);
      const counts = new Map<string, number>();
      // Always reload after a group change, including one that only partly succeeded.
      const checked = noGroupGrants && revision === 0;
      for (const target of checked ? [] : new Set([url, ...targets])) {
        const grants = await readTarget(target, signal);
        signal.throwIfAborted();
        const here = new Set<string>();
        for (const grant of grants) {
          if (grant.agent.type !== "group") continue;
          here.add(grant.agent.id);
          const prior = held.get(grant.agent.id);
          held.set(
            grant.agent.id,
            prior ? { ...prior, inherited: prior.inherited || grant.inherited } : grant,
          );
        }
        if (wanted.has(target)) for (const id of here) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      if (!request.signal.aborted) {
        setGroups(groups);
        setUnreadable(unreadable);
        setGrants([...held.values()]);
        setComplete(
          new Set([...counts].flatMap(([id, count]) => (count === wanted.size ? id : []))),
        );
        setReady(true);
      }
    }
    const result = changeGroup
      ? bounded(read, SAVE_RELOAD_TIMEOUT_MS, "Folder groups", request.signal)
      : read(request.signal);
    void result.catch((error) => {
      if (request.signal.aborted) return;
      if (error instanceof Error && error.message === GROUP_UNSUPPORTED) {
        setUnsupported(true);
        onUnsupported?.();
        return;
      }
      if (changeGroup) setReadFailed(true);
      else
        setMessage(
          error instanceof Error
            ? error.message === GROUP_UNSAFE
              ? "Group sharing has stopped working. Open Groups & family below to see why."
              : error.message
            : "Groups couldn't be loaded",
        );
    });
    return () => request.abort();
  }, [session, url, targetKey, revision, noGroupGrants]);
  const [choices, holders] = useMemo(() => {
    if (!ready) return [[], []];
    const named = groups.map((group) => ({
      webId: group.id,
      displayName: `${group.name} · ${memberCount(group)}`,
    }));
    return [
      removeOnly ? [] : named.filter((group) => !complete.has(group.webId)),
      [
        ...named.filter((group) => complete.has(group.webId)),
        // Someone else's group: it can't be added here, and is no person either.
        ...grants.flatMap(({ agent }) =>
          agent.type === "group" && !groups.some((group) => group.id === agent.id)
            ? [{ webId: agent.id }]
            : [],
        ),
      ],
    ];
  }, [ready, groups, grants, complete, removeOnly]);
  useEffect(() => onChoices?.(choices, holders), [onChoices, choices, holders]);
  // The dialog checks its own state before calling; `disabled` may be one render behind here.
  useImperativeHandle(ref, () => ({
    share: async (ids, role) => {
      const members = new Set<string>();
      const complete = await save((signal, saved) => share(signal, ids, role, members, saved), {
        // Access can be saved although its answer was lost: none of these had it before.
        landed: async () => {
          const found = await Promise.all(ids.map(hasAccess));
          for (const id of ids.filter((_, index) => found[index])) shared(id, members);
          return found.every(Boolean);
        },
      });
      return { complete, members: [...members] };
    },
  }));
  /**
   * `removing` is the group that `write` takes access from. `landed` finds out, after a failure
   * and before anything else can be saved, whether everything was saved all the same.
   */
  async function save(
    write: (signal: AbortSignal, onSaved: () => void) => Promise<void>,
    {
      removing,
      reduced,
      landed,
    }: { removing?: string; reduced?: boolean; landed?: () => Promise<boolean> } = {},
  ) {
    if (writing.current || !ready || connection.disabled) return false;
    writing.current = true;
    setSaving(true);
    setMessage("");
    const release = hold?.();
    const cancel = removing ? undefined : closing.current.signal;
    const leaving = removing
      ? { id: removing, name: groups.find((g) => g.id === removing)?.name ?? removing }
      : undefined;
    let saved = false;
    const settled = removing ? onRemoval?.(removing) : undefined;
    try {
      await bounded(
        (signal) =>
          write(signal, () => {
            // The folder can be saved even if updating a linked document fails.
            saved = true;
            if (leaving) {
              if (reduced) onRemoved?.(leaving, false, true);
              else onRemoved?.(leaving);
            }
          }),
        SAVE_WRITE_TIMEOUT_MS,
        "Group sharing write",
        cancel,
      ).finally(settled);
      onSaved?.();
      return true;
    } catch (error) {
      if (!changeGroup && (await landed?.())) {
        onSaved?.();
        return true;
      }
      const unknown = error instanceof ShareTimeoutError;
      if (unknown && leaving && !saved) {
        if (reduced) onRemoved?.(leaving, true, true);
        else onRemoved?.(leaving, true);
      }
      setMessage(
        unknown
          ? "Saving group access is taking too long. Review Permissions before retrying."
          : `Group access couldn't be fully saved. Review Permissions before retrying. ${error instanceof Error ? error.message : "Try again."}`,
      );
      // A share the dialog stopped (timeout or close) may have landed in part: the host
      // refreshes as for a save. Every request it makes carries the aborted signal, so it stops.
      if (changeGroup && (saved || unknown || cancel?.aborted)) onSaved?.(true);
      else if (unknown || cancel?.aborted) onSaved?.();
      return false;
    } finally {
      writing.current = false;
      release?.();
      setSaving(false);
      setRevision((value) => value + 1);
    }
  }
  function shared(id: string, members: Set<string>) {
    const group = groups.find((group) => group.id === id);
    for (const member of group?.members ?? []) if (member !== session.webId) members.add(member);
    onShared?.({ id, name: group?.name ?? id });
  }
  /** Whether a group can open every target now; false when that can't be read. */
  async function hasAccess(id: string): Promise<boolean> {
    try {
      return await bounded(
        async (signal) => {
          for (const target of targets) {
            const grants = await readTarget(target, signal);
            if (!grants.some(({ agent }) => agent.type === "group" && agent.id === id))
              return false;
          }
          return true;
        },
        SAVE_RELOAD_TIMEOUT_MS,
        "Group access check",
      );
    } catch {
      return false;
    }
  }
  async function share(
    signal: AbortSignal,
    ids: readonly string[],
    role: GroupRole,
    members: Set<string>,
    saved: () => void,
  ) {
    const directory = await groupDirectory(session);
    for (const id of ids) {
      signal.throwIfAborted();
      if (changeGroup) {
        const group = groups.find((group) => group.id === id);
        if (!group) throw new Error("Couldn't verify this group.");
        await changeGroup({ id, name: group.name, before: null, role }, signal, () => {
          saved();
          shared(id, members);
        });
        continue;
      }
      const companion = part && targets.includes(part.resource) ? part : undefined;
      const ordinary = companion
        ? targets.filter((target) => target !== companion.resource)
        : targets;
      await directory.share(id, ordinary, role, { signal, notify: false });
      await companion?.change(id, role, signal);
      shared(id, members);
    }
  }
  async function remove(signal: AbortSignal, id: string, onGone: () => void) {
    // The session fetch, stopped once the dialog gives up on this write.
    const fetch: typeof globalThis.fetch = (input, init) => {
      signal.throwIfAborted();
      return session.fetch(input, { ...init, signal: init?.signal ?? signal });
    };
    const directory = await groupDirectory(session);
    // Data first, the item last: if a later removal fails, the item still lists the group.
    for (const target of [...targets].reverse()) {
      signal.throwIfAborted();
      if (target === part?.resource) {
        await part.change(id, null, signal);
        continue;
      }
      const result = await removeGrant(
        [target],
        { type: "group", id },
        {
          fetch,
          root: session.storageUrl,
          webId: session.webId,
          model: "wac",
          kind: target.endsWith("/") ? "folder" : "resource",
        },
      );
      if (result.failed.length) throw result.failed[0]?.error;
    }
    onGone();
    // An app that follows removals takes back what these contain itself, however much there is.
    if (onRemoval) return;
    // What the group could open only because it was in one of these (a shared album's photos).
    let left = 0;
    for (const target of new Set([url, ...targets]))
      left += (await directory.retract(target, { group: id })).failed.length;
    if (left) throw new Error("The group may still open some of what this contains.");
  }
  if (unsupported) return changeGroup ? <p role="status">{GROUP_UNSUPPORTED}</p> : null;
  return (
    <section className="su-stack" aria-label="Group sharing">
      {grants.length > 0 && <h3>Groups with access</h3>}
      {connection.disabled && <p role="status">{connection.reason}</p>}
      {message && <p role="status">{message}</p>}
      {readFailed && (
        <div className="su-stack">
          <p role="status">
            Couldn't read groups or their access. Check Groups &amp; family before sharing with a
            group.
          </p>
          <div>
            <Button
              variant="outline"
              disabled={disabled || saving || connection.disabled}
              onClick={() => {
                onRetryRead?.();
                setRevision((value) => value + 1);
              }}
            >
              Check groups again
            </Button>
          </div>
        </div>
      )}
      {!removeOnly && <UnreadableGroups groups={unreadable} />}
      {saving && <p role="status">Saving access…</p>}
      <ul className={styles.people}>
        {grants.map((grant, index) => {
          if (grant.agent.type !== "group") return null;
          const groupId = grant.agent.id;
          const group = groups.find((group) => group.id === groupId);
          const odd = unreadable.find((group) => group.id === groupId);
          const name = group?.name ?? odd?.name ?? `Group from ${new URL(groupId).host}`;
          const before =
            grant.role === "viewer" || grant.role === "editor" ? grant.role : undefined;
          const locked = disabled || !ready || saving || grant.inherited || connection.disabled;
          const edit = (role: GroupRole | null) => {
            if (!changeGroup || !before) {
              if (!changeGroup && role === null)
                void save((signal, saved) => remove(signal, groupId, saved), { removing: groupId });
              return;
            }
            const reducing = !role || role === "viewer";
            void save(
              (signal, saved) => changeGroup({ id: groupId, name, before, role }, signal, saved),
              reducing ? { removing: groupId, reduced: !!role } : {},
            );
          };
          return (
            <li key={groupId} className={styles.person} aria-label={name}>
              <Avatar>
                <AvatarFallback>{name.slice(0, 1).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className={styles.identity}>
                <strong id={`${rowId}-${index}`}>{name}</strong>
                {/* Someone else's group has no name here, so its address tells which it is. */}
                {(accountIds || !group) && <span className={styles.account}>{groupId}</span>}
                {group && (
                  <details className={styles.account}>
                    <summary>{memberCount(group)}</summary>
                    <GroupMembers members={group.members} />
                  </details>
                )}
                {grant.inherited && (
                  <span className={styles.account}>
                    This access comes from a folder. Remove it there.
                  </span>
                )}
              </div>
              {changeGroup && group && before && !grant.inherited ? (
                <RoleSelect
                  label={`Role for ${name}`}
                  value={before}
                  roles={["viewer", "editor"]}
                  disabled={locked}
                  onChange={(role) => {
                    if ((role === "viewer" || role === "editor") && role !== before) edit(role);
                  }}
                />
              ) : (
                <span>{t(`sharing.${grant.role}`)}</span>
              )}
              <Button
                variant="outline"
                size="sm"
                aria-describedby={`${rowId}-${index}`}
                disabled={locked || (!!changeGroup && !before)}
                onClick={() => edit(null)}
              >
                Remove group access
              </Button>
            </li>
          );
        })}
      </ul>
      <a href="/settings/groups">Manage groups &amp; family</a>
    </section>
  );
}

/** A group's members by name; the address stands in until a name is known. */
function GroupMembers({ members }: { members: readonly string[] }) {
  const session = useShareSession();
  const nameOf = useShareNames(session, members);
  return (
    <ul>
      {members.map((member) => (
        <li className="su-account-id" key={member} title={member}>
          {nameOf(member) ?? member}
          {member === session?.webId && " (you)"}
        </li>
      ))}
    </ul>
  );
}
