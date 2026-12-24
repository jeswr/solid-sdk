// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Ruler } from "lucide-react";
import { useId, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { loadUnits } from "../lib/data/unit-settings";
import {
  localeUnits,
  UNIT_OPTIONS,
  UNIT_SETTINGS,
  type UnitSetting,
  type Units,
} from "../lib/display-units";
import { useHealth } from "../state/health-context";
import { useSaveUnits } from "../state/units";
import { HealthSheet, useFinish } from "./health-sheet";

const LABELS: Record<UnitSetting, string> = {
  weight: "Weight",
  distance: "Distance",
  temperature: "Temperature",
  glucose: "Blood glucose",
};
const NAMES: Record<Units[UnitSetting], string> = {
  kg: "Kilograms (kg)",
  lb: "Pounds (lb)",
  st: "Stones and pounds (st)",
  km: "Kilometres (km)",
  mi: "Miles (mi)",
  Cel: "Celsius (°C)",
  "[degF]": "Fahrenheit (°F)",
  "mmol/L": "mmol/L",
  "mg/dL": "mg/dL",
};
/** Opens the units that readings are shown in, wherever some of them are on the page. */
export function UnitsButton() {
  const { store } = useHealth();
  const [stored, setStored] = useState<Partial<Units> | null>(null);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    setFailed(false);
    try {
      // What is saved now, which is what a change is told apart from.
      setStored(await loadUnits(store));
    } catch {
      setFailed(true);
    }
    setOpening(false);
  };
  return (
    <>
      <button
        type="button"
        className="hlt-text-button"
        aria-disabled={opening}
        onClick={() => {
          if (!opening) void open();
        }}
      >
        <Ruler size={16} aria-hidden="true" />
        Units
      </button>
      {failed && (
        <p role="alert" className="hlt-small">
          Couldn't open your units. Check your connection and try again.
        </p>
      )}
      {stored && <UnitsSheet stored={stored} onClose={() => setStored(null)} />}
    </>
  );
}
function UnitsSheet({ stored, onClose }: { stored: Partial<Units>; onClose(): void }) {
  const { store, mutate } = useHealth();
  const save = useSaveUnits(store, mutate);
  const finish = useFinish(onClose);
  const id = useId();
  const [units, setUnits] = useState(stored);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const usual = localeUnits(dateLocale());
  const changed = UNIT_SETTINGS.filter((setting) => units[setting] !== stored[setting]);
  const submit = async () => {
    setSaving(true);
    setFailed(false);
    try {
      // Only what was changed here: another tab or device may have changed the others since.
      await save(Object.fromEntries(changed.map((setting) => [setting, units[setting]])));
      finish();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };
  return (
    <HealthSheet
      title="Units"
      description="How Health shows your readings and workouts. What is saved doesn't change."
      onClose={onClose}
      unsaved={changed.length > 0}
    >
      {(close) => (
        <form
          className="hlt-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving) void submit();
          }}
        >
          {UNIT_SETTINGS.map((setting) => (
            <div key={setting} className="hlt-unit-choice">
              <label htmlFor={`${id}-${setting}`}>{LABELS[setting]}</label>
              <select
                id={`${id}-${setting}`}
                value={units[setting] ?? ""}
                aria-describedby={setting === "weight" ? `${id}-height` : undefined}
                onChange={(event) => {
                  const { [setting]: _, ...rest } = units;
                  setUnits(event.target.value ? { ...rest, [setting]: event.target.value } : rest);
                }}
              >
                <option value="">Usual for your language: {NAMES[usual[setting]]}</option>
                {UNIT_OPTIONS[setting].map((unit) => (
                  <option key={unit} value={unit}>
                    {NAMES[unit]}
                  </option>
                ))}
              </select>
              {setting === "weight" && (
                <p id={`${id}-height`} className="hlt-muted hlt-small">
                  With pounds or stones, heights are in feet and inches.
                </p>
              )}
            </div>
          ))}
          {failed && (
            <p role="alert">Couldn't save your units. Check your connection and try again.</p>
          )}
          <div className="hlt-form-actions">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save units"}
            </Button>
          </div>
        </form>
      )}
    </HealthSheet>
  );
}
