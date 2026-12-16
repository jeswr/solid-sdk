// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Claude Opus 5.5
/**
 * The EMERGENCY RAIL (DESIGN §4.4, RESEARCH §4). When a breathing-difficulty /
 * anaphylaxis symptom is selected, the app short-circuits straight to emergency
 * guidance — it NEVER says "we'll correlate it" and never frames a
 * potentially-fatal reaction as a data point. These are hard-coded rules, not
 * inferences; they can never be "correlated away".
 *
 * The text is `EMERGENCY_GUIDANCE` from `@jeswr/health-insights`, the copy the
 * suite's Health diary shows too, so the two never drift apart (sst-8taf).
 */
import { EMERGENCY_GUIDANCE } from "@jeswr/health-insights";
import type { ReactNode } from "react";

const EMERGENCY_NUMBER = /^(?:999|112|911)$/;
/** Emergency numbers become `tel:` links; the reaction and the first action are bold. */
const MARKED = /(\b(?:999|112|911)\b|anaphylaxis|adrenaline auto-injector)/;

/** The guidance text with each emergency number as a `tel:` link and its key terms bold. */
function marked(text: string): ReactNode[] {
  return text.split(MARKED).map((part, index) => {
    if (index % 2 === 0) return part;
    return EMERGENCY_NUMBER.test(part) ? (
      <a key={part} href={`tel:${part}`}>
        {part}
      </a>
    ) : (
      <strong key={part}>{part}</strong>
    );
  });
}

export function EmergencyRail() {
  return (
    <aside className="emergency" role="alert" aria-label="Medical emergency guidance">
      <h2 className="emergency__title">{EMERGENCY_GUIDANCE.title}</h2>
      <p>{marked(EMERGENCY_GUIDANCE.intro)}</p>
      <ul className="emergency__actions">
        {EMERGENCY_GUIDANCE.actions.map((action) => (
          <li key={action}>{marked(action)}</li>
        ))}
      </ul>
      <p className="emergency__note">{EMERGENCY_GUIDANCE.note}</p>
    </aside>
  );
}
