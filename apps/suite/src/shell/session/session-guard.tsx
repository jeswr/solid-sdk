// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";
import { useAccounts } from "./accounts-provider";
import { ReauthDialog } from "./reauth-dialog";

export function SessionGuard({ children }: { children: ReactNode }) {
  const { status, active } = useAccounts();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const opened = useRef<string | undefined>(undefined);
  if (status === "ready") opened.current = active?.id;
  useEffect(() => {
    if (status === "signed-out")
      router.replace(`/signin?next=${encodeURIComponent(pathname + (search ? `?${search}` : ""))}`);
  }, [status, pathname, search, router]);
  if (status === "loading" || status === "signed-out")
    return (
      <main id="main-content" className="shell-loading">
        <LoadingSkeleton label="Loading Solid Suite" />
      </main>
    );
  return (
    <>
      <div inert={status === "expired"}>{children}</div>
      {status === "expired" && <ReauthDialog opened={!!active && opened.current === active.id} />}
    </>
  );
}
