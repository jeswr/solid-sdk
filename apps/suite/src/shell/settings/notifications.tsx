// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useEffect, useId, useState } from "react";
import { PodSessionProvider } from "@/lib/session/pod-session";
import { InboxSetting } from "@/lib/shared/inbox-offer";
import { NativePushSettings } from "../push/settings";
import { useShareSession } from "../share/share-people";
import { NotificationSummarySettings } from "./notification-summary";
import { usePreferences } from "./preferences";

/** The kinds that may pop up on the desktop (02-§7); the tray always lists every kind. */
const kinds = [
  ["shared", "Shared with you"],
  ["requests", "Access requests"],
  ["tasks", "Task reminders"],
] as const;

/** The browser's own words for its answer ("default", "granted") mean nothing to a reader. */
const answers: Record<string, string> = {
  default: "Notifications aren't turned on in this browser yet.",
  granted: "This browser allows notifications.",
  denied: "This browser blocks notifications. Allow them in its settings to turn them on here.",
  unavailable: "This browser doesn't support desktop notifications.",
};

/** What pops up over other windows, which a phone's own notifications take the place of. */
function DesktopSettings() {
  const notifications = usePreferences("notifications");
  const desktop = usePreferences("desktop");
  const [permission, setPermission] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let status: PermissionStatus | undefined;
    let live = true;
    // The Permissions API tracks grants made outside the page (and in headless Chromium,
    // where Notification.permission lags); Notification.permission is the fallback.
    const sync = () => {
      if (!("Notification" in window)) return setPermission("unavailable");
      setPermission(
        status ? (status.state === "prompt" ? "default" : status.state) : Notification.permission,
      );
    };
    sync();
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((result) => {
        if (!live) return;
        status = result;
        status.addEventListener("change", sync);
        sync();
      })
      .catch(() => {});
    addEventListener("focus", sync);
    return () => {
      live = false;
      status?.removeEventListener("change", sync);
      removeEventListener("focus", sync);
    };
  }, []);
  return (
    <>
      <p>
        Every notification appears in the tray. These settings choose which ones also pop up on your
        desktop.
      </p>
      <fieldset>
        <legend>Pop up on the desktop for</legend>
        {kinds.map(([key, label]) => (
          <label key={key} className="settings-toggle">
            <input
              type="checkbox"
              checked={notifications.value[key]}
              onChange={(event) =>
                notifications.update({ ...notifications.value, [key]: event.target.checked })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <section aria-labelledby="desktop-notifications">
        <h2 id="desktop-notifications">Desktop notifications</h2>
        <p role="status">{answers[permission] ?? "Checking…"}</p>
        <Button
          className="justify-self-start"
          variant="outline"
          disabled={permission !== "default"}
          onClick={async () => {
            setError("");
            try {
              const granted = await Notification.requestPermission();
              setPermission(granted);
              if (granted === "granted") desktop.update(true);
            } catch {
              setError("Couldn't ask for notification permission. Check your browser settings.");
            }
          }}
        >
          Enable desktop notifications
        </Button>
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={desktop.value && permission === "granted"}
            disabled={permission !== "granted"}
            onChange={(event) => desktop.update(event.target.checked)}
          />
          Show desktop notifications for this account
        </label>
        {error && <p role="alert">{error}</p>}
      </section>
    </>
  );
}

export function NotificationSettings() {
  const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const fromId = useId();
  const untilId = useId();
  const quiet = usePreferences("quietHours");
  return (
    <>
      <NativePushSettings />
      {native ? <p>Everything new is listed under the bell.</p> : <DesktopSettings />}
      <PodSessionProvider>
        <AccountInboxSetting />
      </PodSessionProvider>
      <NotificationSummarySettings />
      <fieldset>
        <legend>
          {native ? "Quiet hours (no summaries)" : "Quiet hours (no desktop pop-ups)"}
        </legend>
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={quiet.value.enabled}
            onChange={(event) => quiet.update({ ...quiet.value, enabled: event.target.checked })}
          />
          Use quiet hours
        </label>
        <div className="settings-choice-row">
          <label htmlFor={fromId}>
            From
            <Input
              type="time"
              id={fromId}
              value={quiet.value.start}
              disabled={!quiet.value.enabled}
              onChange={(event) => quiet.update({ ...quiet.value, start: event.target.value })}
            />
          </label>
          <label htmlFor={untilId}>
            Until
            <Input
              type="time"
              id={untilId}
              value={quiet.value.end}
              disabled={!quiet.value.enabled}
              onChange={(event) => quiet.update({ ...quiet.value, end: event.target.value })}
            />
          </label>
        </div>
      </fieldset>
    </>
  );
}

function AccountInboxSetting() {
  const session = useShareSession();
  return session ? <InboxSetting key={session.webId} session={session} /> : null;
}
