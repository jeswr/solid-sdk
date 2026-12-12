// AUTHORED-BY Codex GPT-6
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { Bell } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { CountBadge, countBadgeText } from "../components/atoms/count-badge.js";
import { Button } from "../components/ui/button.js";
import { IconButton } from "../components/ui/icon-button.js";
import { safeHref } from "../sign-in/model.js";
import { type PanelOverlayProps, PanelPopover, withVisibleLabel } from "./shared.js";

export interface TrayNotification {
  id: string;
  group: "today" | "earlier";
  title: string;
  detail?: string;
  time?: string;
  unread?: boolean;
  href?: string;
  actions?: readonly { id: string; label: string; disabled?: boolean }[];
}

export interface NotificationsTrayProps extends PanelOverlayProps {
  items: readonly TrayNotification[];
  unreadCount?: number;
  onMarkAllRead?: () => void;
  onDismiss?: (id: string) => void;
  onAction?: (id: string, actionId: string) => void;
}

export function NotificationsTray(props: NotificationsTrayProps) {
  const t = useT();
  const { items, onDismiss, onAction, onMarkAllRead, readOnly } = props;
  const count = props.unreadCount ?? items.filter((item) => item.unread).length;
  const groups = (["today", "earlier"] as const).map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  }));
  const content = useRef<HTMLFieldSetElement>(null);
  const pending = useRef<{ id: string; button: HTMLButtonElement; index: number } | null>(null);
  useLayoutEffect(() => {
    const target = pending.current;
    if (!target) return;
    if (
      !props.open ||
      !content.current ||
      (document.activeElement !== target.button && document.activeElement !== document.body)
    ) {
      pending.current = null;
      return;
    }
    if (items.some((item) => item.id === target.id)) return;
    // The caller removed the focused notification. Prefer the next dismiss control.
    const buttons = content.current.querySelectorAll<HTMLButtonElement>(
      "[data-dismiss-notification]",
    );
    (buttons[Math.min(target.index, buttons.length - 1)] ?? content.current).focus();
    pending.current = null;
  }, [items, props.open]);
  const title = t("notifications.title");
  // Some plurals spell out the count. The badge also caps at 99+.
  const bellLabel = count
    ? withVisibleLabel(t("notifications.unread", { count }), countBadgeText(count))
    : title;
  return (
    <PanelPopover
      panel={props}
      title={title}
      className="suite-notifications"
      trigger={
        <IconButton label={bellLabel} className="suite-tray-bell" variant="ghost">
          <Bell aria-hidden="true" />
          {count > 0 && (
            <span aria-hidden="true">
              <CountBadge count={count} />
            </span>
          )}
        </IconButton>
      }
    >
      <fieldset ref={content} className="suite-panel-stack" tabIndex={-1} aria-label={title}>
        {items.length === 0 && (
          <div role="status">
            <strong>{t("notifications.empty")}</strong>
            <p className="suite-panel-meta">{t("notifications.emptyBody")}</p>
          </div>
        )}
        {!readOnly && onMarkAllRead && items.length > 0 && (
          <Button
            variant="outline"
            aria-disabled={!count}
            onClick={count ? onMarkAllRead : undefined}
          >
            {t("notifications.markAll")}
          </Button>
        )}
        {groups.map(
          ({ group, items }) =>
            items.length > 0 && (
              <section key={group}>
                <h3>{t(`notifications.${group}`)}</h3>
                <ul className="suite-panel-list">
                  {items.map((item) => {
                    const href = safeHref(item.href, true);
                    return (
                      <li key={item.id} className="suite-panel-card">
                        <div className="suite-panel-actions">
                          {item.unread && (
                            <strong className="suite-panel-tag">
                              {t("notifications.unreadItem")}
                            </strong>
                          )}
                          {item.time && <span className="suite-panel-meta">{item.time}</span>}
                        </div>
                        {href ? (
                          <a href={href} rel="noopener noreferrer">
                            <bdi>{item.title}</bdi>
                          </a>
                        ) : (
                          <strong>
                            <bdi>{item.title}</bdi>
                          </strong>
                        )}
                        {item.detail && <p dir="auto">{item.detail}</p>}
                        {!readOnly && (
                          <div className="suite-panel-actions">
                            {onAction &&
                              item.actions?.map((action) => (
                                <Button
                                  key={action.id}
                                  variant="outline"
                                  disabled={action.disabled}
                                  onClick={() => onAction(item.id, action.id)}
                                >
                                  {action.label}
                                </Button>
                              ))}
                            {onDismiss && (
                              <Button
                                data-dismiss-notification=""
                                aria-label={t("notifications.dismiss", { name: item.title })}
                                variant="ghost"
                                onClick={(event) => {
                                  const button = event.currentTarget;
                                  const buttons = content.current?.querySelectorAll(
                                    "[data-dismiss-notification]",
                                  );
                                  pending.current = {
                                    id: item.id,
                                    button,
                                    index: Array.from(buttons ?? []).indexOf(button),
                                  };
                                  onDismiss(item.id);
                                }}
                              >
                                {t("notifications.dismissLabel")}
                              </Button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ),
        )}
      </fieldset>
    </PanelPopover>
  );
}
