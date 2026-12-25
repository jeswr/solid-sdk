// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The signed-in app chrome (adopts `@jeswr/app-shell`): a header with the app
 * name, primary nav, theme toggle, feedback button, and the account menu (sign
 * out). Above the page it shows the offline / pending-writes banner, so writes queued
 * offline stay visible now that there is no home screen (sst-8taf). Wraps the page content in `<main>`. Rendered only in the authed branch of
 * the SessionProvider, so the account menu always has a session.
 */
import { AccountMenu, FeedbackButton, ThemeToggle } from "@jeswr/app-shell";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useSession } from "@/lib/session/context";
import { usePendingWrites } from "@/lib/session/use-pending-writes";
import { suiteDiaryUrl } from "@/lib/suite-url";
import { OfflineBanner } from "./offline-banner";

const NAV_ITEMS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/log", label: "Log food" },
  { href: "/symptoms", label: "Symptoms" },
  { href: "/insights", label: "Insights" },
  { href: "/plan", label: "Plan" },
  { href: "/protocols", label: "Challenges" },
  { href: "/genetics", label: "Genetics" },
  { href: "/knowledge/research", label: "Research" },
  { href: "/community", label: "Community" },
];

/** Is `href` the current page? Exact for "/", prefix for nested routes. */
function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppChrome({ children }: { children: ReactNode }) {
  const { webId, logout, reconcile } = useSession();
  const pathname = usePathname();
  const pendingWrites = usePendingWrites(pathname);
  // The root page is on its way to the suite: no navigation to flash past.
  if (pathname === "/") return <main className="app__main">{children}</main>;
  return (
    <div className="app">
      <header className="app__header">
        <a href={suiteDiaryUrl()} className="app__brand" rel="noopener noreferrer">
          Open in Health
        </a>
        <nav className="app__nav" aria-label="Primary">
          <a href={suiteDiaryUrl()} rel="noopener noreferrer">
            Open in Health
          </a>
          {NAV_ITEMS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(pathname, href) ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="app__actions">
          <ThemeToggle />
          <FeedbackButton repo="jeswr/coeliac-app" appName="Coeliac Diary" webId={webId} />
          <AccountMenu webId={webId} onSignOut={() => void logout()} />
        </div>
      </header>
      <OfflineBanner pendingWrites={pendingWrites} onRetry={reconcile} />
      <main className="app__main">{children}</main>
      <footer className="app__footer">
        <p>
          Decision support, not diagnosis. This app never diagnoses a disease — see a doctor. Your
          diary lives in your own Solid pod.
        </p>
      </footer>
    </div>
  );
}
