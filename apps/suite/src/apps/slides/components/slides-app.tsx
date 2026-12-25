// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Toaster } from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppSessionGuard } from "@/shell/app-frame";
import { turnedAway } from "../lib/access-error";
import { presenterChannel } from "../state/presentation";
import { SlidesProvider } from "../state/slides-context";
import { PresenterWindow } from "./presenter";
import { SlideSessionContext } from "./slide-picture";
import { SlidesWorkspace } from "./slides-workspace";

function Workspace() {
  const state = usePodSessionState();
  if (state.status === "signed-out") return <p role="status">Sign in to open Slides.</p>;
  return (
    <SlidesProvider session={state.status === "ready" ? state.session : null}>
      {(opening) => (
        <SlidesWorkspace
          opening={
            state.status === "error"
              ? {
                  error: turnedAway(state.error) ? "forbidden" : "unreachable",
                  retry: () => location.reload(),
                }
              : opening
          }
        />
      )}
    </SlidesProvider>
  );
}
/**
 * The presenter window only mirrors the presenting window over BroadcastChannel. It never opens
 * the collection: no listing, seeding, autosave, draft recovery or pending deletes run here.
 * The session is only for loading slide images.
 */
function Presenter({ channelId }: { channelId: string }) {
  const state = usePodSessionState();
  return (
    <SlideSessionContext value={state.status === "ready" ? state.session : null}>
      <PresenterWindow channelId={channelId} />
    </SlideSessionContext>
  );
}
function Window() {
  const presenter = presenterChannel(useSearchParams()?.toString() ?? "");
  return presenter ? <Presenter channelId={presenter} /> : <Workspace />;
}
export function SlidesApp() {
  return (
    <AppSessionGuard sidebar={false}>
      <PodSessionProvider>
        <Suspense>
          <Window />
        </Suspense>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
