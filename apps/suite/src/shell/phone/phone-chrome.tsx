// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Fits the bundled app to the phone around it: the system bars follow the app's theme, the back
 * button (on iPhone, a swipe from the edge) closes what is open, the tab bar makes room for the keyboard, and a link or shortcut
 * into the running app moves it without a reload.
 */
import { isNativeApp, platform } from "@jeswr/suite-native";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";
import { leaveByBack } from "@/shell/lib/leave-warning";
import { useAccounts } from "@/shell/session/accounts-provider";
import { startPageFor } from "@/shell/settings/start-page";
import { useShellNavigate } from "@/shell/shell-link";
import { backStep, closeTopLayer, topLayer } from "./back";
import { watchEdgeSwipe } from "./edge-swipe";
import { trackKeyboard } from "./keyboard";
import { LeaveDialog } from "./leave-dialog";

declare global {
  interface Window {
    /**
     * The native shell calls this for a link or shortcut that arrives while the app is open. It
     * has already checked the path; only a page path of this app is taken here all the same.
     */
    suiteOpenPath?: ((path: string) => boolean) | undefined;
  }
}

let loading: Promise<typeof import("@jeswr/suite-native/capacitor")> | undefined;
/** Loaded once, and never by the web suite. */
function bindings() {
  loading ??= import("@jeswr/suite-native/capacitor");
  return loading;
}

const PAGE_PATH = /^\/(?![/\\])/;

export function PhoneChrome() {
  const { resolvedTheme } = useTheme();
  const pathname = usePathname();
  const navigate = useShellNavigate();
  const { active } = useAccounts();
  const latest = useRef({ pathname, navigate, accountId: active?.id });
  latest.current = { pathname, navigate, accountId: active?.id };

  useEffect(() => {
    if (!isNativeApp() || !resolvedTheme) return;
    void bindings()
      .then(({ systemBarsPlugin }) =>
        systemBarsPlugin.setStyle({ style: resolvedTheme === "dark" ? "DARK" : "LIGHT" }),
      )
      .catch(() => {
        /* The bars keep following the system theme. */
      });
  }, [resolvedTheme]);

  // On a computer a window made shorter while typing would look like a keyboard.
  useEffect(
    () =>
      isNativeApp() || window.matchMedia("(pointer: coarse)").matches ? trackKeyboard() : undefined,
    [],
  );

  /** With nothing open: goes back, or to the start page, or calls `leave` from the first page. */
  const goBack = useRef((canGoBack: boolean, leave: () => void) => {
    const { pathname, navigate, accountId } = latest.current;
    const startPage = startPageFor(accountId);
    const step = backStep({ pathname, startPage, canGoBack, signedIn: !!accountId });
    if (step === "leave") leave();
    else if (step === "back") leaveByBack();
    else navigate(startPage);
  }).current;

  useEffect(() => {
    if (platform() !== "ios") return;
    // Only the Home indicator leaves an iPhone app.
    return watchEdgeSwipe(() => {
      // The history's length also counts the pages that going back has left ahead.
      const canGoBack = window.navigation?.canGoBack ?? window.history.length > 1;
      return closeTopLayer() ?? goBack(canGoBack, () => {});
    });
  }, [goBack]);

  useEffect(() => {
    if (platform() !== "android") return;
    let live = true;
    let stop: (() => Promise<void>) | undefined;
    void bindings()
      .then(async ({ appPlugin }) => {
        const listener = await appPlugin.addListener("backButton", ({ canGoBack }) => {
          if (!live) return;
          const leave = () => void appPlugin.minimizeApp().catch(() => undefined);
          const layer = closeTopLayer();
          if (layer) {
            // A question that Escape cannot dismiss would swallow every press: leave instead.
            setTimeout(() => topLayer() === layer && leave(), 400);
            return;
          }
          goBack(canGoBack, leave);
        });
        stop = () => listener.remove();
        if (!live) await stop();
      })
      .catch(() => {
        /* Without a listener the native default still goes back through the history. */
      });
    return () => {
      live = false;
      void stop?.().catch(() => undefined);
    };
  }, [goBack]);

  useEffect(() => {
    if (!isNativeApp()) return;
    window.suiteOpenPath = (path) => {
      if (!PAGE_PATH.test(path)) return false;
      latest.current.navigate(path);
      return true;
    };
    return () => {
      window.suiteOpenPath = undefined;
    };
  }, []);
  return <LeaveDialog />;
}
