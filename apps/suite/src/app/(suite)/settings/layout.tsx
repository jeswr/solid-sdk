// AUTHORED-BY Codex GPT-6.1-Sol
import type { Metadata } from "next";
import { SettingsLayout } from "@/shell/settings/settings-layout";
export const metadata: Metadata = { title: "Settings · Solid Suite" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <SettingsLayout>{children}</SettingsLayout>;
}
