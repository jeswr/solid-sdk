// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { Bell, MoreVertical } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { InboxOfferOnce } from "@/lib/shared/inbox-offer";
import { groupNotifications } from "../lib/notifications-model";
import { useShareSession } from "../share/share-people";
import { ClearOldNotifications } from "./clear-old";
import { NotificationItem } from "./notification-item";
import styles from "./notifications.module.css";
import { useNotifications } from "./provider";
import { SummaryCard } from "./summary-card";

export function NotificationsTray({
  onOpenSync,
  onOpen,
  page = false,
}: {
  onOpenSync?: (() => void) | undefined;
  /** Called when a notification's link is followed. */
  onOpen?: (() => void) | undefined;
  page?: boolean;
}) {
  const t = useT();
  const {
    items,
    loading,
    error,
    older,
    clearable,
    refresh,
    markAllRead,
    markRead,
    dismiss,
    decide,
    showOlder,
  } = useNotifications();
  const session = useShareSession();
  const list = useRef<HTMLDivElement>(null);
  const [clearing, setClearing] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [shown, setShown] = useState("");
  const showMore = async () => {
    setFetching(true);
    setShown("");
    const added = await showOlder();
    setFetching(false);
    if (added) setShown(`${added} older ${added === 1 ? "notification" : "notifications"} added.`);
  };
  const menuButton = useRef<HTMLButtonElement>(null);
  // The button goes once everything is listed; keep the keyboard's place in the list.
  const more = older?.more === true;
  const hadMore = useRef(more);
  useEffect(() => {
    if (hadMore.current && !more && document.activeElement === document.body) list.current?.focus();
    hadMore.current = more;
  }, [more]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // Regroup at local midnight, including while the panel stays open overnight.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => setNow(new Date()), next.getTime() - Date.now());
    return () => clearTimeout(timer);
  }, [now]);
  const dismissAndFocus = (id: string) => {
    const controls = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>('button[aria-label^="Dismiss "]') ??
        []),
    ];
    const index = controls.indexOf(document.activeElement as HTMLButtonElement);
    const next = controls[index + 1] ?? controls[index - 1];
    dismiss(id);
    if (index >= 0) {
      if (next) next.focus();
      else list.current?.focus();
    }
  };
  return (
    <div className={styles.tray}>
      <header className={styles.header}>
        {page ? <h1>{t("notifications.title")}</h1> : <h2>{t("notifications.title")}</h2>}
        <div className={styles.headerActions}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void markAllRead()}
            disabled={!items.some((item) => !item.read)}
          >
            {t("notifications.markAll")}
          </Button>
          {clearable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  label="Notification options"
                  variant="ghost"
                  size="icon-sm"
                  ref={menuButton}
                >
                  <MoreVertical size={16} aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setClearing(true)}>
                  Clear old notifications
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>
      {clearing && (
        <ClearOldNotifications
          onClose={() => {
            setClearing(false);
            requestAnimationFrame(() => menuButton.current?.focus());
          }}
        />
      )}
      <div className={styles.list} ref={list} tabIndex={-1} aria-busy={loading}>
        <SummaryCard />
        {session ? <InboxOfferOnce key={session.webId} session={session} /> : null}
        {loading && !items.length ? (
          <LoadingSkeleton preset="list" label={t("notifications.loading")} count={3} />
        ) : null}
        {error && (
          <div role="alert" className={styles.error}>
            <p>{error}</p>
            <Button variant="outline" onClick={() => void refresh()}>
              {t("common.retry")}
            </Button>
          </div>
        )}
        {!loading && !error && !items.length && (
          <EmptyState
            title={t("notifications.empty")}
            body={t("notifications.emptyBody")}
            icon={<Bell size={24} aria-hidden="true" />}
          />
        )}
        {groupNotifications(items, now).map((group) => (
          <section
            key={group.label}
            aria-label={t(
              group.label === "Today" ? "notifications.today" : "notifications.earlier",
            )}
          >
            {page ? (
              <h2 className={styles.group}>
                {t(group.label === "Today" ? "notifications.today" : "notifications.earlier")}
              </h2>
            ) : (
              <h3 className={styles.group}>
                {t(group.label === "Today" ? "notifications.today" : "notifications.earlier")}
              </h3>
            )}
            <ul>
              {group.items.map((item) => (
                <NotificationItem
                  key={item.id}
                  item={item}
                  onMarkRead={markRead}
                  onDismiss={dismissAndFocus}
                  onDecide={decide}
                  onOpenSync={onOpenSync}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </section>
        ))}
        {older && (
          <div className={styles.older}>
            {older.overflowing && (
              <p>
                You have too many notifications to list them all, so some may be missing here, even
                new ones.{clearable ? " Clear old ones to make room." : ""}
              </p>
            )}
            {older.overflowing && clearable && (
              <Button variant="outline" size="sm" onClick={() => setClearing(true)}>
                Clear old notifications
              </Button>
            )}
            {older.more && (
              <>
                <p>Older notifications aren't shown.</p>
                <Button
                  variant="outline"
                  size="sm"
                  aria-disabled={fetching}
                  onClick={() => !fetching && void showMore()}
                >
                  {fetching ? "Loading older…" : "Show older"}
                </Button>
              </>
            )}
          </div>
        )}
        <p role="status" className="sr-only">
          {shown}
        </p>
      </div>
    </div>
  );
}
