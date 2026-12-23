// AUTHORED-BY Claude Opus 5.6
"use client";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { useSheetSide } from "./measurement-sheet";

/** Closes the sheet after a save, unless it was closed first and another may be open by now. */
export function useFinish(onClose: () => void) {
  const live = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return useCallback(() => {
    if (live.current) close.current();
  }, []);
}

/** A side panel, or a bottom sheet on a phone, that gives focus back to what opened it. */
export function HealthSheet({
  title,
  description,
  onClose,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose(): void;
  children: ReactNode;
}) {
  const side = useSheetSide();
  const trigger = useRef<HTMLElement | null>(null);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        className="hlt-sheet"
        side={side}
        {...(description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={() => {
          trigger.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = trigger.current;
          (target?.isConnected ? target : document.getElementById("main-content"))?.focus();
        }}
      >
        <SheetTitle>{title}</SheetTitle>
        {description && <SheetDescription>{description}</SheetDescription>}
        {children}
      </SheetContent>
    </Sheet>
  );
}
