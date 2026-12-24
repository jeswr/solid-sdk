// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@jeswr/suite-ui";
import { FileText, Plug, Upload, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { GET_STARTED_PREFIX } from "../state/get-started";

const STEPS = [
  {
    href: "/docs/new",
    Icon: FileText,
    title: "Make a document",
    body: "Write something in Docs.",
  },
  {
    href: "/drive/my?create=upload",
    Icon: Upload,
    title: "Upload a file",
    body: "Keep files and photos in Drive.",
  },
  {
    href: "/connect",
    Icon: Plug,
    title: "Connect a service",
    body: "Bring in data from services you already use.",
  },
];

/** The first things to do, while the pod holds nothing of the person's own. */
export function GetStarted({ account }: { account: { webId: string; storageUrl: string } }) {
  const key = `${GET_STARTED_PREFIX}${account.webId}\u0000${account.storageUrl}`;
  // Shown after the browser says it wasn't dismissed, so it never flashes up again.
  const [shown, setShown] = useState<string>();
  useEffect(() => {
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      /* Browser storage may be blocked. */
    }
    setShown(key);
  }, [key]);
  if (shown !== key) return null;
  const dismiss = () => {
    setShown(undefined);
    try {
      localStorage.setItem(key, "dismissed");
    } catch {
      /* Dismissed for this visit only. */
    }
    // The button that held focus is gone.
    document.querySelector<HTMLElement>("#main-content")?.focus();
  };
  return (
    <section className="hm-today-card hm-get-started" aria-labelledby="hm-get-started">
      <div className="hm-section-heading">
        <h2 id="hm-get-started">Get started</h2>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Dismiss Get started"
                onClick={dismiss}
              >
                <X aria-hidden="true" size={18} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Dismiss</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      <p className="hm-muted">Your pod is empty. Here are some things to put in it.</p>
      <ul>
        {STEPS.map(({ href, Icon, title, body }) => (
          <li key={href}>
            <Icon aria-hidden="true" size={20} />
            <span className="hm-today-what">
              <Link href={href}>{title}</Link>
              <span className="hm-muted">{body}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
