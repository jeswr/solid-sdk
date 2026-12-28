// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import type { ReactNode } from "react";
import { MusicPlayback } from "@/apps/music/playback/music-playback";
import { PreloadAppFrame } from "@/shell/preload-app-frame";
import { EditSessionProvider } from "@/shell/sync/edit-session";
import { NotesChanges } from "@/shell/sync/notes-changes";
import { OfflineProvider } from "@/shell/sync/offline-provider";

export default function SuiteLayout({ children }: { children: ReactNode }) {
  return (
    <EditSessionProvider>
      <OfflineProvider>
        <PreloadAppFrame />
        <NotesChanges />
        <MusicPlayback>{children}</MusicPlayback>
      </OfflineProvider>
    </EditSessionProvider>
  );
}
