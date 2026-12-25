// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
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
  useEffect(() => setPickerHost(setRequest), []);
  useEffect(() => {
    if (!request || loaded) return;
    let live = true;
    import("./picker-dialog").then(
      ({ PickerDialog }) => live && setLoaded({ Dialog: PickerDialog }),
      () => {
        if (!live) return;
        // It could not be fetched, for example offline. This device's own files still work.
        setRequest(undefined);
        if (request.give === "files") request.onDevice?.();
      },
    );
    return () => {
      live = false;
    };
  }, [request, loaded]);
  const closed = useCallback(() => setRequest(undefined), []);
  return request && loaded ? (
    <loaded.Dialog request={request} session={session} onClosed={closed} />
  ) : null;
}
