// AUTHORED-BY Claude Opus 5.5
/**
 * The reminders Tasks has put on screen (toasts and OS notifications) and in the account's
 * notification tray, kept outside the Tasks page so the shell can retire them. Leaving Tasks for
 * another app keeps them; an account switch or sign-out closes them (review F6), and sign-out
 * deletes the account's reminder tray items, which name its tasks (review F7).
 */
import { toast } from "@jeswr/suite-ui";
import { removeLocalNotifications } from "../../../shell/notifications/local-store";

/** Tags and tray ids of every Tasks reminder start with this. */
export const REMINDER_TAG_PREFIX = "tasks-reminder:";

export type CloseNotification = () => void;
export interface ReminderAudience {
  prefix: string;
  isCurrent(): boolean;
  trayId: string | undefined;
  shown: Map<string, CloseNotification | undefined>;
  /** Set when Tasks stops this audience's scheduler; what it showed stays until retired. */
  detached?: boolean;
}

let current: ReminderAudience | undefined;
export const currentReminderAudience = () => current;
export function setCurrentReminderAudience(audience: ReminderAudience | undefined): void {
  current = audience;
}

export function dismissReminders(audience: ReminderAudience): void {
  for (const [tag, close] of audience.shown) {
    toast.dismiss(tag);
    close?.();
  }
  audience.shown.clear();
}

/**
 * Close the reminders on screen once their account is no longer the active, signed-in one. The
 * accounts provider calls this on every session change, mounted Tasks or not.
 */
export function retireReminderSurfaces(): void {
  if (!current || current.isCurrent()) return;
  dismissReminders(current);
  current = undefined;
}

/** Delete an account's reminder items from its notification tray. Never rejects. */
export function clearReminderTray(accountId: string): Promise<void> {
  return removeLocalNotifications(accountId, (item) => item.id.startsWith(REMINDER_TAG_PREFIX));
}
