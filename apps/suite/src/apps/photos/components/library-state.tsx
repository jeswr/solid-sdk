// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { usePhotos } from "../state/photos-context";

/** Loading and failure, the same on every page of the library. */
export function LibraryState({ children }: { children: ReactNode }) {
  const state = usePhotos();
  if (state.status === "loading") return <LoadingSkeleton preset="grid" label="Loading photos…" />;
  if (state.status === "error")
    return (
      <ErrorState
        error="unreachable"
        actions={{
          retry: () => {
            void state.refresh();
          },
        }}
      />
    );
  return (
    <>
      {state.warnings > 0 && (
        <div className="pho-warning" role="status">
          {state.warnings === 1 ? "1 item" : `${state.warnings} items`} couldn't be read.{" "}
          <Button variant="ghost" size="sm" onClick={() => void state.refresh()}>
            Retry
          </Button>
        </div>
      )}
      {children}
    </>
  );
}
