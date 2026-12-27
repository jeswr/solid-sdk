// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { Button, formatBytes } from "@jeswr/suite-ui";
import { Check, ChevronRight } from "lucide-react";
import { Fragment, useMemo, useRef, useState } from "react";
import { ItemIcon } from "@/apps/drive/components/item-icon";
import { type DriveItem, isMissingItem } from "@/apps/drive/lib/client/client";
import { breadcrumbs } from "@/apps/drive/lib/files/breadcrumbs";
import { nameOf, parentOf } from "@/apps/drive/lib/files/paths";
import { useTitledItems } from "@/apps/drive/state/documents";
import { useDrive, useFolder } from "@/apps/drive/state/drive-context";
import { useThumbnail } from "@/apps/drive/state/thumbnails";
import { useDateFormat } from "@/lib/use-date-format";
import { accepts, matches } from "./choices";
import { useOneStop } from "./list-keys";
import { Failed, Notice, PAGE, type PaneProps, useLoad, Waiting } from "./pane";
import styles from "./picker.module.css";
import { allDriveFiles, type Documents, type DriveFile, folderView } from "./sources";

const RECENT = 5;

/** Drive: the files changed last, then its folders; or what matches the search. */
export function DrivePane({ documents, ...props }: PaneProps & { documents: Documents }) {
  const t = useT();
  const { query, accept, offline } = props;
  const { client, driveRoot, rootError, retryRoot } = useDrive();
  const [folder, setFolder] = useState<string>();
  const place = folder ?? driveRoot;
  const listing = useFolder(place);
  const listed = listing.status === "ready" ? listing.items : undefined;
  // Finds what shortcuts stand for, which only a caller that takes documents needs.
  const titled = useTitledItems(documents ? listed : undefined);
  const source = useMemo(
    () => (driveRoot ? { client, driveRoot } : undefined),
    [client, driveRoot],
  );
  const all = useLoad(source, () => allDriveFiles(client, driveRoot as string, documents));
  const usable = ({ choice }: DriveFile) => accepts(accept, choice.name, choice.type);
  const name = t("apps.drive");

  if (rootError) return <Failed place={name} offline={offline} retry={retryRoot} />;
  // Someone who has never opened Drive has no folder for it yet.
  const unused = listing.status === "error" && !folder && isMissingItem(listing.error);
  if (unused) return <Notice>{t("picker.noFiles")}</Notice>;
  if (query.trim()) {
    if (all.failed) return <Failed place={name} offline={offline} retry={all.retry} />;
    if (!all.value) return <Waiting />;
    const found = all.value
      .filter(usable)
      .filter(({ item, choice }) => matches(query, choice.name, nameOf(parentOf(item.url) ?? "")));
    return found.length ? (
      <>
        <p role="status" className="sr-only">
          {t("search.count", { count: found.length })}
        </p>
        <Rows key={query} {...props} files={found} label={name} found />
      </>
    ) : (
      <Notice>{t("picker.noMatch", { query: query.trim() })}</Notice>
    );
  }
  if (listing.status === "error")
    return (
      <>
        {folder && driveRoot && <Path folder={folder} root={driveRoot} open={setFolder} />}
        <Failed place={folder ? nameOf(folder) : name} offline={offline} retry={listing.reload} />
      </>
    );
  if (listing.status === "loading" || !driveRoot) return <Waiting />;
  // Names kept on this device: a link to one is of use without a connection, its file is not.
  if (offline && listing.saved && documents !== true)
    return <Failed place={name} offline retry={listing.reload} />;
  const view = folderView(titled ?? listing.items, client.storageUrl, documents);
  const files = view.files.filter(usable);
  const unusable = view.files.length - files.length;
  // The place of the recent files is kept while they are looked for, so the list stays put.
  const waiting = !all.value && !all.failed;
  const recent = folder ? [] : (all.value ?? []).filter(usable).slice(0, RECENT);
  return (
    <>
      {folder ? (
        <Path folder={folder} root={driveRoot} open={setFolder} />
      ) : (
        <>
          {(waiting || recent.length > 0) && (
            <section>
              <h3 className={styles.heading}>{t("picker.recent")}</h3>
              {waiting ? (
                <Waiting />
              ) : (
                <Rows {...props} files={recent} label={t("picker.recent")} found />
              )}
            </section>
          )}
          <h3 className={styles.heading}>{t("picker.folder")}</h3>
        </>
      )}
      {view.folders.length + files.length > 0 ? (
        <Rows
          key={place}
          {...props}
          folders={view.folders}
          files={files}
          label={folder ? nameOf(folder) : t("picker.folder")}
          open={setFolder}
        />
      ) : (
        !unusable && <Notice>{t("picker.noFiles")}</Notice>
      )}
      {unusable > 0 && <Notice>{t("picker.hidden", { count: unusable })}</Notice>}
      {!folder && documents === "office" && <p className={styles.hint}>{t("picker.documents")}</p>}
    </>
  );
}

