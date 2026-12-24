// AUTHORED-BY Codex
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DocsShell } from "@/apps/docs/components/docs-shell";
import "@/apps/docs/components/docs.css";

export const metadata: Metadata = { title: "Docs · Solid Suite" };

export default function DocsLayout({ children }: { children: ReactNode }) {
  return <DocsShell>{children}</DocsShell>;
}
