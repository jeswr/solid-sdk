// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { AppIcon, Button } from "@jeswr/suite-ui";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { START_PAGE, START_PAGE_NAME } from "@/shell/lib/next";

const START = { name: START_PAGE_NAME, basePath: START_PAGE };

/** The app a broken link was for, or the start page. */
function useWayBack() {
  const pathname = usePathname();
  const [back, setBack] = useState(START);
  useEffect(() => {
    let live = true;
    // Every page carries this one's code, so the list of apps is fetched only when it shows.
    import("@/shell/lib/registry").then(
      ({ appForPath }) => live && setBack(appForPath(pathname) ?? START),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [pathname]);
  return back;
}

export function NotFoundPage() {
  const back = useWayBack();
  return (
    <main id="main-content" className="shell-error-page">
      <AppIcon app="home" size={48} decorative />
      <h1>We couldn't find that page</h1>
      <div className="shell-error-actions">
        <Button asChild>
          <a href={back.basePath}>Go to {back.name}</a>
        </Button>
        <Button asChild variant="outline">
          <a href="/search">Search</a>
        </Button>
      </div>
    </main>
  );
}
