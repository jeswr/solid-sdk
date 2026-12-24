// AUTHORED-BY Codex GPT-6.1-Sol
import type { Metadata } from "next";
import { StorageSettings } from "@/shell/settings/storage";
export const metadata: Metadata = { title: "Storage · Settings · Solid Suite" };
export default function Page() {
  return <StorageSettings />;
}
