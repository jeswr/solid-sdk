// AUTHORED-BY Claude Opus 5.6
"use client";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { openedBy, useSheetSide } from "./measurement-sheet";
import { useUnsavedForm } from "./unsaved";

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
  unsaved = false,
  discard = "Discard your changes?",
  returnTo,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose(): void;
  /** Whether closing would lose something, so that Cancel and Escape ask `discard` first. */
  unsaved?: boolean;
  discard?: string;
  /** The element that gets focus when what opened the sheet has gone, by its ID. */
  returnTo?: string | undefined;
  /** A form's Cancel closes with the function it is given. */
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const side = useSheetSide();
  const trigger = useRef<HTMLElement | null>(null);
  const { close, question } = useUnsavedForm(unsaved, discard, onClose);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        className="hlt-sheet"
        side={side}
        {...(description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={() => {
          trigger.current = openedBy();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = trigger.current;
          const next = returnTo ? document.getElementById(returnTo) : null;
          (target?.isConnected
            ? target
            : (next ?? document.getElementById("main-content"))
          )?.focus();
        }}
      >
        <SheetTitle>{title}</SheetTitle>
        {description && <SheetDescription>{description}</SheetDescription>}
        {typeof children === "function" ? children(close) : children}
        {question}
      </SheetContent>
    </Sheet>
  );
}
