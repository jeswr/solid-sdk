// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { AppIcon, type AppSlug, Button } from "@jeswr/suite-ui";
import { HardDrive, LayoutGrid, Lock } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { usePageText } from "@/lib/page-text";
import { useSuiteEnvironment } from "@/shell/environment";
import { useHeadingTitle } from "@/shell/heading-title";
import { safeNext } from "@/shell/lib/next";
import { DemoButton } from "@/shell/public/demo-button";
import { useRegistration } from "@/shell/registration/use-registration";
import { useAccounts } from "@/shell/session/accounts-context";
import { companionApps, welcomeApps } from "./apps";
import { useDemoLinks } from "./demo-link";
import { directory } from "./directory";
import { messages } from "./messages";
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
  { Icon: HardDrive, title: "one", body: "oneBody" },
  { Icon: LayoutGrid, title: "together", body: "togetherBody" },
  { Icon: Lock, title: "share", body: "shareBody" },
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
  useHeadingTitle("Solid Suite", "/welcome");
  const suite = useT();
  const t = usePageText(messages);
  const describe = usePageText(directory);
  const registration = useRegistration();
  const env = useSuiteEnvironment();
  const { active } = useAccounts();
  const demo = env.NEXT_PUBLIC_SUITE_DEMO;
  return (
    <>
      <section className="welcome-hero" aria-labelledby="welcome-title">
        <p className="welcome-eyebrow">{t("preview")}</p>
        <h1 id="welcome-title">{t("title")}</h1>
        <p className="welcome-blurb">{t("intro")}</p>
        <div className="welcome-actions">
          <WithNext>
            {(suffix, next) =>
              active ? (
                <Button asChild>
                  <Link href={safeNext(next ?? null)}>{t("open")}</Link>
                </Button>
              ) : (
                <>
                  <DemoButton next={next ?? null} variant="default" waiting={next === undefined} />
                  {(registration.available || !registration.ready) && (
                    <Button variant={demo ? "outline" : "default"} asChild>
                      <Link href={`/signup${suffix}`}>{t("account")}</Link>
                    </Button>
                  )}
                  <Button variant="outline" asChild>
                    <Link href={`/signin${suffix}`}>{suite("signin.signIn")}</Link>
                  </Button>
                </>
              )
            }
          </WithNext>
        </div>
        {demo && !active && <p className="welcome-note">{t("demo")}</p>}
      </section>
      <section className="welcome-section" aria-labelledby="how-title">
        <h2 id="how-title">{t("how")}</h2>
        <ul className="welcome-how">
          {HOW.map(({ Icon, title, body }) => (
            <li key={title}>
              <Icon aria-hidden="true" size={24} />
              <h3>{t(title)}</h3>
              <p>{t(body)}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="welcome-section" aria-labelledby="apps-title">
        <h2 id="apps-title">{t("apps")}</h2>
        <p>{t(active || !demo ? "pick" : "try")}</p>
        <nav aria-label={t("appNav")}>
          <AppCards apps={firstApps} />
          <details className="welcome-more">
            <summary>{t("more", { count: otherApps.length })}</summary>
            <AppCards apps={otherApps} />
          </details>
        </nav>
      </section>
      <WelcomeVideos />
      <section className="welcome-section welcome-feedback" aria-labelledby="feedback-title">
        <h2 id="feedback-title">{t("feedback")}</h2>
        <p>{t("feedbackBody")}</p>
        <div className="welcome-actions">
          <Button asChild variant="outline">
            <Link href="/welcome/walkthrough">{t("start")}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/feedback">{t("send")}</Link>
          </Button>
        </div>
      </section>
      <section className="welcome-section" aria-labelledby="companion-title">
        <h2 id="companion-title">{t("developers")}</h2>
        <details className="welcome-more">
          <summary>{t("tools", { count: companionApps.length })}</summary>
          <nav className="welcome-app-grid" aria-label={t("companion")}>
            {companionApps.map((app) => (
              <a
                key={app.id}
                href={app.href}
                rel="noopener noreferrer"
                className="welcome-card welcome-app-card"
              >
                <div className="welcome-app-heading">
                  <h3>{app.labelKey ? describe(app.labelKey) : app.name}</h3>
                  <span className="welcome-status">{t(app.statusLabel)}</span>
                </div>
                <p>{describe(app.id)}</p>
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
  const suite = useT();
  const t = usePageText(messages);
  const describe = usePageText(directory);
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
              <h3>{suite(`apps.${app.slug}`)}</h3>
              {app.statusLabel !== "Ready to try" && (
                <span className="welcome-status">{t(app.statusLabel)}</span>
              )}
            </div>
            <p>{describe(app.slug)}</p>
          </Link>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