function Path({
  folder,
  root,
  open,
}: {
  folder: string;
  root: string;
  open: (folder: string | undefined) => void;
}) {
  const t = useT();
  const above = [{ url: root, label: t("picker.folder") }, ...breadcrumbs(folder, root)];
  return (
    <nav className={styles.path} aria-label={t("picker.folder")}>
      {above.map(({ label, url }, index) => (
        <Fragment key={url}>
          {index > 0 && <ChevronRight size={16} className="suite-rtl-mirror" aria-hidden="true" />}
          {url === folder ? (
            <span aria-current="page">{label}</span>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => open(index ? url : undefined)}
            >
              {label}
            </Button>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

function Rows({
  folders = [],
  files,
  label,
  found = false,
  open,
  chosen,
  choose,
  multiple,
  limit,
}: Pick<PaneProps, "chosen" | "choose" | "multiple" | "limit"> & {
  folders?: readonly DriveItem[];
  files: readonly DriveFile[];
  label: string;
  /** From different folders, so each row says which. */
  found?: boolean;
  open?: (folder: string) => void;
}) {
  const t = useT();
  const { driveRoot } = useDrive();
  const { locale, formatAge } = useDateFormat();
  const [shown, setShown] = useState(PAGE);
  const drawn = files.slice(0, shown);
  const stop = useOneStop([...folders, ...drawn.map(({ item }) => item)].map(({ url }) => url));
  return (
    <>
      <ul className={styles.rows} aria-label={label}>
        {folders.map((item) => (
          <li key={item.url}>
            <button
              type="button"
              {...stop(item.url)}
              aria-label={t("picker.openFolder", { name: item.name })}
              onClick={() => open?.(item.url)}
            >
              <span className={styles.thumb}>
                <ItemIcon item={item} size={24} />
              </span>
              <span className={styles.name}>{item.name}</span>
              <ChevronRight size={16} className="suite-rtl-mirror" aria-hidden="true" />
            </button>
          </li>
        ))}
        {drawn.map(({ item, choice }) => {
          const parent = found ? parentOf(item.url) : undefined;
          const details = [
            ...(choice.size === undefined ? [] : [formatBytes(choice.size, locale)]),
            ...(item.modified ? [formatAge(item.modified)] : []),
            ...(parent && parent !== driveRoot ? [nameOf(parent)] : []),
          ];
          const picked = chosen.has(choice.url);
          return (
            <li key={item.url}>
              <button
                type="button"
                {...stop(item.url)}
                {...(multiple ? { "aria-pressed": picked } : {})}
                aria-disabled={(choice.size ?? 0) > limit}
                onClick={() => choose(choice)}
              >
                <DriveThumbnail item={item} />
                <span className={styles.name}>
                  {choice.name}
                  <span className={styles.meta}> {details.join(" · ")}</span>
                </span>
                {picked && <Check size={20} className={styles.check} aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
      {files.length > shown && (
        <Button type="button" variant="ghost" onClick={() => setShown(shown + PAGE)}>
          {t("picker.more")}
        </Button>
      )}
    </>
  );
}

function DriveThumbnail({ item }: { item: DriveItem }) {
  const { client } = useDrive();
  const element = useRef<HTMLSpanElement>(null);
  const view = useThumbnail(client, item, "row", element, true);
  return (
    <span ref={element} className={styles.thumb}>
      {view?.kind === "image" ? (
        // biome-ignore lint/performance/noImgElement: blob URLs bypass the Next image loader
        <img src={view.url} alt="" draggable={false} />
      ) : (
        <ItemIcon item={item} size={24} />
      )}
    </span>
  );
}
