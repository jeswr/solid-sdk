// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";

/**
 * What can be done with an unfinished entry. Discarding asks first, and "Keep draft" takes the
 * place and the focus of "Discard", so pressing twice by accident never loses the words.
 */
export function DraftActions({
  resumeLabel,
  resume,
  discard,
}: {
  resumeLabel: string;
  resume: () => void;
  discard: () => void;
}) {
  const [asking, setAsking] = useState<boolean>();
  const second = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking !== undefined) second.current?.focus();
  }, [asking]);
  return asking ? (
    <div key="asking" className="jn-step">
      <Button variant="destructive" onClick={discard}>
        Discard for good
      </Button>
      <Button ref={second} variant="outline" onClick={() => setAsking(false)}>
        Keep draft
      </Button>
    </div>
  ) : (
    <div key="offer" className="jn-step">
      <Button onClick={resume}>{resumeLabel}</Button>
      <Button ref={second} variant="ghost" onClick={() => setAsking(true)}>
        Discard
      </Button>
    </div>
  );
}
