// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
"use client";

import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { resolveSuiteResource } from "@jeswr/suite-sdk/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  PermissionRow,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { Globe, Users } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { appItemPage } from "@/lib/app-item";
import { encodeRef } from "@/lib/refs";
import {
  type AgentRow,
  CLOSE_PROFILE,
  isProfileLine,
  modeLabel,
  type PermissionLine,
  PROFILE_STAYS_PUBLIC,
  removalUnsupported,
  splitGroupsFolder,
} from "../../lib/permissions";
import { isSetUpOnly, showsProfile } from "../../lib/permissions/set-up";
import {
  accessLeft,
  accountLine,
  agentHref,
  agentName,
  consequenceText,
  dataTypeLabel,
  durationLabel,
  featureLabel,
  folderScopeLabel,
  keptLines,
  leftOverLines,
  leftOverText,
  leftText,
  lineLabels,
  lineRole,
  type PermissionsView,
  parentNames,
  permissionDate,
  placesText,
  purposeText,
  relativePath,
  resourceScopeLabel,
  revokeCopy,
  setUpText,
  sharesPhotos,
} from "../../lib/permissions/view";
import type { PermissionsBinding } from "../../state/permissions";
import { ChangeDuration } from "./change-duration";

/**
 * Explains a disabled control in a tooltip. The wrapper is a tab stop only when the
 * child can't take focus itself; a focusable child (an aria-disabled switch while
 * saving) opens the tooltip on focus, so a second tab stop would only repeat it.
 */
