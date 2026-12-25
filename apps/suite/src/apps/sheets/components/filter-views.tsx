// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ListFilter, Plus, Trash2, X } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import {
  CONDITIONS,
  deleteView,
  type FilterView,
  MAX_RULES,
  matchRows,
  needsValue,
  type SavedView,
  saveView,
  type ViewGrid,
  type ViewRule,
  type ViewScope,
  viewArea,
  viewList,
} from "../lib/data/filter-views";
import { parseA1 } from "../lib/refs/notation";

export interface ViewActions {
  open(): void;
}
interface ViewState {
  engine: SheetEngine;
  scope: ViewScope;
  view: FilterView;
}
const firstRule = (column: number): ViewRule => ({ column, test: "is", value: "" });
const count = (total: number, hidden: ReadonlySet<number>) =>
  (total - hidden.size).toLocaleString() +
  " of " +
  total.toLocaleString() +
  (total === 1 ? " row" : " rows");

function initial(engine: SheetEngine): FilterView {
  const choice = engine.sortChoices?.()[0];
  return {
    name: "",
    range: choice?.range ?? "A1:B2",
    header: choice?.header ?? true,
    rules: [firstRule(choice?.column ?? 0)],
  };
}

/** The view lives only while this grid is showing this sheet. */
export function FilterViews({
  engine,
  actions,
  account,
  book,
  instance = "",
}: {
  engine: SheetEngine | null;
  actions: Ref<ViewActions>;
  account: string;
  book: string;
  instance?: string;
}) {
  const [editing, edit] = useState<ViewState>();
  const [active, apply] = useState<ViewState>();
  const [summary, setSummary] = useState("");
  useImperativeHandle(actions, () => ({
    open() {
      if (!engine?.filterView) return;
      engine.commitEdit?.();
      const scope = { account, book, instance, sheet: engine.activeSheet().id };
      edit({ engine, scope, view: active?.view ?? initial(engine) });
    },
  }));
  useEffect(() => {
    const current = (state?: ViewState) =>
      state &&
      state.engine === engine &&
      state.scope.book === book &&
      state.scope.instance === instance &&
      state.scope.account === account
        ? state
        : undefined;
    edit(current);
    apply(current);
  }, [engine, book, account, instance]);
  useEffect(() => {
    if (!active || engine !== active.engine) return;
    const { sheet } = active.scope;
    let ended = false;
    const changed = () => {
      if (ended) return;
      ended = true;
      apply(undefined);
      toast("The sheet changed. Check the range before using this filter view again.");
    };
    const update = () => {
      // Do not move the selection out from under text still being typed.
      if (ended || engine.isEditing?.()) return;
      const grid = engine.filterCells?.(sheet);
      if (!grid) return changed();
      const result = matchRows(grid, active.view);
      if (!result.hidden) return changed();
      const { hidden, total } = result;
      const selected = engine.selectedCell?.();
      if (selected?.sheetId === sheet) {
        const row = parseA1(selected.cell).rows?.start.index;
        if (row && hidden.has(row - 1)) {
          const area = parseA1(active.view.range.trim());
          if (!area.rows) return changed();
          const first = area.rows.start.index;
          let next = first;
          while (next <= area.rows.end.index && hidden.has(next - 1)) ++next;
          const visible = next <= grid.rows ? next : Math.max(1, first - 1);
          engine.selectCell?.({
            ...selected,
            cell: selected.cell.replace(/\d+$/, String(visible)),
          });
        }
      }
      engine.filterView?.(sheet, hidden);
      setSummary(count(total, hidden));
    };
    update();
    const off = [
      engine.onValuesChange?.(update),
      engine.onTyping?.((typing) => {
        if (!typing) update();
      }),
      engine.onSelection?.((cell) => {
        if (cell && cell.sheetId !== sheet) apply(undefined);
      }),
      engine.onStructure?.((event) => {
        if (event.sheet === sheet) changed();
      }),
    ];
    return () => {
      ended = true;
      for (const stop of off) stop?.();
      engine.filterView?.(sheet, new Set());
    };
  }, [active, engine]);
  return (
    <>
      {active && (
        <div className="sht-view-bar">
          <ListFilter size={17} aria-hidden="true" />
          <span role="status" title={active.view.name || "Filter view"}>
            <strong>{active.view.name || "Filter view"}</strong>
            <span>Only you · {summary}</span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => edit(active)}>
            Edit view
          </Button>
          <IconButton
            size="icon-sm"
            variant="ghost"
            label="Close filter view"
            onClick={() => {
              apply(undefined);
              engine?.focus?.();
            }}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) edit(undefined);
        }}
      >
        {editing && engine === editing.engine && (
          <DialogContent
            className="sht-view-dialog"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              engine.focus?.();
            }}
          >
            <ViewForm
              state={editing}
              onApply={(view) => {
                apply({ ...editing, view });
                edit(undefined);
              }}
            />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function savedViews(scope: ViewScope) {
  try {
    return viewList(scope);
  } catch {
    return undefined;
  }
}

