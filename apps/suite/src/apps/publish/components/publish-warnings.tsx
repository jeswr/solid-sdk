// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button } from "@jeswr/suite-ui";
import { usePublish } from "../state/publish-context";

/** A save can succeed and still leave something the author needs to find. */
export function PublishWarnings() {
  const { warnings, dismissWarnings } = usePublish();
  if (!warnings.length) return null;
  return (
    <div role="alert" className="pub-notice pub-warnings">
      <div>
        {warnings.map((message) => (
          <p key={message}>{message}</p>
        ))}
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={(event) => {
          const main = event.currentTarget.closest("main");
          (main?.querySelector<HTMLElement>("[data-page-heading][tabindex]") ?? main)?.focus();
          dismissWarnings();
        }}
      >
        Dismiss
      </Button>
    </div>
  );
}
