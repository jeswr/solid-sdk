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
  IncompleteAllergies,
  loadAllergies,
  matchAllergy,
  noneName,
  readAllergies,
  removeAllergy,
  saveAllergy,
  statementName,
} from "../lib/data/allergies";
import { diaryDay } from "../lib/diary-time";
import { HealthPrivacyError } from "../lib/model/privacy";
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
type Editor = { old?: Allergy; statement: boolean; earlier?: boolean };
type Removed = { item: Allergy; undo: Restore; error?: string };
const statusOf = (error: unknown) =>
  error && typeof error === "object" && "status" in error ? error.status : undefined;
class StatementConflict extends Error {}
function writeFailure(error: unknown) {
  if (error instanceof HealthPrivacyError) return error.message;
  if (error instanceof IncompleteAllergies)
    return "Check your allergy list before making a statement.";
  if (error instanceof StatementConflict) return "An allergy or intolerance is already recorded.";
  if (statusOf(error) === 403 || statusOf(error) === 401)
    return "You don't have access to make this change.";
  if (statusOf(error) === 412) return "The record changed elsewhere. Your change wasn't applied.";
  if (error instanceof TypeError && error.message === "This file contains other data")
    return "This file also holds other data. It can't be deleted here.";
  return "Couldn't confirm this change. Check your connection and try again.";
}
function AllergySheet({
  editor,
  onClose,
  onDelete,
}: {
  editor: Editor;
  onClose(): void;
  onDelete(change: Removed): void;
}) {
  const { statement, earlier } = editor;
  const [old, base] = useState(editor.old);
  const [latest, compare] = useState<Allergy>();
  const [missing, deleted] = useState(false);
  const readOnly = old && (!old.etag || !/^"[^"\r\n]*"$/.test(old.etag));
  const { store, mutate, clock } = useHealth();
  const [id, setId] = useState(() => old?.id ?? crypto.randomUUID());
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
  function review() {
    if (!old || !latest) return;
    const merged = { ...latest };
    for (const key of Object.keys(blankAllergy) as (keyof AllergyDraft)[]) {
      if (old[key] !== draft[key]) Object.assign(merged, { [key]: draft[key] });
    }
    set(merged);
    base(latest);
    compare(undefined);
    fail("Your edits are on the latest version. Check each field before saving.");
  }
  async function send(remove = false) {
    if (readOnly || latest || missing || saving || (!remove && earlier)) return;
    ask(false);
    if (!remove && !statement && statementName(draft.name)) {
      fail("Enter a substance here. Use a dated statement to record no known allergies.");
      return;
    }
    busy(true);
    fail("");
    try {
      if (remove && old)
        onDelete({
          item: old,
          undo: await mutate(() => removeAllergy(store, old), undefined, true),
        });
      else
        await mutate(
          async () => {
            if (statement && (await loadAllergies(store)).some((entry) => entry.kind !== "none")) {
              throw new StatementConflict();
            }
            await saveAllergy(store, id, draft, old);
          },
          "Allergy record saved",
          true,
        );
      finish();
    } catch (error) {
      if (old && statusOf(error) === 412) {
        const list = await readAllergies(store).catch(() => null);
        const current = list?.items.find((item) => item.id === id);
        if (current && (current.kind === "none") === statement) compare(current);
        if (list && !list.incomplete && !current) deleted(true);
      } else if (old && statusOf(error) === 404) deleted(true);
      fail(`${writeFailure(error)} Your entries are still here.`);
      busy(false);
    }
  }
  return (
    <HealthSheet
      title={
        earlier
          ? "Earlier statement"
          : statement
            ? noneName
            : old
              ? "Edit allergy or intolerance"
              : "Add allergy or intolerance"
      }
      onClose={onClose}
      returnTo="hlt-add-allergy"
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
          {readOnly && (
            <p role="alert">
              Your pod did not supply a version for safe editing. This record is read-only.
            </p>
          )}
          <fieldset className="hlt-form-fields" disabled={!!readOnly || earlier || saving}>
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
            <label htmlFor="hlt-allergy-date">
              {statement ? "Statement date" : "First noticed"}
            </label>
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
          </fieldset>
          {error && <p role="alert">{error}</p>}
          {latest && (
            <div className="hlt-info-note">
              <p>Latest version on your pod</p>
              <p>{allergySummary(latest, true)}</p>
              <p>
                Review keeps what you typed and updates the fields you left alone. Nothing is saved
                yet.
              </p>
              <Button type="button" variant="outline" onClick={review}>
                Review my changes
              </Button>
            </div>
          )}
          {missing && (
            <div>
              <p>This record was removed elsewhere. You can keep your entries as a new record.</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setId(crypto.randomUUID());
                  base(undefined);
                  deleted(false);
                  dirty(true);
                  fail("Check your entries before saving a new record.");
                }}
              >
                Review as a new record
              </Button>
            </div>
          )}
          {confirm && (
            <p role="alert">
              Delete the saved record for {old?.name} from your pod
              {changed ? " and discard your unsaved edits" : ""}? You can undo the deletion until
              you leave this page.
            </p>
          )}
          <div className="hlt-form-actions">
            {old && !readOnly && !latest && !missing && (
              <Button
                type="button"
                variant={confirm ? "destructive" : "ghost"}
                onClick={() => {
                  fail("");
                  if (confirm) void send(true);
                  else ask(true);
                }}
              >
                {confirm ? "Yes, delete" : "Delete"}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            {!readOnly && !earlier && !missing && !latest && (
              <Button type="submit">
                {saving ? "Saving…" : statement ? "Save statement" : "Save allergy"}
              </Button>
            )}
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
  const [removed, restore] = useState<Removed[]>([]);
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
                    onClick={() => edit({ old: item, statement: true, earlier: true })}
                  >
                    Statement from {item.date}
                  </button>
                </p>
              ))}
            </details>
          )}
          <div className="hlt-allergy-actions">
            <Button
              id="hlt-add-allergy"
              variant="outline"
              size="sm"
              onClick={() => edit({ statement: false })}
            >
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
      {removed.map((change) => (
        <div role="status" key={change.item.id}>
          <span id={`hlt-removed-${change.item.id}`}>
            {change.item.kind === "none" ? `Statement from ${change.item.date}` : change.item.name}{" "}
            deleted.
          </span>{" "}
          <Button
            variant="outline"
            aria-describedby={`hlt-removed-${change.item.id}`}
            disabled={!!saving}
            onClick={() =>
              void mutate(change.undo, "Record restored", true).then(
                () => restore((previous) => previous.filter((entry) => entry !== change)),
                (error: unknown) =>
                  restore((previous) =>
                    previous.map((entry) =>
                      entry === change ? { ...entry, error: writeFailure(error) } : entry,
                    ),
                  ),
              )
            }
          >
            Undo
          </Button>
          {change.error && <p role="alert">{change.error}</p>}
        </div>
      ))}
      {editor && (
        <AllergySheet
          editor={editor}
          onClose={() => edit(undefined)}
          onDelete={(change) =>
            restore((previous) => [
              ...previous.filter((entry) => entry.item.id !== change.item.id),
              change,
            ])
          }
        />
      )}
    </section>
  );
}
