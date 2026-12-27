// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { AppIcon, Button, IconButton } from "@jeswr/suite-ui";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { useDemoLinks } from "./demo-link";
import { stepsFor, type WalkthroughStep, walkthroughSteps } from "./steps";
import { onPhone, useOptionalWalkthrough, useWalkthrough } from "./walkthrough-provider";

function StepLinks({ step, onFollow }: { step: WalkthroughStep; onFollow?: () => void }) {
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
                {step.destinations.length === 1 ? "Go" : `Go to ${destination.label}`}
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
  return (
    <ul className="walkthrough-tasks">
      {step.tasks.map((task) => (
        <li key={task}>{task}</li>
      ))}
    </ul>
  );
}

function StepCheck({ step }: { step: WalkthroughStep }) {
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
      I have tried {step.title}
    </label>
  );
}

export function WalkthroughPage() {
  const walkthrough = useWalkthrough();
  // Visiting the full guide starts or resumes it without discarding any ticks.
  useEffect(() => {
    if (walkthrough.ready && (!walkthrough.ui.started || walkthrough.ui.dismissed))
      walkthrough.start();
  }, [walkthrough]);
  return (
    <>
      <header className="welcome-hero">
        <p className="welcome-eyebrow">About twenty minutes · Go at your own pace</p>
        <h1>Guided walkthrough</h1>
        <p>
          Try a few everyday things in each app. Tick a step when you have tried it, even if
          something got in the way. Your progress stays in this browser.
        </p>
        <p>
          The Go links open a demo pod if you are signed out. If you are signed in, they use your
          current pod.
        </p>
        <p className="welcome-note">
          The demo pod lives in this browser only. Nothing is shared. You can also use your own pod.
        </p>
        <p aria-live="polite">
          {walkthrough.progress.done.length} of {walkthroughSteps.length} steps tried
        </p>
        <Link href="/welcome">Back to welcome</Link>
      </header>
      <ol className="walkthrough-steps">
        {walkthroughSteps.map((step, index) => (
          <li key={step.id} className="welcome-card" id={`step-${step.id}`}>
            <div className="walkthrough-step-heading">
              {step.destinations[0]?.app && <AppIcon app={step.destinations[0].app} decorative />}
              <h2>
                {index + 1}. {step.title}
              </h2>
            </div>
            <StepTasks step={step} />
            <StepLinks step={step} />
            <StepCheck step={step} />
          </li>
        ))}
      </ol>
    </>
  );
}

export function WalkthroughDock() {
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
      aria-label="Walkthrough guide"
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
          <span>{collapsed ? `Open guide: ${current.title}` : "Collapse guide"}</span>
        </Button>
        <IconButton variant="ghost" label="Dismiss guide" onClick={walkthrough.dismiss}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </div>
      <div id="walkthrough-guide-body" hidden={collapsed}>
        <p className="welcome-eyebrow">
          Guided walkthrough · {walkthrough.progress.done.length}/{walkthroughSteps.length}
        </p>
        <h2>Try now: {current.title}</h2>
        <StepTasks step={current} />
        {/* On a phone the open guide would cover the page it leads to. */}
        <StepLinks
          step={current}
          onFollow={() => {
            if (onPhone()) walkthrough.collapse();
          }}
        />
        <label className="walkthrough-check">
          <input type="checkbox" checked={false} onChange={() => walkthrough.toggle(current.id)} />I
          have tried {current.title}
        </label>
        {next && <p className="welcome-note">Next: {next.title}</p>}
        <Link href="/welcome/walkthrough">All walkthrough steps</Link>
      </div>
    </aside>
  );
}
