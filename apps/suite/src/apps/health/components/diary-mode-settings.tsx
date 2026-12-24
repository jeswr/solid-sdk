// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { TRIGGER_SLUGS, type TriggerSlug } from "@jeswr/solid-health-diary";
import { Button } from "@jeswr/suite-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useDiaryMode } from "../state/diary-mode-context";
import { CoeliacDiagnosis, CoeliacForm } from "./coeliac-diagnosis";

export function DiaryModeSettings() {
  const mode = useDiaryMode();
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams();
  const [adding, setAdding] = useState(false);
  const disabled = mode.loading || mode.saving || mode.readError;
  return (
    <section className="hlt-diary-mode" aria-label="Food intolerance settings">
      <label className="hlt-check">
        <input
          type="checkbox"
          checked={mode.enabled}
          disabled={disabled}
          onChange={(event) => {
            if (mode.visitOnly && !event.target.checked) {
              mode.endVisit();
              const params = new URLSearchParams(query.toString());
              params.delete("mode");
              const search = params.toString();
              router.replace(`${pathname}${search ? `?${search}` : ""}${window.location.hash}`, {
                scroll: false,
              });
              return;
            }
            void mode.save({ ...mode.preferences, enabled: event.target.checked });
          }}
        />
        Track a food intolerance
      </label>
      {mode.enabled && (
        <>
          <label htmlFor="hlt-diary-trigger">What to track</label>
          <select
            id="hlt-diary-trigger"
            value={mode.trigger}
            disabled={disabled}
            onChange={(event) => {
              mode.chooseTrigger(event.target.value as TriggerSlug);
            }}
          >
            {TRIGGER_SLUGS.map((trigger) => (
              <option key={trigger} value={trigger}>
                {trigger.replaceAll("-", " ")}
              </option>
            ))}
          </select>
          {mode.trigger === "gluten" && <CoeliacDiagnosis onAdd={() => setAdding(true)} />}
        </>
      )}
      {mode.visitOnly && (
        <div>
          <p>Food intolerance tracking is on for this visit.</p>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => {
              void mode.save({ enabled: true, trigger: mode.trigger });
            }}
          >
            Keep it on
          </Button>
        </div>
      )}
      {mode.loading && <p role="status">Loading diary settings</p>}
      {mode.error && <p role="alert">{mode.error}</p>}
      {mode.readError &&
        (mode.invalid ? (
          <Button
            variant="outline"
            disabled={mode.loading || mode.saving}
            onClick={() => void mode.reset()}
          >
            Reset diary settings
          </Button>
        ) : (
          <Button variant="outline" disabled={mode.loading} onClick={mode.retry}>
            Retry diary settings
          </Button>
        ))}
      {adding && <CoeliacForm onClose={() => setAdding(false)} />}
    </section>
  );
}
