// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { installPrompt } from "@jeswr/suite-sdk/pwa";
import { BackLayerProvider } from "@jeswr/suite-ui";
import { ThemeProvider, useTheme } from "next-themes";
import { Suspense, useEffect } from "react";
import { NativePreviewCleanup } from "@/components/native-preview-cleanup";
import { NativeShareLaunch } from "@/components/native-share-launch";
import { FeedbackDraftCleanup } from "@/feedback/draft-cleanup";
import { AppDraftCleanup } from "@/lib/session/app-draft-cleanup";
import { accountFixtureProps } from "@/shell/account/test-backends";
import { SuiteEnvironmentContext } from "@/shell/environment";
import { keepFocus } from "@/shell/focus-keeper";
import { SuiteI18nProvider } from "@/shell/i18n";
import { LegacyProvider } from "@/shell/legacy/provider";
import { openSharedLayer } from "@/shell/lib/back-layer";
import type { SuiteEnv } from "@/shell/lib/env";
import { NotificationsProvider } from "@/shell/notifications/provider";
import { trackKeyboard } from "@/shell/phone/keyboard";
import { PhoneChrome } from "@/shell/phone/phone-chrome";
import { NativePushProvider } from "@/shell/push/provider";
import { ShellSearchProvider } from "@/shell/search/search-context";
import { AccountsProvider } from "@/shell/session/accounts-provider";
import { StorageChoiceDialog } from "@/shell/session/storage-choice-dialog";
import { AppearanceEffect, PreferencesProvider } from "@/shell/settings/preferences";
import { OutboxSessionProvider } from "@/shell/sync/outbox-session";
import {
  RememberedPagesAccountGuard,
  ServiceWorkerRegistration,
} from "@/shell/sync/service-worker";
import { UndoProvider } from "@/shell/undo/provider";
import { UnsavedNotices } from "@/shell/unsaved/unsaved-notices";
import { WalkthroughProvider } from "@/welcome/walkthrough-provider";

function ThemeAttribute() {
  const { theme } = useTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme ?? "system";
  }, [theme]);
  return null;
}
export function Providers({
  children,
  environment,
}: {
  children: React.ReactNode;
  environment: SuiteEnv;
}) {
  useEffect(() => installPrompt.start(window), []);
  useEffect(keepFocus, []);
  useEffect(() => {
    // PhoneChrome already tracks the keyboard in the native app.
    if (
      process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" &&
      window.matchMedia("(pointer: coarse)").matches
    )
      return trackKeyboard();
  }, []);
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem enableColorScheme>
      <ThemeAttribute />
      <ServiceWorkerRegistration />
      <BackLayerProvider value={openSharedLayer}>
        <SuiteEnvironmentContext.Provider value={environment}>
          <AccountsProvider {...accountFixtureProps()}>
            <RememberedPagesAccountGuard />
            <FeedbackDraftCleanup />
            <AppDraftCleanup />
            <UnsavedNotices />
            <NativePushProvider>
              <Suspense>
                <NativeShareLaunch />
              </Suspense>
              {process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? (
                <>
                  <NativePreviewCleanup />
                  <PhoneChrome />
                </>
              ) : null}
              <OutboxSessionProvider>
                <PreferencesProvider>
                  <SuiteI18nProvider>
                    <AppearanceEffect />
                    <StorageChoiceDialog />
                    <ShellSearchProvider>
                      <UndoProvider>
                        <NotificationsProvider>
                          <LegacyProvider>
                            <WalkthroughProvider>{children}</WalkthroughProvider>
                          </LegacyProvider>
                        </NotificationsProvider>
                      </UndoProvider>
                    </ShellSearchProvider>
                  </SuiteI18nProvider>
                </PreferencesProvider>
              </OutboxSessionProvider>
            </NativePushProvider>
          </AccountsProvider>
        </SuiteEnvironmentContext.Provider>
      </BackLayerProvider>
    </ThemeProvider>
  );
}
