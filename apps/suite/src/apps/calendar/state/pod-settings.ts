// AUTHORED-BY Claude Opus 5.6
import { useEffect, useRef, useState } from "react";
import {
  type AppSettings,
  type DeviceSettings,
  hasUnsavedSettings,
  SettingsPrivacyError,
  settingsDocument,
  syncAppSettings,
} from "@/lib/app-settings";
import type { PodSession } from "@/lib/session/pod-session";
import type { useConnectionState } from "@/shell/sync/connection-state";
import { defaultReminderKey, parseDefaultReminder } from "./default-reminder";
import { accountViewKey, openDefaultView, storeDefaultView } from "./default-view";
import { parseSecondZone, secondZoneKey } from "./second-zone";
import { onStoredSetting, readStoredSetting, writeStoredSetting } from "./stored-setting";
import { showTasksKey } from "./task-due";
import {
  browserWeekStart,
  isView,
  type Preferences,
  preferencesKey,
  readPreferences,
} from "./view";

/**
 * The Calendar settings that belong to the account, kept in `settings/suite/calendar.json`
 * (`@/lib/app-settings`). What only makes sense on one device stays there: the view last looked
 * at, the calendar last used, and which reminders this device shows.
 */
const APP = "calendar";
const HIDDEN = "hidden:";
/** Hidden calendars that a document may name; more than anyone has. */
const MAX_HIDDEN = 500;
export const settingsKey = (webId: string) => `suite:calendar:settings:${webId}`;

/** The account's settings among a device's preferences, one entry for each hidden calendar. */
function accountPart({
  hidden,
  weekStart,
  weekStartChosen,
  hostedColour,
}: Preferences): AppSettings {
  return {
    ...(hostedColour ? { hostedColour } : {}),
    ...(weekStartChosen ? { weekStart } : {}),
    ...Object.fromEntries(hidden.map((url) => [HIDDEN + url, true])),
  };
}
/** `prefs` with the account's settings in place of its own; `weekStart` when none was chosen. */
export function withAccountPart(
  prefs: Preferences,
  settings: AppSettings,
  weekStart: number,
): Preferences {
  const { weekStartChosen: _, hostedColour: __, ...rest } = prefs;
  const chosen = settings.weekStart;
  const hidden = Object.keys(settings)
    .filter((key) => key.startsWith(HIDDEN) && settings[key] === true)
    .map((key) => key.slice(HIDDEN.length))
    .slice(0, MAX_HIDDEN);
  return {
    ...rest,
    ...(typeof settings.hostedColour === "string" ? { hostedColour: settings.hostedColour } : {}),
    hidden:
      hidden.length === prefs.hidden.length && hidden.every((url) => prefs.hidden.includes(url))
        ? prefs.hidden
        : hidden,
    ...(Number.isInteger(chosen) && (chosen as number) >= 0 && (chosen as number) <= 6
      ? { weekStart: chosen as number, weekStartChosen: true }
      : { weekStart }),
  };
}

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** This device's copy of the account's settings; `apply` takes over the ones in `Preferences`. */
export function deviceSettings(
  webId: string,
  apply: (settings: AppSettings) => void,
): DeviceSettings {
  return {
    read() {
      const view = readStoredSetting(accountViewKey(webId));
      const reminder = parseDefaultReminder(readStoredSetting(defaultReminderKey(webId)));
      const zone = parseSecondZone(readStoredSetting(secondZoneKey(webId)));
      return {
        ...accountPart(
          readPreferences(
            readStoredSetting(preferencesKey(webId)),
            browserWeekStart(navigator.languages),
          ),
        ),
        ...(view && isView(view) ? { view } : {}),
        ...(reminder ? { reminder } : {}),
        ...(zone ? { secondZone: zone } : {}),
        ...(readStoredSetting(showTasksKey(webId)) === "off" ? { tasks: false } : {}),
      };
    },
    write(settings) {
      const now = this.read();
      apply(settings);
      if (settings.view !== now.view) storeDefaultView(webId, text(settings.view) ?? undefined);
      const put = (name: string, key: string, value: string) => {
        if (settings[name] !== now[name]) writeStoredSetting(key, value || undefined);
      };
      put("reminder", defaultReminderKey(webId), parseDefaultReminder(text(settings.reminder)));
      put("secondZone", secondZoneKey(webId), parseSecondZone(text(settings.secondZone)));
      put("tasks", showTasksKey(webId), settings.tasks === false ? "off" : "");
    },
  };
}

/** The document this writes: a change to it is no change to a calendar. */
export const isSettingsDocument = ({ storageUrl }: Pick<PodSession, "storageUrl">, url: string) =>
  url === settingsDocument(storageUrl, APP);

/** Where the settings are kept: in the pod too, or only here because others could read them there. */
export type SettingsPlace = "pod" | "device";
/** Several quick changes become one write. */
const SETTLE = 600;

/**
 * Keeps this device's settings and the pod's together while Calendar is open: when it opens, when
 * a setting changes here, when the connection or the window comes back, and when another tab or
 * device is seen to have written the document.
 */
export function useSettingsSync(
  session: PodSession,
  connection: ReturnType<typeof useConnectionState>,
  prefs: Preferences,
  apply: (settings: AppSettings) => void,
): SettingsPlace | undefined {
  const [place, setPlace] = useState<SettingsPlace>();
  const latest = useRef({ apply });
  latest.current = { apply };
  const request = useRef<(always: boolean) => void>(undefined);
  useEffect(() => {
    let store: Storage;
    try {
      store = localStorage;
      store.length;
    } catch {
      return; // Without storage there is nothing to compare: the settings last for this visit.
    }
    openDefaultView(session.webId);
    const key = settingsKey(session.webId);
    const device = deviceSettings(session.webId, (settings) => latest.current.apply(settings));
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    let again = false;
    const run = () => {
      if (!live || !navigator.onLine) return;
      if (running) {
        again = true;
        return;
      }
      running = syncAppSettings(session, APP, device, store, key)
        .then(
          () => live && setPlace("pod"),
          // Any other failure is tried again later; what was chosen is kept here until then.
          (error) => live && error instanceof SettingsPrivacyError && setPlace("device"),
        )
        .then(() => {
          running = undefined;
          if (again) {
            again = false;
            run();
          }
        });
    };
    request.current = (always) => {
      if (!always && !hasUnsavedSettings(device, store, key)) return;
      clearTimeout(timer);
      timer = setTimeout(run, always ? 0 : SETTLE);
    };
    const changed = onStoredSetting(() => request.current?.(false));
    const seen = session.subscribe((url) => {
      // The storage itself is named when the window comes back.
      if (isSettingsDocument(session, url) || url === session.storageUrl) request.current?.(true);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      changed();
      seen();
      request.current = undefined;
    };
  }, [session]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: session starts the first sync, and a connection that is back the next
  useEffect(() => {
    if (connection === "online") request.current?.(true);
  }, [session, connection]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are the preferences that belong to the account
  useEffect(() => {
    request.current?.(false);
  }, [prefs.hidden, prefs.weekStart, prefs.weekStartChosen, prefs.hostedColour]);
  return place;
}
