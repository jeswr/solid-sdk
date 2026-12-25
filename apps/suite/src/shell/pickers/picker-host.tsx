// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useOnline } from "../lib/use-online";
import { type PickRequest, setPickerHost } from "./pick";

export interface PickerDialogProps {
  readonly request: PickRequest;
  readonly session: PodSession;
  /** The dialog is gone and the focus is back where it was. */
  readonly onClosed: () => void;
}

/** Where the picker opens in every app. The dialog is loaded the first time someone asks for it. */
export function PickerHost({ session }: { session: PodSession }) {
  const [request, setRequest] = useState<PickRequest>();
  const [loaded, setLoaded] = useState<{ Dialog: ComponentType<PickerDialogProps> }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => setPickerHost(setRequest), []);
  useEffect(() => {
    if (!request || loaded || failed) return;
    let live = true;
    import("./picker-dialog").then(
      ({ PickerDialog }) => live && setLoaded({ Dialog: PickerDialog }),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [request, loaded, failed]);
  const closed = useCallback(() => {
    setRequest(undefined);
    setFailed(false);
  }, []);
  if (request && loaded)
    return <loaded.Dialog request={request} session={session} onClosed={closed} />;
  return request && failed ? (
    <PickerFailed request={request} retry={() => setFailed(false)} onClosed={closed} />
  ) : null;
}

/**
 * The picker could not be fetched, for example offline. This device's own files still work, but
 * browsers open that window only for a new press.
 */
function PickerFailed({
  request,
  retry,
  onClosed,
}: Pick<PickerDialogProps, "request" | "onClosed"> & { retry: () => void }) {
  const t = useT();
  const offline = !useOnline();
  const [open, setOpen] = useState(true);
  const [before] = useState(() => document.activeElement);
  const multiple = request.multiple ?? false;
  const onDevice = request.give === "files" ? request.onDevice : undefined;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (before instanceof HTMLElement && before.isConnected) before.focus();
          onClosed();
        }}
      >
        <DialogTitle>{t("picker.title", { kind: multiple ? "files" : "file" })}</DialogTitle>
        <DialogDescription>
          {offline && onDevice
            ? t("picker.offline")
            : t("picker.unreadable", { place: t("apps.drive") })}
        </DialogDescription>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={retry}>
            {t("common.retry")}
          </Button>
          {onDevice && (
            <Button
              type="button"
              onClick={() => {
                onDevice();
                setOpen(false);
              }}
            >
              {t("picker.device")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
