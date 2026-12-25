// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { usePhotos } from "../state/photos-context";

/** Loading and failure, the same on every page of the library. */
export function LibraryState({
  children,
  parts = false,
}: {
  children: ReactNode;
  /** This page is worth showing while a large library is still being read. */
  parts?: boolean;
}) {
  const state = usePhotos();
  if (state.status === "loading") {
    const { reading } = state;
    const progress =
      reading &&
      `Reading your library: ${reading.read.toLocaleString()} of ${reading.total.toLocaleString()}`;
    if (!progress || !parts)
      return <LoadingSkeleton preset="grid" label={progress ?? "Loading photos…"} />;
    return (
      <>
        <div className="pho-reading">
          <span>{progress}</span>
          <progress value={reading.read} max={reading.total} aria-label="Reading your library" />
        </div>
        {children}
      </>
    );
  }
  if (state.status === "error")
    return (
      <ErrorState
        error={state.failure}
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
