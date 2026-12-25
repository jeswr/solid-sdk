// AUTHORED-BY Claude Opus 5.6
"use client";
/** Chat's own settings, behind one quiet entry under the conversations. */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  Switch,
} from "@jeswr/suite-ui";
import { Settings2 } from "lucide-react";
import { type ReactNode, useId, useRef, useState, useSyncExternalStore } from "react";
import { desktopPermission, requestDesktopPermission } from "@/shell/notifications/desktop";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { useChat } from "../state/chat-context";
import { useChangeSettings, useChatPreferences } from "../state/settings";
import "./chat-list.css";
import { BlockIcon } from "./safety";

/** A phone or tablet puts pages to sleep out of sight, so an alert from one never arrives. */
const touchOnly = "(hover: none) and (pointer: coarse)";
const subscribeTouch = (listener: () => void) => {
  const media = window.matchMedia(touchOnly);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
const useTouchOnly = () =>
  useSyncExternalStore(
    subscribeTouch,
    () => window.matchMedia(touchOnly).matches,
    () => true,
  );

/** Asks the browser only when it is switched on here. Absent where alerts can't work. */
function AlertsSwitch() {
  const id = useId();
  const settings = useChatPreferences()?.settings;
  const { change } = useChangeSettings();
  const needsConnection = useNeedsConnection();
  const [permission, setPermission] = useState(desktopPermission);
  const [busy, setBusy] = useState(false);
  const touch = useTouchOnly();
  if (touch || permission === "unsupported" || !settings) return null;
  const set = async (on: boolean) => {
    const allowed = on ? await requestDesktopPermission() : permission;
    setPermission(allowed);
    if (!on || allowed === "granted") await change((now) => ({ ...now, alerts: on }));
  };
  return (
    <div className="chat-setting">
      <div>
        <Label htmlFor={id}>Desktop alerts</Label>
        <p className="chat-hint" id={`${id}-hint`}>
          {permission === "denied"
            ? "Your browser blocks alerts from this site. Allow them in its settings first."
            : "For new messages, while Chat is open in the background."}
        </p>
      </div>
      <Switch
        id={id}
        checked={settings.alerts && permission === "granted"}
        disabled={busy || permission === "denied" || needsConnection.disabled}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(on) => {
          setBusy(true);
          void set(on).finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

function BlockedPeople() {
  const { blocked, askSafety } = useChat();
  const button = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const count = blocked.people.length;
  return (
    <div className="chat-setting">
      <p ref={words} tabIndex={-1}>
        <BlockIcon size={16} aria-hidden="true" />
        {count
          ? "You don't see messages from people you've blocked."
          : "You haven't blocked anyone. Choose a person's name to block them."}
      </p>
      {count > 0 && (
        <Button
          ref={button}
          variant="outline"
          size="sm"
          onClick={() =>
            askSafety({
              kind: "blocked-people",
              // Without anyone left to unblock the button goes; the words stay.
              returnTo: () => button.current ?? words.current,
            })
          }
        >
          Blocked people ({count})
        </Button>
      )}
    </div>
  );
}

/** `children` are more settings, each a `.chat-setting` row, shown between alerts and blocking. */
export function ChatSettingsDialog({
  open,
  onOpenChange,
  returnTo,
  children,
}: {
  /** Where the focus goes once it closes. */
  returnTo?: () => HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="chat-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnTo?.()?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Chat settings</DialogTitle>
          <DialogDescription>
            Kept in your pod, so they are the same on all your devices.
          </DialogDescription>
        </DialogHeader>
        <div className="chat-settings">
          <AlertsSwitch />
          {children}
          <BlockedPeople />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ChatSettingsEntry({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="sm"
        className="chat-settings-entry"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Settings2 size={16} aria-hidden="true" />
        Chat settings
      </Button>
      <ChatSettingsDialog open={open} onOpenChange={setOpen} returnTo={() => button.current}>
        {children}
      </ChatSettingsDialog>
    </>
  );
}
