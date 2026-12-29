// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { SurfaceFeedback, type SurfaceState } from "../components/content.js";
import { LoadingSkeleton } from "../components/loading-skeleton.js";
import { Button } from "../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog.js";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover.js";
import { InertOutside } from "../lib/inert-outside.js";
import { safeHref } from "../sign-in/model.js";

export function isPlainClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function usePanelLink() {
  // Until hydration identifies the host, treat absolute destinations as external.
  const [origin, setOrigin] = useState<string>();
  useEffect(() => setOrigin(window.location.origin), []);
  return (value: string | undefined) => {
    const href = safeHref(value, true);
    if (!href) return undefined;
    const local = href.startsWith("/") || new URL(href).origin === origin;
    return { href, rel: local ? undefined : "noopener noreferrer" };
  };
}

/** Include a trigger's visible initials or badge when its translated name omits them. */
export function withVisibleLabel(name: string, visible: string) {
  return name.includes(visible) ? name : `${visible} · ${name}`;
}

export interface PanelProps {
  /** First load or classified failure. Keep ready data mounted during a refresh. */
  state?: Exclude<SurfaceState, { status: "empty" }>;
  /** A host-supplied reason or true for the translated default. */
  readOnly?: boolean | string;
}

export interface PanelOverlayProps extends PanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PanelContent({ panel, children }: { panel: PanelProps; children: ReactNode }) {
  const t = useT();
  if (panel.state?.status === "loading")
    return <LoadingSkeleton count={3} label={t("common.loading")} />;
  if (panel.state?.status === "error") return <SurfaceFeedback state={panel.state} />;
  return (
    <>
      {panel.readOnly && (
        <p className="suite-panel-meta" role="status">
          {panel.readOnly === true ? t("common.readOnly") : panel.readOnly}
        </p>
      )}
      {children}
    </>
  );
}

interface Overlay {
  panel: PanelOverlayProps;
  title: string;
  children: ReactNode;
  className: string;
}

export function PanelDialog({
  panel,
  title,
  description,
  children,
  className,
  trigger,
  focusInput,
  icon,
}: Overlay & {
  icon?: ReactNode;
  focusInput?: boolean;
  description?: string | undefined;
  trigger?: ReactElement | undefined;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={panel.open} onOpenChange={panel.onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className={`suite-panel suite-panel-dialog ${className}`}
        showCloseButton={false}
        {...(description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={(event) => {
          opener.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          if (focusInput && event.target instanceof HTMLElement) {
            const input = event.target.querySelector("input");
            if (input) {
              event.preventDefault();
              input.focus();
            }
          }
        }}
        onCloseAutoFocus={(event) => {
          // Shortcut-opened dialogs need the previously focused element, not a fixed trigger.
          if (!opener.current?.isConnected || opener.current === document.body) return;
          event.preventDefault();
          opener.current.focus();
        }}
      >
        <InertOutside />
        <DialogTitle>
          {icon}
          {title}
        </DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function PanelPopover({
  panel,
  title,
  trigger,
  children,
  className,
}: Overlay & { trigger: ReactElement }) {
  const t = useT();
  return (
    <Popover open={panel.open} onOpenChange={panel.onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        collisionPadding={16}
        align="end"
        aria-label={title}
        className={`suite-panel suite-panel-popover ${className}`}
      >
        <h2>{title}</h2>
        <PanelContent panel={panel}>{children}</PanelContent>
        <Button variant="outline" onClick={() => panel.onOpenChange(false)}>
          {t("common.close")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** A single Tab stop among primary row buttons. Secondary actions keep normal Tab order. */
export function usePanelRows(ids: readonly string[], currentId?: string | undefined) {
  const [focused, setFocused] = useState<string>();
  const active = [focused, currentId].find((id) => id !== undefined && ids.includes(id)) ?? ids[0];
  return (id: string) => ({
    "data-panel-row": "",
    tabIndex: id === active ? 0 : -1,
    onFocus: () => setFocused(id),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
      const index = ids.indexOf(id);
      const next = {
        Home: 0,
        End: ids.length - 1,
        ArrowDown: (index + 1) % ids.length,
        ArrowUp: (index + ids.length - 1) % ids.length,
      }[event.key];
      if (typeof next !== "number") return;
      event.preventDefault();
      event.currentTarget
        .closest(".suite-panel")
        ?.querySelectorAll<HTMLButtonElement>("[data-panel-row]")
        [next]?.focus();
    },
  });
}
