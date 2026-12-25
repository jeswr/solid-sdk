// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { AppIcon, Button } from "@jeswr/suite-ui";
import { START_PAGE, START_PAGE_NAME } from "@/shell/lib/next";
export function NotFoundPage() {
  return (
    <main id="main-content" className="shell-error-page">
      <AppIcon app="home" size={48} decorative />
      <h1>We couldn't find that page</h1>
      <div className="shell-error-actions">
        <Button asChild>
          <a href={START_PAGE}>Go to {START_PAGE_NAME}</a>
        </Button>
        <Button asChild variant="outline">
          <a href="/search">Search</a>
        </Button>
      </div>
    </main>
  );
}
