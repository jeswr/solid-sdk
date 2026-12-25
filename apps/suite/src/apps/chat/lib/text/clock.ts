// AUTHORED-BY Claude Opus 5.6
const parts = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return {
    hours: Math.floor(whole / 3600),
    minutes: Math.floor(whole / 60) % 60,
    left: whole % 60,
  };
};
const two = (value: number) => String(value).padStart(2, "0");

/** A length or a place in a recording: "0:05", "12:30" or "1:02:03". */
export function clock(seconds: number): string {
  const { hours, minutes, left } = parts(seconds);
  return hours ? `${hours}:${two(minutes)}:${two(left)}` : `${minutes}:${two(left)}`;
}

/** The same in words, for a screen reader: "1 minute 5 seconds". */
export function spokenLength(seconds: number): string {
  const { hours, minutes, left } = parts(seconds);
  const words = [
    [hours, "hour"],
    [minutes, "minute"],
    [left, "second"],
  ] as const;
  return (
    words
      .filter(([amount]) => amount)
      .map(([amount, unit]) => `${amount} ${unit}${amount === 1 ? "" : "s"}`)
      .join(" ") || "0 seconds"
  );
}
