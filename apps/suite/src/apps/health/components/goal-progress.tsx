// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import Link from "next/link";

export function Progress({
  value,
  goal,
  label,
  text,
}: {
  value: number;
  goal: number;
  label: string;
  text?: string;
}) {
  const percent = Math.min(100, (value / goal) * 100);
  return (
    <div
      className="hlt-progress"
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent < 100 ? Math.min(99, Math.round(percent)) : 100}
      aria-valuetext={text}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

export function WeeklyExercise({
  seconds,
  goal,
  summary = false,
}: {
  seconds: number;
  goal: number;
  summary?: boolean;
}) {
  const minutes = Math.floor(seconds / 60);
  const text = `${minutes.toLocaleString()} of ${goal.toLocaleString()} min${minutes >= goal ? " · Goal reached" : ""}`;
  return (
    <div className="hlt-weekly-goal">
      <div className="hlt-section-heading">
        <strong>Exercise this week</strong>
        <Link href={summary ? "/health/workouts" : "/health?open=goals"}>
          {summary ? "Workouts" : "Edit goals"}
        </Link>
      </div>
      <Progress value={seconds} goal={60 * goal} label="Weekly exercise goal" text={text} />
      <p className="hlt-small">{text}</p>
    </div>
  );
}