export function DisabledHint({
  reason,
  focusable = false,
  children,
}: {
  reason: string;
  focusable?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLDivElement>(null);
  return (
    <Tooltip
      open={!!reason && open}
      onOpenChange={(next) => {
        // Focusing an offscreen control scrolls it into view. Radix closes tooltips
        // on scroll; keep this explanation open while its trigger has keyboard focus.
        const focused = document.activeElement?.closest('[data-slot="tooltip-trigger"]');
        if (next || focused !== trigger.current) setOpen(next);
      }}
    >
      <TooltipTrigger asChild>
        {/* Keyboard access to the explanation when its child control is disabled. */}
        {/* biome-ignore lint/a11y/useSemanticElements: This tooltip surrounds an article or link rather than a form field group. */}
        <div
          role="group"
          ref={trigger}
          className="hm-permission-hint"
          tabIndex={reason && !focusable ? 0 : -1}
          aria-label={reason || undefined}
          onFocus={(event) => event.stopPropagation()}
          onBlur={(event) => event.stopPropagation()}
        >
          {children}
        </div>
      </TooltipTrigger>
      {reason && <TooltipContent onEscapeKeyDown={() => setOpen(false)}>{reason}</TooltipContent>}
    </Tooltip>
  );
}

function GrantDetails({
  line,
  storage,
  technical,
}: {
  line: PermissionLine;
  storage: string;
  technical: boolean;
}) {
  return (
    <div className="hm-permission-technical">
      <div className="hm-permission-chips">
        {line.modes.map((mode) => (
          <span className="hm-permission-chip" key={mode}>
            {modeLabel(mode)}
          </span>
        ))}
      </div>
      {line.resources.map((resource) => (
        <div
          className="hm-permission-path"
          key={`${resource.url}:${resource.node}:${resource.scope}`}
        >
          {resource.isContainer && <span>{resourceScopeLabel(resource)}</span>}
          <code>{relativePath(resource.url, storage)}</code>
          {technical ? (
            <a href={resource.source} target="_blank" rel="noopener noreferrer">
              View grant<span className="sr-only"> for {dataTypeLabel(line, storage)}</span>
            </a>
          ) : (
            <DisabledHint reason="Enable technical details in Settings">
              <Button variant="ghost" disabled>
                View grant
              </Button>
            </DisabledHint>
          )}
        </div>
      ))}
    </div>
  );
}

const UNSUPPORTED = "This storage doesn't support changing access here yet";
const LWS_REMOVAL =
  "Removing access granted on this storage isn't available here yet; you can change when it ends";

/** Why a line's access can't be removed from this page at all, or "". */
function removalBlocked(line: PermissionLine): string {
  if (line.resources.some((r) => r.system === "lws")) return LWS_REMOVAL;
  return line.resources.some(removalUnsupported) ? UNSUPPORTED : "";
}

/** Only route within this account, using the same addresses Home and Drive open. */
function placeHref(url: string, storage: string) {
  if (!isWithinPodScope(storage, url)) return undefined;
  const page = appItemPage(url, storage);
  if (page && page.href !== `/${page.app}`) return page.href;
  return resolveSuiteResource({ url }, { storageUrl: storage, encodeRef }).href;
}

function Places({
  line,
  storage,
  label,
}: {
  line: PermissionLine;
  storage: string;
  label: string;
}) {
  const link = (url: string, text: string) => {
    const href = placeHref(url, storage);
    return href ? (
      <Link href={href} prefetch={false}>
        {text}
      </Link>
    ) : (
      text
    );
  };
  const distinct = new Map(line.resources.map((resource) => [resource.url, resource]));
  const target = line.item?.url ?? (distinct.size === 1 ? line.resources[0]?.url : undefined);
  if (target) return <p className="hm-permission-places">{link(target, label)}</p>;
  if (!distinct.size) return <p className="hm-permission-places">{label}</p>;
  return (
    <details className="hm-permission-places">
      <summary>{label}</summary>
      <ul>
        {[...distinct.values()].map((resource) => (
          <li key={resource.url}>
            {link(resource.url, placesText([{ ...line, resources: [resource] }], storage))}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Shared by the list and full-page detail, including the exact switch label. */
export function PermissionLines({
  row,
  binding,
  view,
  storage,
  technical,
  onChange,
}: {
  row: AgentRow;
  binding: PermissionsBinding;
  view: PermissionsView;
  storage: string;
  technical: boolean;
  onChange: (line: PermissionLine, checked: boolean) => void;
}) {
  const name = agentName(row);
  const switches = useRef(new Map<string, HTMLButtonElement>());
  const labels = lineLabels(row.lines, storage);
  const consequence = (line: PermissionLine) =>
    consequenceText(line, name, storage, binding.caps, keptLines(row, line, binding.removed));
  return (
    <div className="hm-permission-lines">
      {row.lines.map((line, index) => {
        const removed = binding.removed[line.key];
        const label = dataTypeLabel(line, storage);
        const scopeLabel = folderScopeLabel(line, storage);
        const named = scopeLabel ? "" : placesText([line], storage);
        // "Whole pod" is already the heading.
        const places = named === `your ${label.toLowerCase()}` ? "" : named;
        const lineLabel = labels[index] as string;
        const purpose = purposeText(line, binding.caps);
        const accessLabel = `${lineLabel} for ${name}`;
        // Offline and unsupported lines are truly disabled. A save in flight only marks
        // controls aria-disabled, so the focused switch or Undo keeps keyboard focus.
        const offline = !binding.online ? "Reconnect to change access" : "";
        const blocked = offline || removalBlocked(line);
        const reason = blocked || (binding.busy ? "Saving access changes" : "");
        // An LWS line can't be removed here, but its end date can still change.
        const durationReason =
          offline ||
          (line.resources.some((r) => r.system === "acp" && removalUnsupported(r))
            ? UNSUPPORTED
            : "") ||
          (binding.busy ? "Saving access changes" : "");
        return (
          <section className="hm-permission-line" key={line.key} aria-label={accessLabel}>
            <div className="hm-permission-line-main">
              <div>
                <p>
                  <strong>{label}</strong>
                  {purpose && ` → ${purpose}`} · {durationLabel(line, binding.caps)}
                </p>
                <p className="hm-permission-muted">{lineRole(line)}</p>
                {(scopeLabel || places) && (
                  <Places line={line} storage={storage} label={scopeLabel || places} />
                )}
                {!removed && leftOverText([line]) && (
                  <p className="hm-permission-muted">{leftOverText([line])}</p>
                )}
                {!removed && (
                  <ChangeDuration
                    line={line}
                    label={lineLabel}
                    name={name}
                    caps={binding.caps}
                    reason={durationReason}
                    onChange={binding.changeDuration}
                  />
                )}
              </div>
              {line.item?.inChat ? (
                <Button variant="outline" asChild>
                  <Link
                    href={`/chat/r/${encodeRef(line.item.url)}`}
                    aria-label={`Remove in Chat: ${accessLabel}`}
                  >
                    Remove in Chat
                  </Link>
                </Button>
              ) : (
                <DisabledHint reason={reason} focusable={!blocked}>
                  <Switch
                    ref={(node: HTMLButtonElement | null) => {
                      if (node) switches.current.set(line.key, node);
                      else switches.current.delete(line.key);
                    }}
                    className="hm-permission-switch"
                    checked={!removed}
                    disabled={!!blocked}
                    aria-disabled={reason || removed?.stale ? true : undefined}
                    aria-label={accessLabel}
                    onCheckedChange={(checked) => {
                      if (!reason && !removed?.stale) onChange(line, checked);
                    }}
                  />
                </DisabledHint>
              )}
            </div>
            {!scopeLabel &&
              !line.item &&
              line.inherited &&
              parentNames(line).map((parent) => (
                <p className="hm-permission-muted" key={parent}>
                  Inherited from {parent}
                </p>
              ))}
            {view === "advanced" && (
              <GrantDetails line={line} storage={storage} technical={technical} />
            )}
            {removed && (
              <div className="su-consequence" role="status">
                <p>{consequence(line)}</p>
                {removed.stale ? (
                  <p className="hm-permission-muted">
                    This access was changed elsewhere, so it can't be restored here
                  </p>
                ) : (
                  <Button
                    variant="outline"
                    disabled={!!blocked || !removed.token}
                    aria-disabled={reason ? true : undefined}
                    onClick={() => {
                      if (reason) return;
                      // Undo removes this block; keep focus on the line's own switch.
                      switches.current.get(line.key)?.focus();
                      onChange(line, true);
                    }}
                  >
                    Undo
                  </Button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Public access that group sharing needs. It has no switch, and "Make private" leaves it. */
function GroupsFolderNote() {
  return (
    <p className="hm-permission-groups">
      Names and members of your groups: public, needed for group sharing.{" "}
      <Link href="/settings/groups">Manage groups</Link>
    </p>
  );
}

export function PermissionAccessRow({
  row: whole,
  binding,
  storage,
  webId = "",
  view,
  technical,
  alwaysExpanded = false,
  expansion,
}: {
  row: AgentRow;
  binding: PermissionsBinding;
  storage: string;
  /** The pod's owner, whose public profile is no warning. */
  webId?: string;
  view: PermissionsView;
  technical: boolean;
  alwaysExpanded?: boolean;
  expansion?: { open: boolean; change: (open: boolean) => void };
}) {
  const { row, groups } = splitGroupsFolder(whole, storage);
  const [openHere, setOpenHere] = useState(false);
  const expanded = alwaysExpanded || (expansion?.open ?? openHere);
  const [confirm, setConfirm] = useState<"all" | PermissionLine | null>(null);
  const focus = useRef<HTMLElement | null>(null);
  /** A confirmed Revoke all disables its button, so focus then goes to the row's header. */
  const confirmedAll = useRef(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<{ header: HTMLElement; items: HTMLElement }>();
  useLayoutEffect(() => {
    const row = wrapper.current?.querySelector<HTMLElement>(".su-permission-header");
    const items = wrapper.current?.querySelector<HTMLElement>(".su-permission-items");
    if (!row || !items) return;
    // First in the row, so Tab reaches the name before the buttons that act on it.
    const header = document.createElement("div");
    header.className = "hm-permission-name-slot";
    row.prepend(header);
    setSlots({ header, items });
    return () => header.remove();
  }, []);
  const name = agentName(row);
  const consequence = (line: PermissionLine) =>
    consequenceText(line, name, storage, binding.caps, keptLines(row, line, binding.removed));
  const pseudo = row.kind === "public" || row.kind === "authenticated";
  const setUp = isSetUpOnly(row, storage, webId);
  const blocked = !binding.online
    ? "Reconnect to change access"
    : (row.lines.map(removalBlocked).find(Boolean) ?? "");
  const reason = blocked || (binding.busy ? "Saving access changes" : "");
  const active = row.lines.filter((line) => !binding.removed[line.key]);
  // Taking away all public access leaves the profile, which has a switch and a warning of its own.
  const profile = [whole, ...(pseudo ? binding.rows : [])].some(
    (other) => other.kind === "public" && showsProfile(other, webId),
  );
  const isProfile = (line: PermissionLine) => row.kind === "public" && isProfileLine(line, webId);
  const stays = (line: PermissionLine) =>
    isProfile(line) && line.modes.every((mode) => mode === "read");
  const removable = active.filter((line) => !stays(line));
  const leftOver = leftOverLines(active);
  const allCopy = revokeCopy(
    { ...row, lines: [...active, ...groups] },
    storage,
    accessLeft(row, binding),
    profile,
  );
  const account = alwaysExpanded ? undefined : accountLine(row);
  const hidesListing = (line: PermissionLine) =>
    webId === `${storage}profile/card#me` &&
    line.resources.some(
      (r) => r.url === storage && !r.inherited && r.scope !== "members" && r.modes.includes("read"),
    );
  const storageNotice = " Your profile will show your storage address so you can sign in again.";
  const listsStorage =
    pseudo &&
    [whole, ...binding.rows].some(
      (r) =>
        r.kind === "public" &&
        r.lines.some((line) => !binding.removed[line.key] && hidesListing(line)),
    );
  if (listsStorage) allCopy.description += storageNotice;
  const listsOne = confirm && confirm !== "all" && row.kind === "public" && hidesListing(confirm);
  const justListing =
    listsOne && confirm.resources.length === 1 && confirm.modes.every((mode) => mode === "read");
  const revokeAll = () =>
    listsStorage
      ? binding.revoke("makePrivate", true)
      : binding.revoke(pseudo ? "makePrivate" : { ...row, lines: active });
  const expand = (next: boolean) => {
    if (alwaysExpanded) return;
    if (expansion) expansion.change(next);
    else setOpenHere(next);
    if (!next) binding.collapse(row.key);
  };
  const open = (target: "all" | PermissionLine) => {
    focus.current = document.activeElement as HTMLElement;
    setConfirm(target);
  };
  const changeLine = (line: PermissionLine, checked: boolean) => {
    if (checked) {
      const removed = binding.removed[line.key];
      if (removed?.token && !removed.stale) void binding.undo(removed.token);
    }
    // Chat keeps the room's member list, so only Chat can take someone off it.
    else if (line.item?.inChat) return;
    // Closing the profile can lock its owner out, so that is asked first.
    else if (isProfile(line)) open(line);
    else if (row.kind === "public" && hidesListing(line)) open(line);
    // Its photos may have been shared on their own as well, which can't be told from here.
    else if (sharesPhotos(line)) open(line);
    // One document or room is what its name says; a folder's access covers more than one thing.
    else if (!line.item && line.resources.some((r) => r.inherited || r.scope === "members"))
      open(line);
    else void binding.revoke(line);
  };
  const closing = confirm !== null && confirm !== "all" && isProfile(confirm);
  const nameLink = (
    <div className="hm-permission-name">
      {row.kind === "public" ? (
        <Globe aria-hidden="true" size={20} />
      ) : row.kind === "authenticated" ? (
        <Users aria-hidden="true" size={20} />
      ) : null}
      <div>
        <Link href={agentHref(row)}>{name}</Link>
        {account && <p className="su-account-id">{account}</p>}
      </div>
    </div>
  );
  return (
    <TooltipProvider>
      {/* biome-ignore lint/a11y/useSemanticElements: Groups an article with supplementary navigation and metadata, not form fields. */}
      <div
        role="group"
        ref={wrapper}
        className="hm-permission-card"
        data-agent={row.id}
        data-pseudo={pseudo || undefined}
        data-set-up={setUp || undefined}
        data-line-slot={!!slots || undefined}
        onKeyDown={(event) => {
          if (
            event.key.toLowerCase() !== "r" ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            reason ||
            !removable.length ||
            (event.target as HTMLElement).closest("input,textarea,[contenteditable=true]")
          )
            return;
          event.preventDefault();
          open("all");
        }}
      >
        {/* PermissionRow exposes no slots. Portal the local extensions into its existing
            semantic header and controlled region; CSS hides only its stock line children. */}
        {slots ? createPortal(nameLink, slots.header) : nameLink}
        {row.kind === "group" && (
          <details>
            <summary>Group · {row.members?.length ?? "Unknown"} members</summary>
            {row.members ? (
              <ul>
                {row.members.map((member) => (
                  <li className="su-account-id" key={member}>
                    {member}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Membership could not be loaded.</p>
            )}
          </details>
        )}
        <DisabledHint reason={reason} focusable={!blocked}>
          <PermissionRow
            name={name}
            since={row.since ? permissionDate(row.since) : ""}
            expanded={expanded}
            onExpandedChange={expand}
            items={row.lines.map((line) => ({
              id: line.key,
              label: dataTypeLabel(line, storage),
              feature: featureLabel(line, name, binding.caps),
              duration: durationLabel(line, binding.caps),
              checked: !binding.removed[line.key],
              sources: [lineRole(line)],
              consequence: consequence(line),
              ...(reason || stays(line)
                ? { disabled: true as const, reason: reason || PROFILE_STAYS_PUBLIC }
                : {}),
            }))}
            onItemChange={(key, checked) => {
              const line = row.lines.find((item) => item.key === key);
              if (line) changeLine(line, checked);
            }}
            onRevoke={() => void revokeAll()}
            revokeLabel={pseudo ? "Make private" : "Revoke all"}
            revokeConfirmation={allCopy}
          />
        </DisabledHint>
        {setUp && row.lines.length > 0 && (
          <p className="hm-permission-groups">{setUpText(row, webId)}</p>
        )}
        {!setUp && showsProfile(row, webId) && (
          <p className="hm-permission-groups">{PROFILE_STAYS_PUBLIC}</p>
        )}
        {groups.length > 0 && <GroupsFolderNote />}
        {leftOver.length > 0 && binding.cleanUp && (
          <div className="hm-permission-notice">
            <p>
              {leftOverText(leftOver)}: access to {placesText(leftOver, storage)}. Keep it if you
              still want to share{" "}
              {leftOver.flatMap((l) => l.resources).length === 1 ? "this" : "these"}.
            </p>
            <Button
              variant="outline"
              disabled={!binding.online}
              aria-disabled={binding.busy || undefined}
              aria-label={`Remove left-over access for ${name}`}
              onClick={() => {
                if (!binding.busy) void binding.cleanUp?.(row);
              }}
            >
              Remove left-over access
            </Button>
          </div>
        )}
        {slots &&
          createPortal(
            <PermissionLines
              row={row}
              binding={binding}
              storage={storage}
              view={view}
              technical={technical}
              onChange={changeLine}
            />,
            slots.items,
          )}
        <AlertDialog
          open={confirm !== null}
          onOpenChange={(next) => {
            if (!next) setConfirm(null);
          }}
        >
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const header =
                wrapper.current?.querySelector<HTMLButtonElement>(".su-permission-trigger");
              const all = confirmedAll.current;
              confirmedAll.current = false;
              if (!all && focus.current?.isConnected && !focus.current.matches(":disabled"))
                focus.current.focus();
              else header?.focus();
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {closing
                  ? CLOSE_PROFILE.title
                  : justListing
                    ? "Hide the list in your top folder?"
                    : confirm && confirm !== "all"
                      ? sharesPhotos(confirm) || listsOne
                        ? `Remove access to ${placesText([confirm], storage)}?`
                        : `This changes access for everything in ${parentNames(confirm).join(", ")}`
                      : allCopy.title}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {closing
                  ? CLOSE_PROFILE.description
                  : justListing
                    ? "This won't change who can open the files inside."
                    : confirm && confirm !== "all"
                      ? [
                          `${consequence(confirm)}.`,
                          row.kind === "public" && showsProfile({ ...row, lines: [confirm] }, webId)
                            ? PROFILE_STAYS_PUBLIC
                            : "",
                          leftText(name, accessLeft(row, binding, confirm)),
                          accountLine(row),
                        ]
                          .filter(Boolean)
                          .join(" ")
                      : allCopy.description}
                {listsOne && storageNotice}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{closing ? CLOSE_PROFILE.keep : "Cancel"}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={!!reason}
                onClick={() => {
                  if (confirm === "all") {
                    confirmedAll.current = true;
                    void revokeAll();
                  } else if (listsOne) void binding.revoke(confirm, true);
                  else if (confirm) void binding.revoke(confirm);
                }}
              >
                {closing ? CLOSE_PROFILE.close : "Remove access"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}
