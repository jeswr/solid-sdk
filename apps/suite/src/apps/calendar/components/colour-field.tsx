// AUTHORED-BY Claude Opus 5.6
"use client";
import { PALETTE } from "../state/view";

/** The colours a calendar can have, as one choice. */
export function ColourField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend>Colour</legend>
      <div className="cal-colour-options">
        {PALETTE.map((colour, index) => (
          <label key={colour} title={`Colour ${index + 1}`}>
            <input
              type="radio"
              name="calendar-colour"
              aria-label={`Colour ${index + 1}`}
              checked={colour === value}
              onChange={() => onChange(colour)}
            />
            <span className="cal-swatch" style={{ backgroundColor: colour }} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
