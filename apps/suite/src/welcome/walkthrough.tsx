// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { AppIcon, Button, IconButton } from "@jeswr/suite-ui";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePageText } from "@/lib/page-text";
import { useRoutePathname } from "@/lib/route-params";
import { useHeadingTitle } from "@/shell/heading-title";
import { useDemoLinks } from "./demo-link";
import { guide } from "./guide";
import { stepsFor, type WalkthroughStep, walkthroughSteps } from "./steps";
import { onPhone, useOptionalWalkthrough, useWalkthrough } from "./walkthrough-provider";

function useStepTitle() {
  const t = usePageText(guide);
  const suite = useT();
  return ({ id }: WalkthroughStep) =>
    id === "photos-music-money" || id === "feedback" || id === "permissions"
      ? t(id)
      : suite(`apps.${id}`);
}

function StepLinks({ step, onFollow }: { step: WalkthroughStep; onFollow?: () => void }) {
  const t = usePageText(guide);
  const suite = useT();
  const { link, error } = useDemoLinks();
  return (
    <>
      <div className="welcome-actions">
        {step.destinations.map((destination) => {
          const go = link(destination.href, Boolean(destination.app));
          return (
            <Button key={destination.href} variant="outline" size="sm" asChild>
              <Link
                {...go}
                onClick={(event) => {
                  onFollow?.();
                  void go.onClick(event);
                }}
              >
                {step.destinations.length === 1 || !destination.app
                  ? t("go")
                  : t("goTo", { app: suite(`apps.${destination.app}`) })}
              </Link>
            </Button>
          );
        })}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function StepTasks({ step }: { step: WalkthroughStep }) {
  const t = usePageText(guide);
  return (
    <ul className="walkthrough-tasks">
      {step.tasks.map((task) => (
        <li key={task}>{t(task)}</li>
      ))}
    </ul>
  );
}

function StepCheck({ step, label }: { step: WalkthroughStep; label: string }) {
  const walkthrough = useWalkthrough();
  const box = useRef<HTMLInputElement>(null);
  const done = walkthrough.progress.done.includes(step.id);
  // Let the browser keep a click immediately. During startup a controlled box can
  // revert to the previous tick until the whole guide renders again. Sync only
  // when progress actually changes, including a saved tick or one from the dock.
  useLayoutEffect(() => {
    if (box.current) box.current.checked = done;
  }, [done]);
  return (
    <label className="walkthrough-check">
      <input
        ref={box}
        type="checkbox"
        defaultChecked={done}
        disabled={!walkthrough.ready}
        onChange={() => walkthrough.toggle(step.id)}
      />
      {label}
    </label>
  );
}

export function WalkthroughPage() {
  useHeadingTitle("Solid Suite", "/welcome/walkthrough");
  const t = usePageText(guide);
  const title = useStepTitle();
  const walkthrough = useWalkthrough();
  // Visiting the full guide starts or resumes it without discarding any ticks.
  useEffect(() => {
    if (walkthrough.ready && (!walkthrough.ui.started || walkthrough.ui.dismissed))
      walkthrough.start();
  }, [walkthrough]);
  return (
    <>
      <header className="welcome-hero">
        <p className="welcome-eyebrow">{t("duration")}</p>
        <h1>{t("title")}</h1>
        <p>{t("intro")}</p>
        <p>{t("links")}</p>
        <p className="welcome-note">{t("demo")}</p>
        <p aria-live="polite">
          {t("count", { done: walkthrough.progress.done.length, total: walkthroughSteps.length })}
        </p>
        <Link href="/welcome">{t("back")}</Link>
      </header>
      <ol className="walkthrough-steps">
        {walkthroughSteps.map((step, index) => (
          <li key={step.id} className="welcome-card" id={`step-${step.id}`}>
            <div className="walkthrough-step-heading">
              {step.destinations[0]?.app && <AppIcon app={step.destinations[0].app} decorative />}
              <h2>
                {index + 1}. {title(step)}
              </h2>
            </div>
            <StepTasks step={step} />
            <StepLinks step={step} />
            <StepCheck step={step} label={t("tried", { title: title(step) })} />
          </li>
        ))}
      </ol>
    </>
  );
}

export function WalkthroughDock() {
  const t = usePageText(guide);
  const title = useStepTitle();
  const walkthrough = useOptionalWalkthrough();
  const pathname = useRoutePathname();
  if (!walkthrough) return null;
  const { current, next } = stepsFor(pathname, walkthrough.progress.done);
  if (!walkthrough.ready || !walkthrough.ui.started || walkthrough.ui.dismissed || !current)
    return null;
  const { collapsed } = walkthrough.ui;
  const Chevron = collapsed ? ChevronUp : ChevronDown;
  return (
    <aside
      className="walkthrough-dock"
      aria-label={t("guide")}
      data-collapsed={collapsed || undefined}
    >
      <div className="walkthrough-dock-heading">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={!collapsed}
          aria-controls="walkthrough-guide-body"
          onClick={walkthrough.collapse}
        >
          <Chevron size={16} aria-hidden="true" />
          <span>{collapsed ? t("open", { title: title(current) }) : t("collapse")}</span>
        </Button>
        <IconButton variant="ghost" label={t("dismiss")} onClick={walkthrough.dismiss}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </div>
      <div id="walkthrough-guide-body" hidden={collapsed}>
        <p className="welcome-eyebrow">
          {t("title")} ·{" "}
          <bdi dir="ltr">
            {walkthrough.progress.done.length}/{walkthroughSteps.length}
          </bdi>
        </p>
        <h2>{t("now", { title: title(current) })}</h2>
        <StepTasks step={current} />
        {/* On a phone the open guide would cover the page it leads to. */}
        <StepLinks
          step={current}
          onFollow={() => {
            if (onPhone()) walkthrough.collapse();
          }}
        />
        <label className="walkthrough-check">
          <input type="checkbox" checked={false} onChange={() => walkthrough.toggle(current.id)} />
          {t("tried", { title: title(current) })}
        </label>
        {next && <p className="welcome-note">{t("next", { title: title(next) })}</p>}
        <Link href="/welcome/walkthrough">{t("all")}</Link>
      </div>
    </aside>
  );
}
