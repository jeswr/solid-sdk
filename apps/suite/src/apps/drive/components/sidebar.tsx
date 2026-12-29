// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";
/** Drive sidebar (04-drive §2.1): New menu, navigation, usage and the extension's pod. */

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  formatBytes,
  PodMeter,
  toast,
} from "@jeswr/suite-ui";
import {
  Clock,
  FileText,
  FolderPlus,
  FolderUp,
  HardDrive,
  Layers,
  Plus,
  Star,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type DragEvent, useState } from "react";
import { decodeRef, encodeRef } from "@/lib/refs";
import { ExtensionSessionError } from "../../../lib/session/extension-pod-session";
import { usePodSessionState } from "../../../lib/session/pod-session";
import { type DriveItem, nameOf } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { hrefFor } from "../lib/files/urls";
import { DRIVE_ITEMS_TYPE, takeDragItems } from "../state/drag-items";
import { useDrive } from "../state/drive-context";
import { changeSaved, resolveShortcut, useSavedItems } from "../state/saved-items";
import { startInFolder } from "../state/start-document";
import { useDriveActions, useDriveUi } from "../state/ui";
import { SmallAppIcon } from "./item-icon";

const NAV = [
  { href: "/drive/my", label: "My Drive", icon: HardDrive, match: ["/drive/my", "/drive/f/"] },
  { href: "/drive/documents", label: "Documents", icon: FileText, match: ["/drive/documents"] },
  { href: "/drive/shared", label: "Shared with me", icon: Users, match: ["/drive/shared"] },
  { href: "/drive/recent", label: "Recent", icon: Clock, match: ["/drive/recent"] },
  { href: "/drive/starred", label: "Starred", icon: Star, match: ["/drive/starred"] },
  { href: "/drive/trash", label: "Trash", icon: Trash2, match: ["/drive/trash"] },
];

/** The folder a Drive page shows, from its address. */
function folderOf(pathname: string): string | undefined {
  const ref = /^\/drive\/f\/([^/?]+)/.exec(pathname)?.[1];
  try {
    return ref ? decodeRef(ref) : undefined;
  } catch {
    return undefined;
  }
}

const NEW_DOCUMENTS = [
  { app: "sheets", label: "Spreadsheet" },
  { app: "slides", label: "Presentation" },
] as const;

/** The menu content mounts anew each time it opens, so a second document
 * starts a separate draft. Only its opaque identity appears in the address. */
function NewDocumentItem() {
  const { currentFolder } = useDriveUi();
  const { session } = useDrive();
  const [draft] = useState(() => crypto.randomUUID());
  const choose = (sameTab: boolean) => {
    if (currentFolder && !startInFolder(session, draft, currentFolder, sameTab))
      toast.error(
        "Couldn't remember this folder. After saving in Docs, add the document from Drive.",
      );
  };
  return (
    <DropdownMenuItem asChild>
      <Link
        href={currentFolder ? `/docs/new?draft=${draft}` : "/docs/new"}
        onClick={(event) => choose(!event.metaKey && !event.ctrlKey && !event.shiftKey)}
        onAuxClick={(event) => {
          if (event.button === 1) choose(false);
        }}
        onContextMenu={() => choose(false)}
      >
        <SmallAppIcon app="docs" size={20} /> Document
      </Link>
    </DropdownMenuItem>
  );
}

