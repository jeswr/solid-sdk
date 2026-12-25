// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { CapabilityProvider } from "@jeswr/suite-ui/sync";
import { ChevronLeft, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { useSuiteEnvironment } from "../environment";
import { LegacyBanner } from "../legacy/banner";
import { accountCapabilities, demoCapabilitiesWith } from "../lib/settings-capabilities";
import { useAccounts } from "../session/accounts-provider";
import { accessRequestsOn } from "../share/requests-on";
import { ShellLink } from "../shell-link";
import { SuiteShell } from "../suite-shell";
import { AutosaveStatus } from "./preferences";
import { settingsPages } from "./sections";

export function SettingsLayout({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = useRoutePathname();
  const { active } = useAccounts();
  const env = useSuiteEnvironment();
  const index = pathname === "/settings";
  const page = settingsPages.find(({ href }) => pathname === href)?.label;
  return (
    <CapabilityProvider
      capabilities={
        active?.kind === "demo"
          ? demoCapabilitiesWith({ accessRequests: accessRequestsOn({}), ...env.SUITE_TEST_CAPS })
          : { ...accountCapabilities, accessRequests: accessRequestsOn({}) }
      }
    >
      <SuiteShell
        app="home"
        pageTitle={t(page ?? "settings.title")}
        sidebar={{
          label: t("settings.sections"),
          brand: (
            <>
              <Settings size={24} className="settings-brand" aria-hidden="true" />
              {t("settings.title")}
            </>
          ),
          sections: [
            {
              id: "settings",
              label: t("settings.title"),
              items: settingsPages.map(({ id, label, href }) => ({
                id,
                label: t(label),
                href,
                current: pathname === href,
              })),
            },
          ],
        }}
      >
        <div className="settings-content">
          {/* Below 1024px the sidebar is a drawer, so the page itself says there is more. */}
          {index ? null : (
            <ShellLink href="/settings" className="settings-all">
              <ChevronLeft size={18} className="suite-rtl-mirror" aria-hidden="true" />
              All settings
            </ShellLink>
          )}
          <LegacyBanner />
          {children}
          <AutosaveStatus />
        </div>
      </SuiteShell>
    </CapabilityProvider>
  );
}
