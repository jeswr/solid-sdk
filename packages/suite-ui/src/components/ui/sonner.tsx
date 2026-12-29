// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// Adapted from shadcn/ui (MIT), new-york-v4 registry. See THIRD_PARTY_NOTICES.md.
"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Toaster as Sonner, type ToasterProps as SonnerProps } from "sonner";

import { replayLiveToasts } from "./toast.js";

export { toast, toastDurations } from "./toast.js";

export interface ToasterProps extends SonnerProps {
  /**
   * Yield the shared region to other unnamed Toasters. `true` marks a wrapper's default
   * region, which yields to any Toaster without `fallback`; `"shell"` marks the page shell's
   * last-resort region, which yields to every other.
   */
  fallback?: boolean | "shell";
}

// Every unnamed Toaster renders every `toast()`, so two mounted at once show each toast twice
// and add two "Notifications" landmarks with the same label. Only one renders, so only its
// props apply: the highest-ranked mounted instance (no `fallback`, then `fallback`, then
// `fallback="shell"`), the earliest mounted among equals. Rank, not mount order, decides
// between an app's region and the regions wrapping it. A Toaster with an `id` receives only
// toasts sent to that id, so it is independent.
const rankOf = (fallback: ToasterProps["fallback"]) =>
  fallback === "shell" ? 0 : fallback ? 1 : 2;
let mounted: { key: symbol; rank: number }[] = [];
// The instance whose sonner region holds the live shared toasts.
let host: symbol | undefined;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const activeToaster = () => {
  let best: (typeof mounted)[number] | undefined;
  for (const entry of mounted) if (!best || entry.rank > best.rank) best = entry;
  return best?.key;
};
const noToaster = () => undefined;

const Toaster = ({ fallback = false, ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  const [key] = useState(() => Symbol("toaster"));
  const shared = props.id === undefined;
  const rank = rankOf(fallback);
  useEffect(() => {
    if (!shared) return;
    mounted = [...mounted, { key, rank }];
    notify();
    return () => {
      mounted = mounted.filter((entry) => entry.key !== key);
      if (mounted.length === 0) host = undefined;
      notify();
    };
  }, [key, rank, shared]);
  const active = useSyncExternalStore(subscribe, activeToaster, noToaster);
  const hosting = shared && active === key;
  // Sonner keeps its toasts in the region's own state, so a region taking over starts empty.
  // Re-send the toasts still live in the previous one, with their actions and dismiss
  // callbacks (an Undo window restarts), so a hand-over never drops a pending Undo or commit.
  // This runs after the child region has subscribed.
  useEffect(() => {
    if (!hosting) return;
    const previous = host;
    host = key;
    if (previous !== undefined && previous !== key) replayLiveToasts();
  }, [hosting, key]);
  if (shared && !hosting) return null;

  return (
    <Sonner
      duration={5000}
      position="bottom-center"
      closeButton
      theme={theme as NonNullable<ToasterProps["theme"]>}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon aria-hidden="true" strokeWidth={1.75} className="size-4" />,
        info: <InfoIcon aria-hidden="true" strokeWidth={1.75} className="size-4" />,
        warning: <TriangleAlertIcon aria-hidden="true" strokeWidth={1.75} className="size-4" />,
        error: <OctagonXIcon aria-hidden="true" strokeWidth={1.75} className="size-4" />,
        loading: (
          <Loader2Icon aria-hidden="true" strokeWidth={1.75} className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      {...props}
      toastOptions={{
        ...props.toastOptions,
        classNames: {
          // Sonner's own dark-theme button colours fail AA contrast on the popover surface.
          actionButton: "bg-primary! text-primary-foreground!",
          cancelButton: "bg-secondary! text-secondary-foreground!",
          ...props.toastOptions?.classNames,
        },
      }}
    />
  );
};

export { Toaster };