export function NewMenu({
  fab = false,
  open,
  onOpenChange,
}: {
  fab?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const ui = useDriveUi();
  const { driveRoot } = useDrive();
  const actions = useDriveActions();
  const folder = ui.currentFolder ?? driveRoot;
  return (
    <DropdownMenu
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <DropdownMenuTrigger asChild>
        {fab ? (
          <button type="button" className="drv-fab" aria-label="New">
            <Plus aria-hidden="true" size={24} />
          </button>
        ) : (
          <Button className="drv-new" size="lg">
            <Plus aria-hidden="true" size={20} /> New
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="drv-menu">
        <DropdownMenuItem
          disabled={!folder}
          onSelect={() => folder && ui.openDialog({ kind: "new-folder", parent: folder })}
        >
          <FolderPlus aria-hidden="true" size={16} /> New folder
          <DropdownMenuShortcut>⇧F</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!ui.currentFolder} onSelect={() => ui.requestUpload(false)}>
          <Upload aria-hidden="true" size={16} /> File upload
          <DropdownMenuShortcut>⇧U</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!ui.currentFolder} onSelect={() => ui.requestUpload(true)}>
          <FolderUp aria-hidden="true" size={16} /> Folder upload
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* Docs saves a document once something is written, and puts it in this folder then. */}
        <NewDocumentItem />
        {NEW_DOCUMENTS.map(({ app, label }) => (
          <DropdownMenuItem
            key={app}
            onSelect={() => void actions.createDocument(app, ui.currentFolder)}
          >
            <SmallAppIcon app={app} size={20} /> {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DriveSidebar({
  usage,
  usagePartial = false,
  demoSamples = false,
  usageFailed,
  onRetryUsage,
  newMenuOpen,
  onNewMenuOpenChange,
}: {
  usage: number | undefined;
  /** Some folders were not counted, so there is more than `usage`. */
  usagePartial?: boolean;
  demoSamples?: boolean;
  usageFailed?: boolean;
  onRetryUsage?: () => void;
  newMenuOpen?: boolean;
  onNewMenuOpenChange?: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const { session, driveRoot, client } = useDrive();
  const actions = useDriveActions();
  const [over, setOver] = useState<string>();
  const place = folderOf(pathname);
  // A folder outside My Drive, but in the same pod, belongs to All files.
  const inAllFiles =
    place !== undefined &&
    driveRoot !== undefined &&
    !place.startsWith(driveRoot) &&
    isOwnStorage(place, session.storageUrl);
  const current = (href: string, match: readonly string[]) =>
    match.some((prefix) => pathname.startsWith(prefix)) && !(href === "/drive/my" && inAllFiles);
  /** Dropping on My Drive moves there, on Starred stars and on Trash deletes. */
  const drops: Record<string, (items: readonly DriveItem[]) => void> = {
    "/drive/my": (items) => {
      if (driveRoot) void actions.move(items, driveRoot);
    },
    "/drive/starred": (items) => {
      const plain = items.filter((item) => !actions.isStarred(item));
      if (plain.length > 0) actions.toggleStar(plain);
    },
    "/drive/trash": (items) => void actions.trash(items),
  };
  const dropProps = (href: string) => {
    const drop = drops[href];
    if (!drop) return {};
    return {
      "data-drop": over === href || undefined,
      onDragOver: (event: DragEvent) => {
        if (![...event.dataTransfer.types].includes(DRIVE_ITEMS_TYPE)) return;
        event.preventDefault();
        setOver(href);
      },
      onDragLeave: () => setOver(undefined),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setOver(undefined);
        const items = takeDragItems(client, event.dataTransfer.getData(DRIVE_ITEMS_TYPE));
        if (items.length > 0) drop(items);
      },
    };
  };
  const saved = useSavedItems(session);
  const { extension, connectExtension, extensionError } = usePodSessionState();
  const [connecting, setConnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState(false);
  const connect = async () => {
    setConnecting(true);
    try {
      await connectExtension();
    } finally {
      setConnecting(false);
    }
  };
  const disconnect = async () => {
    if (session.mode !== "extension") return;
    setDisconnectError(false);
    setConnecting(true);
    try {
      await session.disconnect();
    } catch {
      setDisconnectError(true);
    } finally {
      setConnecting(false);
    }
  };
  return (
    <div className="drv-sidebar">
      <NewMenu
        {...(newMenuOpen !== undefined ? { open: newMenuOpen } : {})}
        {...(onNewMenuOpenChange ? { onOpenChange: onNewMenuOpenChange } : {})}
      />
      <nav aria-label="Drive">
        <ul>
          {NAV.map(({ href, label, icon: Icon, match }) => (
            <li key={href}>
              <Link
                href={href}
                className="drv-nav-item"
                aria-current={current(href, match) ? "page" : undefined}
                {...dropProps(href)}
              >
                <Icon aria-hidden="true" size={18} strokeWidth={1.75} />
                {label}
              </Link>
            </li>
          ))}
          {driveRoot && driveRoot !== session.storageUrl ? (
            <li>
              <Link
                href={`/drive/f/${encodeRef(session.storageUrl)}`}
                className="drv-nav-item"
                aria-current={inAllFiles ? "page" : undefined}
              >
                <Layers aria-hidden="true" size={18} strokeWidth={1.75} />
                All files
              </Link>
            </li>
          ) : null}
        </ul>
      </nav>
      {saved.pins.length > 0 && (
        <Link className="drv-nav-item" href="/settings/offline">
          Available offline
        </Link>
      )}
      {saved.shortcuts.length > 0 && (
        <nav aria-label="Shortcuts">
          <h2>Shortcuts</h2>
          <ul>
            {saved.shortcuts.map((row) => {
              const url = resolveShortcut(row.id, saved.shortcuts, session.storageUrl);
              const label = url ? nameOf(url) : "Unavailable shortcut";
              return (
                <li key={row.id} className="flex items-center justify-between">
                  {url ? (
                    <Link
                      className="drv-nav-item min-w-0"
                      href={hrefFor({ url, kind: url.endsWith("/") ? "folder" : "file" })}
                    >
                      <span className="truncate">{label}</span>
                    </Link>
                  ) : (
                    <span>{label}</span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove shortcut to ${label}`}
                    onClick={() => {
                      try {
                        changeSaved(session, (prefs) => {
                          prefs.shortcuts = prefs.shortcuts.filter((item) => item.id !== row.id);
                        });
                      } catch {
                        toast.error("Couldn't remove this shortcut.");
                      }
                    }}
                  >
                    ×
                  </Button>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      <div className="drv-sidebar-foot">
        <div className="drv-usage" role={usageFailed ? "alert" : undefined}>
          {usageFailed ? (
            <>
              <p>Couldn't measure usage.</p>
              <Button variant="outline" size="sm" onClick={onRetryUsage}>
                Retry
              </Button>
            </>
          ) : usage === undefined ? (
            // 04-drive §5.6: "Calculating…" until the walk resolves; the list never waits on it.
            <PodMeter state={{ status: "loading" }} />
          ) : (
            // This counts My Drive alone, and no storage says how much room it has.
            <>
              <p>
                {usagePartial ? "More than " : ""}
                <strong>{formatBytes(usage)}</strong> in My Drive
              </p>
              {demoSamples && <p>Sample files don't use storage.</p>}
              <Link href="/settings/storage">See all your storage</Link>
            </>
          )}
        </div>
        {session.mode === "demo" && (extension?.present || extensionError) ? (
          <div className="drv-demo">
            {extension?.present ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={connecting}
                onClick={() => void connect()}
              >
                Use your pod through the Solid extension
              </Button>
            ) : null}
            {extensionError ? (
              <p role="status">
                {extensionError instanceof ExtensionSessionError &&
                extensionError.code === "no-storage"
                  ? "Your storage grant has no usable root. Connect again to choose your pod."
                  : extensionError instanceof ExtensionSessionError &&
                      extensionError.code === "not-granted"
                    ? "No storage grant yet. Connect to use your pod."
                    : "Couldn't reach the extension. Please try again."}
              </p>
            ) : null}
          </div>
        ) : session.mode === "extension" ? (
          <div className="drv-demo">
            <p>
              Using your pod through the Solid extension as <strong>{session.displayName}</strong>
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={connecting}
              onClick={() => void disconnect()}
            >
              Disconnect
            </Button>
            {disconnectError ? <p role="status">Couldn't disconnect. Please try again.</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