function ViewForm({ state, onApply }: { state: ViewState; onApply: (view: FilterView) => void }) {
  const { engine, scope } = state;
  const [saved, setSaved] = useState(() => savedViews(scope));
  const [stored, pick] = useState<SavedView>();
  const [removing, remove] = useState(false);
  const [view, set] = useState(state.view);
  const [ids, setIds] = useState(() => state.view.rules.map(() => crypto.randomUUID()));
  const [saving, save] = useState(false);
  const [name, rename] = useState("");
  // Trying a saved view must leave the new view as the person typed it.
  const draft = useRef({ view: state.view, name: "", saving: false });
  const [message, say] = useState("");
  const [stale, changed] = useState(false);
  const [revision, refresh] = useState(0);
  const focusNext = useRef("");
  useEffect(() => {
    if (focusNext.current) document.getElementById(focusNext.current)?.focus();
    focusNext.current = "";
  });
  useEffect(() => {
    const off = engine.onStructure?.((event) => {
      if (event.sheet === scope.sheet) changed(true);
    });
    const values = engine.onValuesChange?.(() => refresh((n) => n + 1));
    return () => {
      off?.();
      values?.();
    };
  }, [engine, scope]);
  // Naming or saving a view need not read its cells again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a grid revision carries new values
  const { grid, area, preview } = useMemo(() => {
    const grid = engine.filterCells?.(scope.sheet);
    return {
      grid,
      area: grid && viewArea(grid, view),
      preview: grid && matchRows(grid, view),
    };
  }, [engine, scope.sheet, revision, view]);
  const columns = area?.columns ?? [];
  const blocked = stale || !grid;
  const problem = blocked
    ? "The sheet changed. Reopen filter views to check the range."
    : message || area?.error;
  const invalid = area?.error
    ? "range"
    : preview?.at !== undefined && problem === preview.error
      ? `${preview.field}-${preview.at}`
      : undefined;
  const validation = (id: string) =>
    id === invalid ? { "aria-invalid": true, "aria-describedby": "sht-view-warning" } : {};
  const change = (next: Partial<FilterView>) => {
    remove(false);
    pick(undefined);
    say("");
    set({ ...view, ...next, name: "" });
  };
  const update = (at: number, next: Partial<ViewRule>) =>
    change({ rules: view.rules.map((rule, i) => (i === at ? { ...rule, ...next } : rule)) });
  const saveHere = () => {
    const next = { ...view, name: name.trim() };
    if (!next.name) {
      say("Give the view a name.");
      fieldFocus("name");
      return;
    }
    try {
      if (viewList(scope).some(({ view }) => view.name.toLowerCase() === next.name.toLowerCase())) {
        say("A view already has this name. Choose another name.");
        fieldFocus("name");
        return;
      }
      saveView(scope, next);
    } catch {
      say("Couldn't save this view. Free some space or turn off saving to use it now.");
      return;
    }
    onApply(next);
  };
  function fieldFocus(id: string) {
    document.getElementById(`sht-view-${id}`)?.focus();
  }
  const choose = (entry?: SavedView) => {
    if (!stored) draft.current = { view, name, saving };
    pick(entry);
    const next = entry?.view ?? draft.current.view;
    set(next);
    setIds(next.rules.map(() => crypto.randomUUID()));
    save(!entry && draft.current.saving);
    rename(entry ? "" : draft.current.name);
    remove(false);
    say("");
  };
  const cancelDelete = () => {
    remove(false);
    focusNext.current = "sht-view-delete";
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Filter views</DialogTitle>
        <DialogDescription>
          Only you see this filter. It works alongside any filter already on the sheet.
        </DialogDescription>
      </DialogHeader>
      <form
        className="sht-view-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (removing) return;
          if (blocked || engine.activeSheet().id !== scope.sheet) {
            changed(true);
            return;
          }
          if (preview?.error) {
            say(preview.error);
            fieldFocus(`${preview.field}-${preview.at}`);
            return;
          }
          if (saving) saveHere();
          else onApply(view);
        }}
      >
        <div className="sht-view-settings">
          {saved?.length ? (
            <>
              <div className="sht-view-pick">
                <label>
                  Saved views
                  <select
                    id="sht-view-saved"
                    value={stored?.id ?? ""}
                    onChange={(event) =>
                      choose(saved.find((item) => item.id === event.target.value))
                    }
                  >
                    <option value="">New view</option>
                    {saved.map(({ id, view }) => (
                      <option key={id} value={id}>
                        {view.name}
                      </option>
                    ))}
                  </select>
                </label>
                {stored && (
                  <IconButton
                    type="button"
                    label="Delete saved view"
                    id="sht-view-delete"
                    variant="ghost"
                    onClick={() => {
                      remove(true);
                      focusNext.current = "sht-view-cancel";
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                )}
              </div>
              {stored && removing && (
                <div className="sht-view-confirm">
                  <span id="sht-view-confirm">Delete “{stored.view.name}” from this device?</span>
                  <Button
                    type="button"
                    id="sht-view-cancel"
                    aria-describedby="sht-view-confirm"
                    variant="outline"
                    onClick={cancelDelete}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    aria-describedby="sht-view-confirm"
                    onClick={() => {
                      try {
                        deleteView(scope, stored);
                        setSaved(savedViews(scope));
                        choose();
                        focusNext.current = "sht-view-range";
                      } catch {
                        say("Couldn't delete this view. Reopen filter views to check it.");
                      }
                    }}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </>
          ) : null}
          <div className="sht-view-range">
            <label>
              Range
              <input
                id="sht-view-range"
                {...validation("range")}
                type="text"
                value={view.range}
                maxLength={60}
                spellCheck={false}
                onChange={(event) => change({ range: event.target.value })}
              />
            </label>
            <label className="sht-view-check">
              <input
                type="checkbox"
                checked={view.header}
                onChange={(event) => change({ header: event.target.checked })}
              />
              First row has headings
            </label>
          </div>
          {view.rules.map((rule, i) => {
            const column = columns.find((c) => c.index === rule.column);
            return (
              <fieldset key={ids[i]}>
                <legend>{i ? "And" : "Show rows where"}</legend>
                <select
                  aria-label={`Column ${i + 1}`}
                  {...validation(`column-${i}`)}
                  id={`sht-view-column-${i}`}
                  value={column ? rule.column : ""}
                  onChange={(event) => update(i, { column: Number(event.target.value) })}
                >
                  {!column && (
                    <option value="" disabled>
                      Choose a column
                    </option>
                  )}
                  {columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Condition ${i + 1}`}
                  id={`sht-view-test-${i}`}
                  value={rule.test}
                  onChange={(event) => update(i, { test: event.target.value as ViewRule["test"] })}
                >
                  {Object.entries(CONDITIONS).map(([test, label]) => (
                    <option key={test} value={test}>
                      {label}
                    </option>
                  ))}
                </select>
                {needsValue(rule.test) && (
                  <input
                    aria-label={`Value ${i + 1}`}
                    {...validation(`value-${i}`)}
                    id={`sht-view-value-${i}`}
                    type="text"
                    required
                    placeholder="Value"
                    maxLength={256}
                    list={`sht-view-suggestions-${i}`}
                    value={rule.value}
                    onChange={(event) => update(i, { value: event.target.value })}
                  />
                )}
                {column && grid && area?.columns && (
                  <Suggestions
                    grid={grid}
                    first={area.first}
                    last={area.last}
                    column={column.index}
                    id={`sht-view-suggestions-${i}`}
                  />
                )}
                {view.rules.length > 1 && (
                  <IconButton
                    type="button"
                    className="sht-view-remove"
                    label={`Remove condition ${i + 1}`}
                    variant="ghost"
                    onClick={() => {
                      setIds(ids.filter((_, n) => n !== i));
                      change({ rules: view.rules.filter((_, n) => n !== i) });
                      focusNext.current = "sht-view-add";
                    }}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                )}
              </fieldset>
            );
          })}
          {view.rules.length < MAX_RULES && (
            <Button
              id="sht-view-add"
              type="button"
              variant="outline"
              onClick={() => {
                const next =
                  columns.find((c) => !view.rules.some((rule) => rule.column === c.index)) ??
                  columns[0];
                setIds([...ids, crypto.randomUUID()]);
                change({ rules: [...view.rules, firstRule(next?.index ?? 0)] });
                focusNext.current = `sht-view-column-${view.rules.length}`;
              }}
            >
              <Plus aria-hidden="true" />
              Add condition
            </Button>
          )}
          {saved && scope.account ? (
            <label className="sht-view-check">
              <input
                id="sht-view-save"
                type="checkbox"
                checked={saving}
                onChange={(event) => {
                  save(event.target.checked);
                  say("");
                }}
              />
              Save as a new view on this device until you sign out
            </label>
          ) : (
            <p>Device storage is unavailable. You can still use a temporary view.</p>
          )}
          {saving && (
            <label>
              View name
              <input
                id="sht-view-name"
                type="text"
                required
                maxLength={80}
                value={name}
                onChange={(event) => {
                  rename(event.target.value);
                  say("");
                }}
              />
            </label>
          )}
        </div>
        <footer>
          {problem ? (
            <p role="alert" id="sht-view-warning">
              {problem}
            </p>
          ) : (
            <p role="status">
              {preview?.hidden ? `${count(preview.total, preview.hidden)} match` : preview?.error}
            </p>
          )}
          <Button type="submit" disabled={blocked || !!area?.error || removing}>
            {saving ? "Save and apply" : "Apply"}
          </Button>
        </footer>
      </form>
    </>
  );
}

function Suggestions({
  grid,
  first,
  last,
  column,
  id,
}: {
  grid: ViewGrid;
  first: number;
  last: number;
  column: number;
  id: string;
}) {
  const options = new Set<string>();
  for (let row = first; row <= Math.min(last, first + 500) && options.size < 100; row++) {
    const value = String(grid.cell(row, column)).trim();
    if (value && value.length <= 256) options.add(value);
  }
  return (
    <datalist id={id}>
      {Array.from(options, (value) => (
        <option key={value} value={value} />
      ))}
    </datalist>
  );
}
