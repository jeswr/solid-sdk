// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
/**
 * Details pane (04-drive §2.8): who has access, the item's facts and, under
 * "Show technical details", its content type and address.
 */

import { Avatar, AvatarFallback, Button, IconButton } from "@jeswr/suite-ui";
import { OnlineGate } from "@jeswr/suite-ui/sync";
import { Copy, X } from "lucide-react";
import Link from "next/link";
import { type MouseEventHandler, useId, useState } from "react";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { encodeRef } from "@/lib/refs";
import { useOnline } from "@/shell/lib/use-online";
import { useDisplayPreferences } from "@/shell/settings/display";
import { type DriveItem, parentOf } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { isWorkbookLike } from "../lib/client/workbook";
import { formatFileSize } from "../lib/files";
import { breadcrumbs } from "../lib/files/breadcrumbs";
import type { SharingRole } from "../lib/sharing/types";
import { formatModified, formatSize, friendlyType, initials } from "../lib/view/view";
import { useItemAccess } from "../state/access";
import { useDrive } from "../state/drive-context";
import { type FolderContents, useFolderContents } from "../state/folder-contents";
import { useItemOwner } from "../state/ownership";
import { useLiveItems } from "../state/resource";
import { useDriveRules } from "../state/rules";
import { useDriveActions, useDriveUi } from "../state/ui";
import { ItemIcon } from "./item-icon";
import { ProtectionBanner } from "./protection-banner";
import { VersionHistory } from "./version-history";

const ROLE_LABELS: Record<SharingRole, string> = {
  owner: "Owner",
  editor: "Editor",
  commenter: "Commenter",
  viewer: "Viewer",
};
/** People named before "and N more"; Share lists everyone. */
const PEOPLE_SHOWN = 6;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function contentsLabel({ files, folders, partial }: FolderContents): string {
  if (files === 0 && folders === 0) return "Empty";
  const label = [
    ...(files > 0 ? [count(files, "file", "files")] : []),
    ...(folders > 0 ? [count(folders, "folder", "folders")] : []),
  ].join(", ");
  return partial ? `More than ${label}` : label;
}

function Location({ url }: { url: string }) {
  const { driveRoot, session } = useDrive();
  const { leavePreview } = useDriveUi();
  const guardNavigation: MouseEventHandler<HTMLAnchorElement> = (event) => {
    // Opened in a new tab, the link leaves the preview where it is.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (!leavePreview()) event.preventDefault();
  };
  const parent = parentOf(url);
  if (!parent || !driveRoot) return <>—</>;
  let trail: { label: string; url: string }[] = [];
  let top = { label: "My Drive", href: "/drive/my" };
  try {
    trail = breadcrumbs(parent, driveRoot);
  } catch {
    try {
      trail = breadcrumbs(parent, session.storageUrl);
      top = { label: "All files", href: `/drive/f/${encodeRef(session.storageUrl)}` };
    } catch {
      return <>{parent}</>;
    }
  }
  return (
    <span className="drv-details-location">
      <Link href={top.href} onClick={guardNavigation}>
        {top.label}
      </Link>
      {trail.map((segment) => (
        <span key={segment.url}>
          {" › "}
          <Link href={`/drive/f/${encodeRef(segment.url)}`} onClick={guardNavigation}>
            {segment.label}
          </Link>
        </span>
      ))}
    </span>
  );
}

