// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { START_PAGE, START_PAGE_NAME } from "@/shell/lib/next";
import { problemDetails, reportProblemUrl } from "@/shell/lib/report-problem";
import { appForPath } from "@/shell/registry";
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const route = usePathname();
  const [errorId, setErrorId] = useState<string>();
  const [copied, setCopied] = useState("");
  useEffect(() => {
    const id = crypto.randomUUID();
    setErrorId(id);
    console.error(id, error);
  }, [error]);
  const problem = {
    app: appForPath(route)?.name ?? "Solid Suite",
    route,
    error,
    ...(errorId ? { errorId } : {}),
  };
  return (
    <main id="main-content" className="shell-error-page">
      <h1>Something went wrong</h1>
      <p>
        This page stopped working. What you had already saved is still there, but something you were
        typing just now may be lost.
      </p>
      <div className="shell-error-actions">
        <Button onClick={reset}>Reload</Button>
        <Button asChild variant="outline">
          <a href={START_PAGE}>Go to {START_PAGE_NAME}</a>
        </Button>
      </div>
      <h2>Tell us what happened</h2>
      <div className="shell-error-actions">
        <Button asChild variant="outline">
          <a href="/feedback">Give feedback</a>
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            void navigator.clipboard.writeText(problemDetails(problem)).then(
              () => setCopied("Details copied. Paste them into your feedback."),
              () => setCopied("The details couldn't be copied."),
            )
          }
        >
          Copy details
        </Button>
        <Button asChild variant="link">
          <a href={reportProblemUrl(problem)} target="_blank" rel="noopener noreferrer">
            Report on GitHub (opens GitHub, needs an account)
          </a>
        </Button>
      </div>
      <p role="status">{copied}</p>
    </main>
  );
}
