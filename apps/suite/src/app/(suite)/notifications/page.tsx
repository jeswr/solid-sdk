// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { useState } from "react";
import { PodSessionProvider } from "@/lib/session/pod-session";
import styles from "@/shell/notifications/notifications.module.css";
import { NotificationsTray } from "@/shell/notifications/notifications-tray";
import { SuiteShell } from "@/shell/suite-shell";
import { ShellSyncSheet } from "@/shell/sync/shell-sync-sheet";
export default function Page() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <SuiteShell app="home" heading="content" sidebar={null} pageTitle={t("notifications.title")}>
      <div className={styles.page}>
        <PodSessionProvider>
          <NotificationsTray page onOpenSync={() => setOpen(true)} />
        </PodSessionProvider>
        <ShellSyncSheet open={open} onOpenChange={setOpen} />
      </div>
    </SuiteShell>
  );
}
