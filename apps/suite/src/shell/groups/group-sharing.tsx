// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RoleGrant, readGrants, removeGrant } from "@jeswr/pod-access/roles";
import type { SharedGroup } from "@jeswr/suite-groups";
import { Button, PeoplePicker, type SharingPerson, toast } from "@jeswr/suite-ui";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { bounded, SAVE_WRITE_TIMEOUT_MS, ShareTimeoutError } from "../share/bounded";
import { useNeedsConnection } from "../sync/requires-online";
import { type GroupsSession, groupDirectory } from "./client";

const profile = () => ({ loading: false });
/**
 * For an app that keeps its own files in step with a group's access: called with the group before
 * its removal is sent. The returned function is called once the removal has settled, also when it
 * failed or timed out, or the dialog has closed meanwhile: what applies then has to be read.
 * A context, because the sharing dialog renders the groups by itself.
 */
export const GroupRemovalContext = createContext<((group: string) => () => void) | undefined>(
  undefined,
);
/** Shared by every suite sharing dialog; group identity stays symbolic in the ACL. */
export function GroupSharing({
  session,
  url,
  disabled,
  onSaved,
  onRemoved,
  onShared,
  hold,
  removeOnly = false,
  targets = [url],
}: {
  session: GroupsSession;
  url: string;
  disabled?: boolean;
  onSaved?(): void;
  /**
   * AUTHORED-BY Claude Opus 5.6: a group's access to every target was removed. `unclear`: saving
   * took too long, so it may have been.
   */
  onRemoved?(group: { id: string; name: string }, unclear?: boolean): void;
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
  targets?: string[] | undefined;
}) {
  const connection = useNeedsConnection();
  const onRemoval = useContext(GroupRemovalContext);
  const [groups, setGroups] = useState<SharedGroup[]>([]);
  const [grants, setGrants] = useState<RoleGrant[]>([]);
  const [selected, setSelected] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState(false);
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
  const id = useId();
  const [revision, setRevision] = useState(0);
  const targetKey = targets.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision reloads grants after a mutation; targetKey stands for the targets array.
  useEffect(() => {
    let live = true;
    setReady(false);
    void (async () => {
      const directory = await groupDirectory(session);
      const groups = await directory.list();
      // A group stays listed while ANY backing resource still holds it, so a partly failed
      // removal never hides access that remains on another target.
      const held = new Map<string, RoleGrant>();
      for (const target of new Set([url, ...targets])) {
        const snapshot = await readGrants(target, {
          fetch: session.fetch,
          root: session.storageUrl,
          model: "wac",
          kind: target.endsWith("/") ? "folder" : "resource",
        });
        for (const grant of snapshot.grants) {
          if (grant.agent.type !== "group") continue;
          const prior = held.get(grant.agent.id);
          held.set(
            grant.agent.id,
            prior ? { ...prior, inherited: prior.inherited || grant.inherited } : grant,
          );
        }
      }
      if (live) {
        setGroups(groups);
        setGrants([...held.values()]);
        setReady(true);
      }
    })().catch((error) => {
      if (live) setMessage(error instanceof Error ? error.message : "Groups couldn't be loaded");
    });
    return () => {
      live = false;
    };
  }, [session, url, targetKey, revision]);
  async function save(remove?: string) {
    if (saving || !ready || disabled || connection.disabled) return;
    setSaving(true);
    setMessage("");
    const release = hold?.();
    const cancel = remove ? undefined : closing.current.signal;
    const removing = remove
      ? { id: remove, name: groups.find((g) => g.id === remove)?.name ?? remove }
      : undefined;
    let removed = false;
    const settled = remove ? onRemoval?.(remove) : undefined;
    try {
      await bounded(
        (signal) =>
          write(signal, removing?.id, () => {
            // The grant is gone now, whatever becomes of the steps after it.
            removed = true;
            if (removing) onRemoved?.(removing);
          }),
        SAVE_WRITE_TIMEOUT_MS,
        "Group sharing write",
        cancel,
      ).finally(settled);
      setSelected([]);
      setQuery("");
      onSaved?.();
    } catch (error) {
      const unknown = error instanceof ShareTimeoutError;
      if (unknown && removing && !removed) onRemoved?.(removing, true);
      setMessage(
        unknown
          ? "Saving group access is taking too long. Review Permissions before retrying."
          : `Group access couldn't be fully saved. Review Permissions before retrying. ${error instanceof Error ? error.message : "Try again."}`,
      );
      // A share the dialog stopped (timeout or close) may have landed in part: the host
      // refreshes as for a save. Every request it makes carries the aborted signal, so it stops.
      if (unknown || cancel?.aborted) onSaved?.();
    } finally {
      release?.();
      setSaving(false);
      setRevision((value) => value + 1);
    }
  }
  async function write(signal: AbortSignal, remove?: string, onGone?: () => void) {
    // The session fetch, stopped once the dialog gives up on this write.
    const fetch: typeof globalThis.fetch = (input, init) => {
      signal.throwIfAborted();
      return session.fetch(input, { ...init, signal: init?.signal ?? signal });
    };
    const directory = await groupDirectory(session);
    if (remove) {
      // Data first, the item last: if a later removal fails, the item still lists the group.
      for (const target of [...targets].reverse()) {
        signal.throwIfAborted();
        const result = await removeGrant(
          [target],
          { type: "group", id: remove },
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
      onGone?.();
      // An app that follows removals takes back what these contain itself, however much there is.
      if (onRemoval) return;
      // What the group could open only because it was in one of these (a shared album's photos).
      let left = 0;
      for (const target of new Set([url, ...targets]))
        left += (await directory.retract(target, { group: remove })).failed.length;
      if (left) throw new Error("The group may still open some of what this contains.");
    } else
      for (const group of selected) {
        signal.throwIfAborted();
        const results = await directory.share(group.webId, targets, role, { signal });
        onShared?.({
          id: group.webId,
          name: groups.find((entry) => entry.id === group.webId)?.name ?? group.webId,
        });
        if (results.some((result) => !result.delivered)) {
          const message = "Access saved. Some members could not receive a notification.";
          setMessage(message);
          toast.warning(message);
        }
      }
  }
  return (
    <section className="su-stack" aria-label="Group sharing">
      <h3>Groups</h3>
      {connection.disabled && <p role="status">{connection.reason}</p>}
      {message && <p role="status">{message}</p>}
      {!removeOnly && (
        <fieldset
          disabled={!ready || saving || disabled || connection.disabled}
          className="su-stack"
        >
          <legend className="sr-only">Share with a group</legend>
          <PeoplePicker
            label="Add groups"
            addLabel="Add group"
            contacts={{
              people: groups
                .filter(
                  (group) =>
                    !grants.some(
                      (grant) => grant.agent.type === "group" && grant.agent.id === group.id,
                    ),
                )
                .map((group) => ({
                  webId: group.id,
                  displayName: `${group.name} · ${group.members.length} members`,
                })),
              state: { kind: "ready" },
            }}
            value={selected}
            onChange={setSelected}
            query={query}
            onQueryChange={setQuery}
            useProfile={profile}
          />
          <label htmlFor={id}>Group role</label>
          <select
            id={id}
            className="su-input"
            value={role}
            onChange={(event) => setRole(event.target.value as "viewer" | "editor")}
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
          </select>
          <Button
            disabled={
              !selected.length ||
              !selected.every((person) => groups.some((group) => group.id === person.webId))
            }
            onClick={() => void save()}
          >
            Share with group
          </Button>
        </fieldset>
      )}
      {grants.map((grant) => {
        if (grant.agent.type !== "group") return null;
        const groupId = grant.agent.id;
        const group = groups.find((group) => group.id === groupId);
        return (
          <div key={groupId} className="su-stack">
            <strong>
              {group?.name ?? groupId} · {grant.role}
            </strong>
            {group && <span className="su-account-id">{groupId}</span>}
            {grant.inherited && <p>This access comes from a folder. Remove it there.</p>}
            <details>
              <summary>{group?.members.length ?? "Unknown"} members</summary>
              <ul>
                {group?.members.map((member) => (
                  <li className="su-account-id" key={member}>
                    {member}
                  </li>
                ))}
              </ul>
            </details>
            <Button
              variant="ghost"
              disabled={disabled || saving || grant.inherited || connection.disabled}
              onClick={() => void save(groupId)}
            >
              Remove group access
            </Button>
          </div>
        );
      })}
      <a href="/settings/groups">Manage groups &amp; family</a>
    </section>
  );
}
