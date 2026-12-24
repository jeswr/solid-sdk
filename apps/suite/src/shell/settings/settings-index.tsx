// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ShellLink } from "../shell-link";
import { settingsPages } from "./sections";

/**
 * /settings: the list of sections on a phone or narrow window. A wide window always has the list
 * beside the page, so there it goes straight to Account, as it does when the window is widened.
 */
export function SettingsIndex() {
  const t = useT();
  const router = useRouter();
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1024px)");
    const open = () => {
      if (wide.matches) router.replace("/settings/account");
    };
    open();
    wide.addEventListener("change", open);
    return () => wide.removeEventListener("change", open);
  }, [router]);
  return (
    <nav className="settings-index" aria-label={t("settings.sections")}>
      <ul>
        {settingsPages.map(({ id, label, href }) => (
          <li key={id} className={id === "shortcuts" ? "shell-for-keyboards" : undefined}>
            <ShellLink href={href}>
              {t(label)}
              <ChevronRight size={18} className="suite-rtl-mirror" aria-hidden="true" />
            </ShellLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
