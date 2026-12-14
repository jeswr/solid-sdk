// AUTHORED-BY Claude Opus 5.5
import { notFound } from "next/navigation";
import { decodeRef } from "@/lib/refs";

export const metadata = { title: "Version history · Docs · Solid Suite" };

// Staging sets this literal to false; the web target retains on-demand routes.
export const dynamicParams = true;
export function generateStaticParams() {
  return process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? [{ ref: "__" }] : [];
}

/** DocsWorkspace (the docs layout) renders the page; this route only rejects a malformed ref. */
export default async function DocumentHistoryPage({
  params,
}: {
  params: Promise<{ ref: string }>;
}) {
  if (process.env.NEXT_PUBLIC_SUITE_TARGET !== "native") {
    const { ref } = await params;
    try {
      decodeRef(ref);
    } catch {
      notFound();
    }
  }
  return null;
}
