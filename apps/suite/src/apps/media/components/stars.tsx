// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useDirection } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";

const STAR = "M12 2.2l3 6.3 6.8.9-5 4.8 1.3 6.9L12 17.7l-6.1 3.4 1.3-6.9-5-4.8 6.8-.9z";
export function ratingText(rating: number): string {
  if (!rating) return "No rating";
  const whole = Math.floor(rating);
  const half = rating > whole;
  if (!whole) return "Half a star";
  return `${whole}${half ? " and a half" : ""} ${whole === 1 && !half ? "star" : "stars"}`;
}
function StarRow({ value }: { value: number }) {
  return [0, 1, 2, 3, 4].map((star) => (
    <svg
      key={star}
      className="suite-rtl-mirror"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path className="media-star-empty" d={STAR} />
      {value > star && (
        <svg width={value >= star + 1 ? 24 : 12} height={24} overflow="hidden" aria-hidden="true">
          <path className="media-star-full" d={STAR} />
        </svg>
      )}
    </svg>
  ));
}
/** A rating to read. */
export function Stars({ rating }: { rating: number }) {
  return (
    <span className="media-stars" role="img" aria-label={ratingText(rating)}>
      <StarRow value={rating} />
    </span>
  );
}
/**
 * A rating to give: tap or drag for whole and half stars, arrow keys for half stars, digits for
 * whole ones. It is saved once the hand or the keys have stopped.
 */
export function StarInput({
  value = 0,
  label,
  disabled = false,
  onChange,
}: {
  value?: number | undefined;
  label: string;
  disabled?: boolean;
  onChange: (rating: number | undefined) => void;
}) {
  const rtl = useDirection() === "rtl";
  const [draft, setDraft] = useState<number>();
  const [hover, setHover] = useState<number>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ draft, value, onChange });
  latest.current = { draft, value, onChange };
  const commit = (next: number | undefined = latest.current.draft) => {
    clearTimeout(timer.current);
    latest.current.draft = undefined;
    setDraft(undefined);
    if (next !== undefined && next !== latest.current.value)
      latest.current.onChange(next || undefined);
  };
  const flush = useRef(commit);
  flush.current = commit;
  // Leaving the page must not lose a rating that is still settling.
  useEffect(() => () => flush.current(), []);
  const shown = draft ?? value;
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (rtl ? box.right - event.clientX : event.clientX - box.left) / box.width;
    return Math.min(5, Math.max(0.5, Math.ceil(share * 10) / 2));
  };
  const step = (next: number) => {
    const bounded = Math.min(5, Math.max(0, next));
    latest.current.draft = bounded;
    setDraft(bounded);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush.current(), 700);
  };
  return (
    <div className="media-star-input">
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={shown}
        aria-valuetext={ratingText(shown)}
        aria-disabled={disabled || undefined}
        className="media-stars"
        onPointerDown={(event) => {
          if (disabled || event.button) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setDraft(at(event));
        }}
        onPointerMove={(event) => {
          if (disabled) return;
          if (event.buttons && draft !== undefined) setDraft(at(event));
          else if (event.pointerType === "mouse") setHover(at(event));
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerCancel={() => setDraft(undefined)}
        onPointerUp={(event) => {
          if (disabled || draft === undefined) return;
          setHover(undefined);
          commit(at(event));
        }}
        onKeyDown={(event) => {
          if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
          const next =
            event.key === (rtl ? "ArrowLeft" : "ArrowRight") || event.key === "ArrowUp"
              ? shown + 0.5
              : event.key === (rtl ? "ArrowRight" : "ArrowLeft") || event.key === "ArrowDown"
                ? shown - 0.5
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? 5
                    : /^[0-5]$/.test(event.key)
                      ? Number(event.key)
                      : undefined;
          if (next === undefined) return;
          event.preventDefault();
          step(next);
        }}
        onBlur={() => commit()}
      >
        <StarRow value={hover ?? shown} />
      </div>
      <span className="media-star-value" aria-hidden="true">
        {shown ? shown.toFixed(shown % 1 ? 1 : 0) : ""}
      </span>
      {shown > 0 && !disabled && (
        <button type="button" className="media-star-clear" onClick={() => commit(0)}>
          <X size={16} aria-hidden="true" />
          <span className="sr-only">Clear rating</span>
        </button>
      )}
    </div>
  );
}
