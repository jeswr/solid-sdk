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

export { toast, toastDurations } from "./toast.js";

export interface ToasterProps extends SonnerProps {
  /**
   * Render only while no other unnamed `Toaster` without `fallback` is mounted. The shell
   * mounts a fallback region so routes without their own still show toasts.
   */
  fallback?: boolean;
}

// Every unnamed Toaster renders every `toast()`, so two mounted at once show each toast twice
// and add two "Notifications" landmarks with the same label. Only one renders: the first
// mounted non-fallback instance, else the first mounted fallback. A Toaster with an `id`
// receives only toasts sent to that id, so it is independent.
let mounted: { key: symbol; fallback: boolean }[] = [];
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const activeToaster = () => (mounted.find((entry) => !entry.fallback) ?? mounted[0])?.key;
const noToaster = () => undefined;

const Toaster = ({ fallback = false, ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  const [key] = useState(() => Symbol("toaster"));
  const shared = props.id === undefined;
  useEffect(() => {
    if (!shared) return;
    mounted = [...mounted, { key, fallback }];
    notify();
    return () => {
      mounted = mounted.filter((entry) => entry.key !== key);
      notify();
    };
  }, [key, fallback, shared]);
  const active = useSyncExternalStore(subscribe, activeToaster, noToaster);
  if (shared && active !== key) return null;

  return (
    <Sonner
      duration={5000}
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
