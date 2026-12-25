// AUTHORED-BY Claude Opus 5.6
"use client";
/** Says how many readings aren't on the page, and why. */
export function UnitNote({ count }: { count: number }) {
  if (!count) return null;
  return (
    <p className="hlt-muted hlt-small" role="status">
      {count === 1
        ? "One reading isn't shown. Another app saved it in a unit that Health can't convert."
        : `${count.toLocaleString()} readings aren't shown. Other apps saved them in units that Health can't convert.`}
    </p>
  );
}
