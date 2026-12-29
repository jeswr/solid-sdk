// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { IconButton } from "../components/ui/icon-button.js";
import { useBackLayerRoot } from "../lib/back-layer.js";
import { useShellNames } from "./names.js";

const LAYERS =
  ":is([role=alertdialog], [role=dialog], [role=menu])[data-state=open]:not(.suite-sheet)";
/** What has been opened over the sheet: a question, a dialog or a menu. */
const over = (sheet: Element | null) =>
  [...document.querySelectorAll<HTMLElement>(LAYERS)]
    .filter(
      (layer) => sheet && sheet.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING,
    )
    .at(-1);

/** Shell-only shadcn Sheet anatomy; Radix owns modality, Escape and focus trapping. */
export function ShellSheet({
  id,
  open,
  onOpenChange,
  side,
  title,
  closeLabel,
  children,
  restoreFocus,
  bare = false,
}: {
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side: "left" | "right";
  title: string;
  closeLabel?: string;
  children: ReactNode;
  restoreFocus: () => void;
  /** The content brings its own heading and close button; the title is announced only. */
  bare?: boolean;
}) {
  const names = useShellNames();
  const content = useRef<HTMLDivElement>(null);
  const layer = useBackLayerRoot({ open, onOpenChange }, true);
  return (
    <Dialog.Root {...layer}>
      <Dialog.Portal>
        <Dialog.Overlay className="suite-sheet-overlay" />
        <Dialog.Content
          ref={content}
          id={id}
          className={`suite-sheet suite-sheet-${side}`}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            // Where the person is, rather than the way out. Without a current page: the first control.
            const current = content.current?.querySelector<HTMLElement>('a[aria-current="page"]');
            if (!current) return;
            event.preventDefault();
            current.focus();
          }}
          onEscapeKeyDown={(event) => {
            // Radix tells the sheet a moment late that something has opened over it: a quick
            // Escape would close the sheet, and what is over it as well.
            const layer = over(content.current);
            if (!layer) return;
            event.preventDefault();
            requestAnimationFrame(() => {
              if (over(content.current) !== layer) return;
              const { key, code } = event;
              layer.dispatchEvent(
                new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }),
              );
            });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
        >
          {bare ? (
            <Dialog.Title className="suite-visually-hidden">{title}</Dialog.Title>
          ) : (
            <div className="suite-sheet-heading">
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Close asChild>
                <IconButton
                  variant="ghost"
                  data-slot="shell-sheet-close"
                  className="suite-shell-icon-button"
                  label={closeLabel ?? names.close(title)}
                  tooltip={false}
                >
                  <X size={20} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              </Dialog.Close>
            </div>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
