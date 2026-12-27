// AUTHORED-BY Codex GPT-6
"use client";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { NotesWriter } from "./notes-context";

function Writer({ done }: { done(): void }) {
  const state = usePodSessionState();
  if (state.status !== "ready") return null;
  return <NotesWriter session={state.session} done={done} />;
}

export function BackgroundNotes({ done }: { done(): void }) {
  return (
    <PodSessionProvider>
      <Writer done={done} />
    </PodSessionProvider>
  );
}
