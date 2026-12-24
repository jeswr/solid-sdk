// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { AppIcon, type AppSlug, Button } from "@jeswr/suite-ui";
import { HardDrive, LayoutGrid, Lock } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { type ReactNode, Suspense } from "react";
import { useSuiteEnvironment } from "@/shell/environment";

import { safeNext } from "@/shell/lib/next";
import { DemoButton } from "@/shell/public/demo-button";
import { useRegistration } from "@/shell/registration/use-registration";
import { useAccounts } from "@/shell/session/accounts-context";
import { companionApps, welcomeApps } from "./apps";
import { useDemoLinks } from "./demo-link";
import { WelcomeVideos } from "./videos";

/** What most people look for first; every other app is one press away. */
const FIRST: readonly AppSlug[] = [
  "docs",
  "drive",
  "photos",
  "calendar",
  "tasks",
  "notes",
  "contacts",
  "mail",
  "sheets",
];
const firstApps = FIRST.flatMap((slug) => welcomeApps.filter((app) => app.slug === slug));
const otherApps = welcomeApps.filter((app) => !FIRST.includes(app.slug));

const HOW = [
  {
    Icon: HardDrive,
    title: "One place for your things",
    body: "Everything you make is saved in your pod: a space online that belongs to you, not to the apps.",
  },
  {
    Icon: LayoutGrid,
    title: "Every app works with it",
    body: "Add a contact once and Mail knows them too. Nothing to copy from one app to the next.",
  },
  {
    Icon: Lock,
    title: "You decide who sees it",
    body: "What you make is private until you share it, and you can stop sharing whenever you like.",
  },
] as const;

/** What depends on where the visitor was going, which only the browser knows. */
type Part = (suffix: string, next?: string | null) => ReactNode;

/** Without `next` in the page the server sends; the rest of the page never waits for it. */
function WithNext({ children }: { children: Part }) {
  return (
    <Suspense fallback={children("")}>
      <NextKnown>{children}</NextKnown>
    </Suspense>
  );
}

function NextKnown({ children }: { children: Part }) {
  const next = useSearchParams().get("next");
  return children(next ? `?next=${encodeURIComponent(safeNext(next))}` : "", next);
}

export function WelcomePage() {
  const registration = useRegistration();
  const env = useSuiteEnvironment();
  const { active } = useAccounts();
  const demo = env.NEXT_PUBLIC_SUITE_DEMO;
  return (
    <>
      <section className="welcome-hero" aria-labelledby="welcome-title">
        <p className="welcome-eyebrow">Solid Suite · Early preview</p>
        <h1 id="welcome-title">Everyday apps that keep your data yours</h1>
        <p className="welcome-blurb">
          Documents, photos, calendar, tasks and more. They all save to your own pod, a private
          space online that you control.
        </p>
        <div className="welcome-actions">
          <WithNext>
            {(suffix, next) =>
              active ? (
                <Button asChild>
                  <Link href={safeNext(next ?? null)}>Open the suite</Link>
                </Button>
              ) : (
                <>
                  <DemoButton next={next ?? null} variant="default" waiting={next === undefined} />
                  {(registration.available || !registration.ready) && (
                    <Button variant={demo ? "outline" : "default"} asChild>
                      <Link href={`/signup${suffix}`}>Create account</Link>
                    </Button>
                  )}
                  <Button variant="outline" asChild>
                    <Link href={`/signin${suffix}`}>Sign in</Link>
                  </Button>
                </>
              )
            }
          </WithNext>
        </div>
        {demo && !active && (
          <p className="welcome-note">
            The demo opens at once, filled with example data, and needs no account. It lives in this
            browser only, and nothing in it is shared.
          </p>
        )}
      </section>
      <section className="welcome-section" aria-labelledby="how-title">
        <h2 id="how-title">How it works</h2>
        <ul className="welcome-how">
          {HOW.map(({ Icon, title, body }) => (
            <li key={title}>
              <Icon aria-hidden="true" size={24} />
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="welcome-section" aria-labelledby="apps-title">
        <h2 id="apps-title">The apps</h2>
        <p>
          {active || !demo
            ? "Pick an app to open it."
            : "Pick an app to try it with example data. You don't need an account."}
        </p>
        <nav aria-label="Suite apps">
          <AppCards apps={firstApps} />
          <details className="welcome-more">
            <summary>{otherApps.length} more apps</summary>
            <AppCards apps={otherApps} />
          </details>
        </nav>
      </section>
      <WelcomeVideos />
      <section className="welcome-section welcome-feedback" aria-labelledby="feedback-title">
        <h2 id="feedback-title">Help us make it better</h2>
        <p>
          This is an early preview, and we'd like to know what works and what gets in the way. The
          guided walkthrough suggests a few things to try in about twenty minutes. You can give
          feedback at any time, by typing or talking, from the account menu in every app.
        </p>
        <div className="welcome-actions">
          <Button asChild variant="outline">
            <Link href="/welcome/walkthrough">Start the guided walkthrough</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/feedback">Give feedback</Link>
          </Button>
        </div>
      </section>
      <section className="welcome-section" aria-labelledby="companion-title">
        <h2 id="companion-title">For developers and the curious</h2>
        <details className="welcome-more">
          <summary>{companionApps.length} standalone apps and tools</summary>
          <nav className="welcome-app-grid" aria-label="Companion apps">
            {companionApps.map((app) => (
              <a
                key={app.id}
                href={app.href}
                rel="noopener noreferrer"
                className="welcome-card welcome-app-card"
              >
                <div className="welcome-app-heading">
                  <h3>{app.name}</h3>
                  <span className="welcome-status">{app.statusLabel}</span>
                </div>
                <p>{app.description}</p>
              </a>
            ))}
          </nav>
        </details>
      </section>
    </>
  );
}

/** Signed out, a card opens its app in the demo pod rather than leading to a sign-in page. */
function AppCards({ apps }: { apps: typeof welcomeApps }) {
  const { link, error } = useDemoLinks();
  return (
    <>
      <div className="welcome-app-grid">
        {apps.map((app) => (
          <Link
            key={app.slug}
            {...link(app.basePath)}
            className="welcome-card welcome-app-card"
            data-app={app.slug}
          >
            <div className="welcome-app-heading">
              <AppIcon app={app.slug} decorative />
              <h3>{app.name}</h3>
              {app.statusLabel !== "Ready to try" && (
                <span className="welcome-status">{app.statusLabel}</span>
              )}
            </div>
            <p>{app.description}</p>
          </Link>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
