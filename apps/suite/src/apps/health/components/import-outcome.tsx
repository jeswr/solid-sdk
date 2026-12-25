// AUTHORED-BY Claude Opus 5.6
import { MOST_IN_A_MONTH } from "../lib/data/import";

const many = (count: number) => `${count.toLocaleString()} ${count === 1 ? "reading" : "readings"}`;
/** What an import did with the readings it didn't save, for people who import the same file again. */
export function ImportOutcome({
  known,
  leftOut,
  tooMany,
}: {
  known: number;
  leftOut: number;
  tooMany: number;
}) {
  return (
    <>
      {known > 0 && (
        <p>
          {many(known)} {known === 1 ? "was" : "were"} already in Health.
        </p>
      )}
      {leftOut > 0 && (
        <p>
          {many(leftOut)} left out because you had deleted, corrected or moved{" "}
          {leftOut === 1 ? "it" : "them"}.
        </p>
      )}
      {tooMany > 0 && (
        <p>
          {many(tooMany)} not saved. A month in Health holds up to{" "}
          {MOST_IN_A_MONTH.toLocaleString()} readings.
        </p>
      )}
    </>
  );
}
