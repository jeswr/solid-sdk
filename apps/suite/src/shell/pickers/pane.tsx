// AUTHORED-BY Claude Opus 5.6
"use client";
/** What Drive's and Photos' pages in the picker share. */
import { useT } from "@jeswr/suite-i18n/react";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import type { Choice } from "./choices";
import styles from "./picker.module.css";

export interface PaneProps {
  readonly query: string;
  readonly accept: string;
  readonly multiple: boolean;
  readonly limit: number;
  readonly offline: boolean;
  readonly chosen: ReadonlyMap<string, Choice>;
  readonly choose: (choice: Choice) => void;
}

/** Items drawn at first, and again for each "Show more". */
export const PAGE = 60;

/** A list read once for each `source`, and again on `retry`. Nothing is read without a source. */
export function useLoad<T>(source: object | undefined, load: () => Promise<T>) {
  const latest = useRef(load);
  latest.current = load;
  const [state, setState] = useState<{ source: object; value?: T; failed: boolean }>();
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt reads the list again
  useEffect(() => {
    if (!source) return;
    let live = true;
    latest.current().then(
      (value) => live && setState({ source, value, failed: false }),
      () => live && setState({ source, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [source, attempt]);
  const current = state?.source === source ? state : undefined;
  return {
    value: current?.value,
    failed: current?.failed ?? false,
    retry: () => {
      setState(undefined);
      setAttempt((value) => value + 1);
    },
  };
}

export function Waiting() {
  const t = useT();
  return <LoadingSkeleton label={t("common.loading")} count={4} />;
}

export function Failed({
  place,
  offline,
  retry,
}: {
  place: string;
  offline: boolean;
  retry: () => void;
}) {
  const t = useT();
  return (
    <div className={styles.notice} role="alert">
      <p>{offline ? t("picker.offline") : t("picker.unreadable", { place })}</p>
      <Button type="button" variant="outline" onClick={retry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

export function Notice({ children }: { children: string }) {
  return (
    <p className={styles.notice} role="status">
      {children}
    </p>
  );
}