export function DetailsPane({
  onClose,
  items,
  clearance = 0,
}: {
  onClose: () => void;
  items?: readonly DriveItem[];
  /** Pixels the fixed upload/download docks cover at the bottom of the viewport. */
  clearance?: number;
}) {
  const { detailsItems: selectedItems } = useDriveUi();
  const { share } = useDriveActions();
  const rules = useDriveRules();
  const detailsItems = useLiveItems(items ?? selectedItems);
  const accessId = useId();
  const factsId = useId();
  // Settings › Advanced "Show technical details" opens the section; the button still toggles it.
  const display = useDisplayPreferences();
  const [technicalChoice, setTechnical] = useState<boolean>();
  const technical = technicalChoice ?? display.technicalDetails;
  const online = useOnline();
  const item = detailsItems[0];
  const owner = useItemOwner(detailsItems.length === 1 ? item?.url : undefined);
  const { session } = useDrive();
  const access = useItemAccess(detailsItems.length === 1 ? (item?.target ?? item?.url) : undefined);
  const people = access.people.slice(0, PEOPLE_SHOWN);
  const personName = useDisplayNames(
    people.map((person) => person.webId),
    session,
  );
  const contents = useFolderContents(
    detailsItems.length === 1 &&
      item?.kind === "folder" &&
      !isWorkbookLike(item) &&
      isOwnStorage(item.url, session.storageUrl)
      ? item.url
      : undefined,
  );
  // Room to scroll the pane's last controls above the docks instead of under them.
  const style = clearance
    ? { paddingBlockEnd: `calc(var(--space-4) + ${clearance}px)` }
    : undefined;
  if (!item) {
    return (
      <div className="drv-details" style={style}>
        <div className="drv-details-head">
          <h2>Details</h2>
          <IconButton label="Close details" variant="ghost" onClick={onClose}>
            <X aria-hidden="true" size={18} />
          </IconButton>
        </div>
        <p className="drv-details-empty">Select an item to see its details</p>
      </div>
    );
  }
  if (detailsItems.length > 1) {
    const total = detailsItems.reduce((sum, entry) => sum + (entry.size ?? 0), 0);
    return (
      <div className="drv-details" style={style}>
        <div className="drv-details-head">
          <h2>{detailsItems.length} items selected</h2>
          <IconButton label="Close details" variant="ghost" onClick={onClose}>
            <X aria-hidden="true" size={18} />
          </IconButton>
        </div>
        <p className="drv-details-empty">
          {detailsItems.length} items selected · {formatFileSize(Math.round(total))}
        </p>
      </div>
    );
  }
  return (
    <div className="drv-details" style={style}>
      <div className="drv-details-head">
        <ItemIcon item={item} size={24} />
        <h2>{item.name}</h2>
        <IconButton label="Close details" variant="ghost" onClick={onClose}>
          <X aria-hidden="true" size={18} />
        </IconButton>
      </div>
      <ProtectionBanner key={item.url} item={item} />
      <section aria-labelledby={accessId}>
        <h3 id={accessId}>Who has access</h3>
        <p className="drv-access-line" role="status" aria-live="polite">
          {access.label}
        </p>
        {people.length > 0 ? (
          <ul className="drv-access-people" aria-label="People with access">
            {people.map((person) => (
              <li key={person.webId}>
                <Avatar size="sm" aria-hidden="true">
                  <AvatarFallback>{initials(personName(person.webId))}</AvatarFallback>
                </Avatar>
                <span title={person.webId}>{personName(person.webId)}</span>
                <span className="drv-access-role">{ROLE_LABELS[person.role]}</span>
              </li>
            ))}
            {access.people.length > people.length ? (
              <li className="drv-access-role">and {access.people.length - people.length} more</li>
            ) : null}
          </ul>
        ) : null}
        {rules.canShare(item) ? (
          <OnlineGate online={online}>
            <Button variant="outline" size="sm" onClick={() => share(item)}>
              Share
            </Button>
          </OnlineGate>
        ) : (
          <p className="drv-access-line">{rules.whyNotShare(item)}</p>
        )}
      </section>
      <section aria-labelledby={factsId}>
        <h3 id={factsId}>Details</h3>
        <dl className="drv-facts">
          <div>
            <dt>Type</dt>
            <dd>{friendlyType(item)}</dd>
          </div>
          {item.kind === "file" ? (
            <div>
              <dt>Size</dt>
              <dd>{formatSize(item)}</dd>
            </div>
          ) : null}
          {contents ? (
            <>
              <div>
                <dt>Contains</dt>
                <dd>{contentsLabel(contents)}</dd>
              </div>
              {contents.files > 0 ? (
                <div>
                  <dt>Size</dt>
                  <dd>
                    {contents.partial ? "More than " : ""}
                    {formatFileSize(Math.round(contents.bytes))}
                  </dd>
                </div>
              ) : null}
            </>
          ) : null}
          <div>
            <dt>Location</dt>
            <dd>
              <Location url={item.url} />
            </dd>
          </div>
          <div>
            <dt>Modified</dt>
            <dd>{formatModified(item.modified)}</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>
              {owner?.label ?? "Unknown"}
              {display.accountIds && owner?.webId && !technical ? (
                // Settings › Advanced "Show Account IDs in lists".
                <span className="drv-account-id">
                  <code>{owner.webId}</code>
                </span>
              ) : null}
              {owner?.claimed ? (
                <span className="drv-account-id">
                  Says it belongs to <code>{owner.claimed}</code>, which couldn't be confirmed
                </span>
              ) : null}
            </dd>
          </div>
        </dl>
        <button
          type="button"
          className="drv-link-button"
          onClick={() => setTechnical(!technical)}
          aria-expanded={technical}
        >
          {technical ? "Hide technical details" : "Show technical details"}
        </button>
        <VersionHistory key={item.url} item={item} />
        {technical ? (
          <dl className="drv-facts">
            <div>
              <dt>Content type</dt>
              <dd>{item.kind === "folder" ? "Container" : (item.contentType ?? "Unknown")}</dd>
            </div>
            <div>
              <dt>Address</dt>
              <dd className="drv-address">
                <code>{item.url}</code>
                <IconButton
                  label="Copy address"
                  variant="ghost"
                  onClick={() => void navigator.clipboard.writeText(item.url)}
                >
                  <Copy aria-hidden="true" size={16} />
                </IconButton>
              </dd>
            </div>
            <div>
              <dt>Owner Account ID</dt>
              <dd>
                <code>{owner?.webId ?? "Unknown"}</code>
              </dd>
            </div>
          </dl>
        ) : null}
      </section>
    </div>
  );
}
