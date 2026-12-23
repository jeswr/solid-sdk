// AUTHORED-BY Codex GPT-6.1-Sol
import type { ReactNode } from "react";
import { PreloadAppFrame } from "@/shell/preload-app-frame";
import { OfflineProvider } from "@/shell/sync/offline-provider";

export default function SuiteLayout({ children }: { children: ReactNode }) {
  return (
    <OfflineProvider>
      <PreloadAppFrame />
      {children}
    </OfflineProvider>
  );
}
