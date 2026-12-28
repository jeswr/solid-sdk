// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra

// First, so that every component's own styles come after these and win. Next may put a component's
// styles in one file with others, and that file loads where the first of them is imported.
import "./globals.css";
import { INSTALL_PROMPT_BOOT_SCRIPT } from "@jeswr/suite-sdk/pwa-boot";
import { onest, sourceCode, sourceSerif } from "@jeswr/suite-ui/fonts";
import { oklchToHex, tokens } from "@jeswr/suite-ui/tokens";
import type { Metadata, Viewport } from "next";
import { NativeStartupGate } from "@/components/native-startup-gate";
import { SkipLink } from "@/shell/i18n";
import { suiteEnv } from "@/shell/lib/env";
import { APP_VISIT_BOOT_SCRIPT, FIRST_VISIT_BOOT_SCRIPT } from "@/shell/lib/first-visit-boot";
import { LOCALE_BOOT_SCRIPT } from "@/shell/lib/locale-boot";
import { Providers } from "./providers";
import "@/shell/phone/phone.css";

const background = tokens.find((token) => token.name === "--background");
if (!background) throw new Error("suite-ui tokens lack --background");
const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
export const viewport: Viewport = {
  // The phone app draws under the system bars; shell/phone/phone.css adds the insets.
  ...(native ? { viewportFit: "cover" as const } : {}),
  colorScheme: "light dark",
  themeColor: [
    // Hex: older browsers drop an oklch() theme-color.
    {
      media: "(prefers-color-scheme: light)",
      color: oklchToHex(background.light),
    },
    {
      media: "(prefers-color-scheme: dark)",
      color: oklchToHex(background.dark),
    },
  ],
};
export const metadata: Metadata = {
  title: "Solid Suite",
  applicationName: "Solid Suite",
  appleWebApp: { capable: true, title: "Solid Suite", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};
/** Sets lang/dir before hydration; the native build hashes this inline script into its CSP. */
// biome-ignore lint/style/useNamingConvention: React's raw-HTML prop shape.
const LOCALE_BOOT = { __html: LOCALE_BOOT_SCRIPT };
/**
 * Holds a `beforeinstallprompt` that fires before hydration for the providers' install-prompt
 * store. Web only: the native app is installed already and never receives the event.
 */
// biome-ignore lint/style/useNamingConvention: React's raw-HTML prop shape.
const INSTALL_PROMPT_BOOT = { __html: INSTALL_PROMPT_BOOT_SCRIPT };
/** Web only: the phone app opens on its own start screen. */
// biome-ignore lint/style/useNamingConvention: React's raw-HTML prop shape.
const FIRST_VISIT_BOOT = { __html: `${FIRST_VISIT_BOOT_SCRIPT};${APP_VISIT_BOOT_SCRIPT}` };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  const app = (
    <Providers environment={suiteEnv()}>
      <SkipLink />
      {children}
    </Providers>
  );
  return (
    <html
      lang="en"
      dir="ltr"
      className={`${onest.variable} ${sourceSerif.variable} ${sourceCode.variable}`}
      suppressHydrationWarning
      data-density="comfortable"
      data-theme="system"
      data-phone={native ? "" : undefined}
    >
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a constant script from suite-i18n, no user input. */}
        <script dangerouslySetInnerHTML={LOCALE_BOOT} />
        {native ? null : (
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a constant script, no user input.
          <script dangerouslySetInnerHTML={FIRST_VISIT_BOOT} />
        )}
        {native ? null : (
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a constant script from suite-sdk, no user input.
          <script dangerouslySetInnerHTML={INSTALL_PROMPT_BOOT} />
        )}
      </head>
      <body>
        {native ? (
          // No provider (and so no session restore or pod-auth) runs before the startup check.
          <NativeStartupGate>{app}</NativeStartupGate>
        ) : (
          app
        )}
      </body>
    </html>
  );
}
