// AUTHORED-BY GPT-6.3 Astra
"use client";

import { Button, Input, Textarea } from "@jeswr/suite-ui";
import { useCallback, useState } from "react";
import {
  type Allergy,
  type AllergyDraft,
  type AllergyList,
  allergySummary,
  blankAllergy,
  currentAllergies,
  loadAllergies,
  matchAllergy,
  noneName,
  readAllergies,
  removeAllergy,
  saveAllergy,
  statementName,
} from "../lib/data/allergies";
import { diaryDay } from "../lib/diary-time";
import { useHealth, useHealthResource } from "../state/health-context";
import { HealthForm } from "./health-form";
import { HealthSheet, useFinish } from "./health-sheet";

const empty = (data: AllergyList) => !data.items.length;
export function useAllergies() {
  const { store } = useHealth();
  const state = useHealthResource(
    useCallback(() => readAllergies(store), [store]),
    empty,
  );
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  return {
    loading: state.status === "loading",
    items: loaded?.items ?? [],
    incomplete: loaded?.incomplete ?? state.status === "error",
  };
}

export function AllergyMatch({ name }: { name: string }) {
  const state = useAllergies();
  const match = matchAllergy(state.items, name);
  return (
    <div role="status">
      {state.loading && <p>Checking allergy names…</p>}
      {state.incomplete && <p>Couldn't check your whole allergy list.</p>}
      {match && (
        <p className="hlt-info-note">
          This name matches your active {match.kind === "unsure" ? "record" : match.kind} for{" "}
          {match.name}. Check the name. You can still save this medicine.
        </p>
      )}
    </div>
  );
}

type Restore = () => Promise<void>;
type Editor = { old?: Allergy; statement: boolean };
function AllergySheet({
  editor,
  onClose,
  onDelete,
}: {
  editor: Editor;
  onClose(): void;
  onDelete(undo: Restore): void;
}) {
  const { old, statement } = editor;
  const { store, mutate, clock } = useHealth();
  const [id] = useState(() => old?.id ?? crypto.randomUUID());
  const [draft, set] = useState<AllergyDraft>(
    () =>
      old ??
      (statement
        ? { ...blankAllergy, kind: "none", name: noneName, date: diaryDay(clock) }
        : blankAllergy),
  );
  const [changed, dirty] = useState(false);
  const [saving, busy] = useState(false);
  const [confirm, ask] = useState(false);
  const [error, fail] = useState("");
  const finish = useFinish(onClose);
  const field = (key: keyof AllergyDraft) => ({
    id: `hlt-allergy-${key}`,
    value: draft[key],
    onChange: ({ target }: { target: { value: string } }) => {
      set({ ...draft, [key]: target.value });
      dirty(true);
      ask(false);
    },
  });
  async function send(remove = false) {
    if (!remove && !statement && statementName(draft.name)) {
      fail("Enter a substance here. Use a dated statement to record no known allergies.");
      return;
    }
    busy(true);
    fail("");
    try {
      if (remove && old) onDelete(await mutate(() => removeAllergy(store, old), undefined, true));
      else
        await mutate(
          async () => {
            if (statement && (await loadAllergies(store)).some((entry) => entry.kind !== "none")) {
              throw new Error("statement conflict");
            }
            await saveAllergy(store, id, draft, old);
          },
          "Allergy record saved",
          true,
        );
      finish();
    } catch (error) {
      busy(false);
      if (error instanceof Error && error.message === "statement conflict") {
        fail(
          "An allergy or intolerance is already recorded. Check your list before making a statement.",
        );
        return;
      }
      fail(
        "Couldn't save this change. Check your connection or reopen the latest record. Your entries are still here.",
      );
    }
  }
  return (
    <HealthSheet
      title={
        statement ? noneName : old ? "Edit allergy or intolerance" : "Add allergy or intolerance"
      }
      onClose={onClose}
      unsaved={changed}
    >
      {(close) => (
        <HealthForm
          saving={saving}
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          {statement ? (
            <p>On this date I had no known allergies.</p>
          ) : (
            <>
              <label htmlFor="hlt-allergy-name">Allergy or intolerance to</label>
              <Input required pattern=".*\S.*" {...field("name")} />
              <label htmlFor="hlt-allergy-kind">Kind</label>
              <select {...field("kind")}>
                <option value="unsure">Not sure</option>
                <option value="allergy">Allergy</option>
                <option value="intolerance">Intolerance</option>
              </select>
              <label htmlFor="hlt-allergy-reaction">Reaction</label>
              <Textarea {...field("reaction")} />
              <label htmlFor="hlt-allergy-severity">How serious was it?</label>
              <select {...field("severity")}>
                <option value="">Not sure</option>
                <option value="mild">Mild</option>
                <option value="moderate">Moderate</option>
                <option value="severe">Severe</option>
              </select>
            </>
          )}
          <label htmlFor="hlt-allergy-date">{statement ? "Statement date" : "First noticed"}</label>
          <Input type="date" max={diaryDay(clock)} required={statement} {...field("date")} />
          {!statement && (
            <>
              <label htmlFor="hlt-allergy-confirmedBy">Who confirmed it?</label>
              <Input {...field("confirmedBy")} />
              <label htmlFor="hlt-allergy-verification">Verification</label>
              <select {...field("verification")}>
                <option value="unconfirmed">Unconfirmed</option>
                <option value="presumed">Presumed</option>
                <option value="confirmed">Confirmed</option>
              </select>
              <label htmlFor="hlt-allergy-status">Status</label>
              <select {...field("status")}>
                <option value="active">Still active</option>
                <option value="inactive">No longer active</option>
                <option value="resolved">Resolved</option>
                {draft.status === "unknown" && <option value="unknown">Unknown</option>}
              </select>
              <label htmlFor="hlt-allergy-note">Notes</label>
              <Textarea {...field("note")} />
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {confirm && <p role="alert">Delete the record for {old?.name}?</p>}
          <div className="hlt-form-actions">
            {old && (
              <Button
                type="button"
                variant={confirm ? "destructive" : "ghost"}
                onClick={() => (confirm ? void send(true) : ask(true))}
              >
                {confirm ? "Yes, delete" : "Delete"}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit">
              {saving ? "Saving…" : statement ? "Save statement" : "Save allergy"}
            </Button>
          </div>
        </HealthForm>
      )}
    </HealthSheet>
  );
}

export function Allergies() {
  const state = useAllergies();
  const { invalidate, mutate, saving } = useHealth();
  const [editor, edit] = useState<Editor>();
  const [undo, restore] = useState<Restore>();
  const all = state.items;
  const list = currentAllergies(all);
  const earlier = all.filter((item) => item.kind === "none" && !list.includes(item));
  return (
    <section id="allergies" className="hlt-panel" aria-label="Allergies and intolerances">
      <h2>Allergies and intolerances</h2>
      {state.incomplete && (
        <p role="alert">
          Couldn't read all your allergies.{" "}
          <button type="button" onClick={invalidate}>
            Try again
          </button>
        </p>
      )}
      {state.loading ? (
        <p role="status">Loading allergies…</p>
      ) : (
        <>
          {!state.incomplete && list.length === 0 && (
            <p className="hlt-muted">No allergy information recorded.</p>
          )}
          {list.map((item) => (
            <p key={item.id} className="hlt-allergy">
              <button
                className="hlt-text-button"
                type="button"
                onClick={() => edit({ old: item, statement: item.kind === "none" })}
              >
                {allergySummary(item, true)}
              </button>
            </p>
          ))}
          {earlier.length > 0 && (
            <details>
              <summary>Earlier statements ({earlier.length})</summary>
              <p className="hlt-muted">
                These dates are kept for your records and left out of summaries and files.
              </p>
              {earlier.map((item) => (
                <p key={item.id}>
                  <button
                    type="button"
                    className="hlt-text-button"
                    onClick={() => edit({ old: item, statement: true })}
                  >
                    Statement from {item.date}
                  </button>
                </p>
              ))}
            </details>
          )}
          <div className="hlt-allergy-actions">
            <Button variant="outline" size="sm" onClick={() => edit({ statement: false })}>
              Add allergy
            </Button>
            {!state.incomplete && list.length === 0 && (
              <Button size="sm" variant="ghost" onClick={() => edit({ statement: true })}>
                Record no known allergies
              </Button>
            )}
          </div>
        </>
      )}
      {undo && (
        <div role="status">
          Record deleted.{" "}
          <Button
            variant="outline"
            disabled={!!saving}
            onClick={() =>
              void mutate(undo, "Record restored").then(
                () => restore(undefined),
                () => {},
              )
            }
          >
            Undo
          </Button>
        </div>
      )}
      {editor && (
        <AllergySheet
          editor={editor}
          onClose={() => edit(undefined)}
          onDelete={(fn) => restore(() => fn)}
        />
      )}
    </section>
  );
}
