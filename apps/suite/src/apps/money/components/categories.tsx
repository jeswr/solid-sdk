// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type Category, type CategoryNode, categoryTree } from "@jeswr/solid-money";
import { Button, EditableText, EmptyState, IconButton, Input, toast } from "@jeswr/suite-ui";
import { ChevronDown, ChevronRight, FolderInput, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useHorizontalStep } from "@/lib/horizontal-step";
import {
  assertIncomeKept,
  incomeCategoryIds,
  namedIncome,
  withIncomeStated,
} from "../lib/data/budget";
import { reparent, saveCategories, usesCategory } from "../lib/data/categories";
import { storeOf } from "../lib/data/container";
import { useMoney } from "../state/money-context";
import { CategoryIcon, categoryLook } from "./category-look";
import { FormActions, Modal, MoneySelect } from "./money-forms";
import { focusMoneyHeading } from "./money-states";
import { useNewCategories } from "./new-categories";
import { useTakeCategory } from "./take-category";

/** Where a category's budget goes when no other category takes it over. */
const READY = "ready";

export function CategoriesScreen() {
  const horizontal = useHorizontalStep();
  const money = useMoney();
  const { addStarter } = useNewCategories();
  const take = useTakeCategory();
  const tree = useRef<HTMLDivElement>(null);
  const after = useRef<string | undefined>(undefined);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [focused, setFocused] = useState("");
  const [dialog, setDialog] = useState<{
    kind: "add" | "move" | "delete";
    id?: string | undefined;
    parent?: string | undefined;
  }>();
  const [name, setName] = useState("");
  const [parent, setParent] = useState("root");
  const [replacement, setReplacement] = useState("none");
  /** What the person said about income in the dialog, once they have. */
  const [counts, setCounts] = useState<boolean>();
  const [error, setError] = useState("");
  const roots = categoryTree(money.categories);
  const income = incomeCategoryIds(money.categories);
  const open = (value: typeof dialog) => {
    setDialog(value);
    setName("");
    setError("");
    setParent(value?.parent ?? "root");
    setReplacement("none");
    setCounts(undefined);
  };
  const save = (next: typeof money.categories) => {
    const changes = next.flatMap((category) => {
      const previous = money.categories.find((c) => c.id === category.id);
      return !previous ||
        previous.label !== category.label ||
        previous.parent !== category.parent ||
        previous.income !== category.income
        ? [{ category, previous }]
        : [];
    });
    if (!changes.length) return Promise.resolve(true);
    const apply = (current: Category[]) => {
      const result = [...current];
      for (const { category, previous } of changes) {
        const index = result.findIndex((c) => c.id === category.id);
        if (!previous) {
          if (index < 0) result.push(category);
          continue;
        }
        if (index < 0) continue;
        let row = result[index] as Category;
        if (previous.label !== category.label) row = { ...row, label: category.label };
        if (previous.parent !== category.parent) row = reparent(row, category.parent);
        if (previous.income !== category.income && category.income !== undefined)
          row = { ...row, income: category.income };
        result[index] = row;
      }
      return result;
    };
    return money.mutate(
      () => saveCategories(money.session, apply),
      (snapshot) => ({
        ...snapshot,
        categories: withIncomeStated(snapshot.categories, apply(snapshot.categories)),
      }),
    );
  };
  const rename = async (id: string, label: string) => {
    const next = money.categories.map((row) => (row.id === id ? { ...row, label } : row));
    // The name Income states it, and it stays stated when the name goes.
    const states =
      !income.has(id) &&
      withIncomeStated(money.categories, next).find((row) => row.id === id)?.income;
    if ((await save(next)) && states)
      toast(
        `“${label}” now counts as income, also under another name, and its spending leaves the budget. Use Move to change that.`,
        { duration: 8000 },
      );
  };
  const focus = (id: string) => {
    setFocused(id);
    tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]').forEach((node) => {
      if (node.dataset.id === id) node.focus();
    });
  };
  /** Where the keyboard goes on from when a category's own controls go with it. */
  const besides = (id: string) => {
    const items = [...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const at = items.findIndex((item) => item.dataset.id === id);
    // Its children stay, so the next one is as good as the next that isn't under it.
    return (items[at + 1] ?? items[at - 1])?.dataset.id;
  };
  const focusBesides = (next: string | undefined) => {
    if (next === undefined) return focusMoneyHeading();
    setFocused(next);
    requestAnimationFrame(() => focus(next));
  };
  /** One that nothing uses goes at once, and Undo brings it back. */
  const remove = async (gone: Category) => {
    const next = besides(gone.id);
    const taken = take(gone);
    focusBesides(next);
    await taken;
  };
  const count = (id: string) => money.transactions.filter((row) => usesCategory(row, id)).length;
  const planned = (id: string) =>
    money.budgets.some(({ assignments }) =>
      assignments.some((row) => row.categoryId === id && row.amount.minor !== 0),
    );
  const ruled = (id: string) => money.rules.filter((rule) => rule.category === id).length;
  const targetCount = (id: string) =>
    money.targets?.filter((target) => target.categoryId === id).length ?? 0;
  const needsDestination = (id: string) => count(id) || planned(id) || ruled(id);
  /** Why it has to stay, when it has to. */
  const kept = (id: string) => {
    try {
      assertIncomeKept(money.categories, id);
      return undefined;
    } catch (cause) {
      return (cause as Error).message;
    }
  };
  const uses = (id: string) =>
    count(id) === 1 ? "1 transaction" : `${count(id).toLocaleString()} transactions`;
  const render = (nodes: CategoryNode[], level: number) =>
    nodes.map((node, index) => (
      <div
        key={node.id}
        role="treeitem"
        aria-label={`${node.label}, ${uses(node.id)}${income.has(node.id) ? ", income" : ""}`}
        aria-level={level}
        aria-posinset={index + 1}
        aria-setsize={nodes.length}
        aria-expanded={node.children.length ? !collapsed.has(node.id) : undefined}
        tabIndex={(focused || roots[0]?.id) === node.id ? 0 : -1}
        data-id={node.id}
        className="mon-tree-item"
        onFocus={(event) => {
          if (event.target === event.currentTarget) setFocused(node.id);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          const visible = Array.from(
            tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [],
          ).filter((item) => !item.closest("[hidden]"));
          const at = visible.indexOf(event.currentTarget);
          const step = horizontal(event.key);
          const toggle = (close: boolean) =>
            setCollapsed((current) => {
              const next = new Set(current);
              if (close) next.add(node.id);
              else next.delete(node.id);
              return next;
            });
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            visible[
              Math.max(0, Math.min(visible.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))
            ]?.focus();
          } else if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            visible[event.key === "Home" ? 0 : visible.length - 1]?.focus();
          } else if (step === 1) {
            event.preventDefault();
            if (collapsed.has(node.id)) toggle(false);
            else if (node.children[0]) focus(node.children[0].id);
          } else if (step === -1) {
            event.preventDefault();
            if (node.children.length && !collapsed.has(node.id)) toggle(true);
            else if (node.parent) focus(node.parent);
          } else if (event.key === "Enter" || event.key === "F2") {
            event.preventDefault();
            event.currentTarget.querySelector<HTMLButtonElement>("[data-rename] button")?.click();
          }
        }}
      >
        <div className="mon-tree-row">
          {node.children.length ? (
            <IconButton
              variant="ghost"
              label={`${collapsed.has(node.id) ? "Expand" : "Collapse"} ${node.label}`}
              onClick={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(node.id)) next.delete(node.id);
                  else next.add(node.id);
                  return next;
                })
              }
            >
              {collapsed.has(node.id) ? (
                <ChevronRight className="suite-rtl-mirror" aria-hidden="true" size={16} />
              ) : (
                <ChevronDown aria-hidden="true" size={16} />
              )}
            </IconButton>
          ) : (
            <span className="mon-tree-spacer" aria-hidden="true" />
          )}
          <CategoryIcon look={categoryLook(node.id, money.categories)} />
          <div className="mon-tree-name" data-rename>
            <EditableText
              label={`Rename ${node.label}`}
              value={node.label}
              validate={(value) => (value.trim() ? undefined : "Enter a category name")}
              onCommit={(label) => void rename(node.id, label)}
            />
            <span>
              {income.has(node.id) ? "Income · " : ""}
              {uses(node.id)}
            </span>
          </div>
          <div className="mon-tree-actions">
            <IconButton
              variant="ghost"
              label={`Add child to ${node.label}`}
              onClick={() => open({ kind: "add", parent: node.id })}
            >
              <Plus size={16} aria-hidden="true" />
            </IconButton>
            <IconButton
              variant="ghost"
              label={`Move ${node.label}`}
              onClick={() => open({ kind: "move", id: node.id, parent: node.parent })}
            >
              <FolderInput size={16} aria-hidden="true" />
            </IconButton>
            <IconButton
              variant="ghost"
              label={`Delete ${node.label}`}
              onClick={() => {
                const own = money.categories.find((row) => row.id === node.id);
                if (!own || needsDestination(node.id) || targetCount(node.id) || kept(node.id))
                  open({ kind: "delete", id: node.id });
                else void remove(own);
              }}
            >
              <Trash2 size={16} aria-hidden="true" />
            </IconButton>
          </div>
        </div>
        {node.children.length > 0 && (
          <fieldset className="mon-tree-children" hidden={collapsed.has(node.id)}>
            {render(node.children, level + 1)}
          </fieldset>
        )}
      </div>
    ));
  const selected = money.categories.find((c) => c.id === dialog?.id);
  const deleting = dialog?.kind === "delete" ? (dialog.id ?? "") : undefined;
  const staying = deleting === undefined ? undefined : kept(deleting);
  // Targets stay with their original category. No destination is needed just to hide one.
  const targetOnly =
    deleting !== undefined && targetCount(deleting) > 0 && !needsDestination(deleting);
  /** What Delete says about all that has to go somewhere. */
  const leaving = (id: string) => {
    const used = count(id);
    const rules = ruled(id);
    const targets = targetCount(id);
    const rest = [
      ...(planned(id) ? ["a budget"] : []),
      ...(rules ? [rules === 1 ? "1 rule" : `${rules} rules`] : []),
    ].join(" and ");
    const messages = [];
    if (used)
      messages.push(
        `${used === 1 ? "1 transaction uses it and needs" : `${used.toLocaleString()} transactions use it and need`} another category. Its budget and rules move there too.`,
      );
    else if (rest) messages.push(`It has ${rest}.`);
    else if (!targets) messages.push("Nothing uses it any more.");
    if (targets)
      messages.push(
        targets === 1
          ? "Its target will be hidden. Undo brings it back."
          : "Its targets will be hidden. Undo brings them back.",
      );
    if (money.categories.some((row) => row.parent === id))
      messages.push("The categories under it move up a level.");
    return messages.join(" ");
  };
  /** One under income is income with it; anywhere else it is for the person to say. */
  const inherits = income.has(parent);
  const counted =
    counts ?? (dialog?.kind === "move" ? income.has(dialog.id ?? "") : namedIncome(name));
  /** The category that income would be set aside for, if it went there. */
  const spending =
    deleting && income.has(deleting) && count(deleting) && !income.has(replacement)
      ? money.categories.find((row) => row.id === replacement)?.label
      : undefined;
  return (
    <>
      <header className="mon-heading">
        <h1>Categories</h1>
        <Button variant="outline" onClick={() => open({ kind: "add" })}>
          <Plus size={16} aria-hidden="true" />
          Add category
        </Button>
      </header>
      <section className="mon-panel">
        <h2 className="sr-only">Category tree</h2>
        {!roots.length ? (
          <>
            <EmptyState
              title="No categories yet"
              body="Categories show where your money goes. Add your first one, then others under it."
              primaryAction={<Button onClick={() => open({ kind: "add" })}>Add category</Button>}
            />
            <div className="mon-starter">
              <p className="mon-hint">Or start from a common list, and change what doesn't fit.</p>
              <Button
                variant="outline"
                disabled={money.saving}
                onClick={async () => {
                  if (await addStarter()) focusMoneyHeading();
                }}
              >
                Add common categories
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="mon-hint mon-tree-hint">Tap a name to change it.</p>
            <div ref={tree} role="tree" aria-label="Categories" className="mon-tree">
              {render(roots, 1)}
            </div>
          </>
        )}
      </section>
      <Modal
        open={Boolean(dialog)}
        unsaved={dialog?.kind === "add" && Boolean(name)}
        discard="Discard this category?"
        onOpenChange={(value) => {
          if (!value) setDialog(undefined);
        }}
        title={
          dialog?.kind === "add"
            ? "Add category"
            : dialog?.kind === "move"
              ? `Move ${selected?.label ?? "category"}`
              : `Delete ${selected?.label ?? "category"}?`
        }
        description={
          deleting !== undefined
            ? (staying ?? leaving(deleting))
            : "Group related categories under a parent, or keep them at the top level."
        }
        returnFocus={() =>
          [...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].find(
            (item) => item.dataset.id === after.current,
          ) ?? document.querySelector<HTMLElement>(".mon-page h1")
        }
      >
        {staying === undefined && (
          <form
            className="mon-form"
            onSubmit={async (event) => {
              event.preventDefault();
              setError("");
              if (!dialog) return;
              if (dialog.kind === "delete") {
                const { id } = dialog;
                if (!id || !selected) return;
                if (!targetOnly && replacement === "none") {
                  setError(
                    count(id) ? "Choose where its transactions go." : "Choose where they go.",
                  );
                  return;
                }
                const target = targetOnly || replacement === READY ? undefined : replacement;
                const into = money.categories.find((row) => row.id === target);
                if (target !== undefined && !into) {
                  setError("That category is gone. Choose another one.");
                  return;
                }
                const next = besides(id);
                // Plain deletion checks again that nothing has been filed here in the meantime.
                const outcome = await (targetOnly ? take(selected) : take(selected, { into }));
                if (!outcome) return;
                // One that stopped is still there, and the way back is in the message.
                after.current = outcome === "stopped" ? id : next;
                setDialog(undefined);
                return;
              }
              // Said only when it isn't so already, so that what is stored is what was chosen.
              const said = inherits ? undefined : counts;
              const next =
                dialog.kind === "add"
                  ? [
                      ...money.categories,
                      {
                        id: `${storeOf(money.session).resolve("categories.ttl")}#${crypto.randomUUID()}`,
                        label: name.trim(),
                        ...(parent === "root" ? {} : { parent }),
                        ...(said === undefined ? {} : { income: said }),
                      },
                    ]
                  : money.categories.map((c) =>
                      c.id === dialog.id
                        ? {
                            ...reparent(c, parent === "root" ? undefined : parent),
                            // One that said it isn't income stops saying so under one that is.
                            ...(inherits && c.income === false
                              ? { income: true }
                              : said === undefined
                                ? {}
                                : { income: said }),
                          }
                        : c,
                    );
              try {
                categoryTree(next);
              } catch {
                setError("Choose a parent outside this category's children and enter a name.");
                return;
              }
              if (await save(next)) setDialog(undefined);
            }}
          >
            {dialog?.kind === "add" && (
              <label htmlFor="mon-categories-field-0">
                Category name
                <Input
                  id="mon-categories-field-0"
                  value={name}
                  readOnly={money.saving}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </label>
            )}
            {dialog?.kind !== "delete" ? (
              <MoneySelect
                label="Parent category"
                disabled={money.saving}
                value={parent}
                onChange={setParent}
                options={[
                  { value: "root", label: "Top level" },
                  ...money.categories
                    .filter((c) => c.id !== dialog?.id)
                    .map((c) => ({ value: c.id, label: c.label })),
                ]}
              />
            ) : targetOnly ? null : (
              <MoneySelect
                label="Move them to"
                disabled={money.saving}
                value={replacement}
                onChange={setReplacement}
                options={[
                  { value: "none", label: "Choose a category" },
                  ...(count(dialog.id ?? "")
                    ? []
                    : [
                        {
                          value: READY,
                          label: !planned(dialog.id ?? "")
                            ? "Nowhere: delete its rules"
                            : ruled(dialog.id ?? "")
                              ? "Ready to assign, and delete its rules"
                              : "Ready to assign",
                        },
                      ]),
                  ...money.categories
                    .filter((c) => c.id !== dialog.id)
                    .map((c) => ({ value: c.id, label: c.label })),
                ]}
              />
            )}
            {dialog?.kind !== "delete" &&
              (inherits ? (
                <p className="mon-hint" role="status">
                  Counts as income, like the category it is under.
                </p>
              ) : (
                <label className="mon-checkbox-label">
                  <input
                    type="checkbox"
                    disabled={money.saving}
                    checked={counted}
                    onChange={(event) => setCounts(event.target.checked)}
                  />
                  Counts as income
                </label>
              ))}
            {spending && (
              <p className="mon-hint" role="status">
                {spending} isn't income, so what came in is set aside for {spending} instead of
                being ready to assign.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            <FormActions>
              <Button
                type="submit"
                variant={dialog?.kind === "delete" ? "destructive" : "default"}
                disabled={money.saving}
              >
                {dialog?.kind === "delete"
                  ? targetOnly || replacement === READY
                    ? "Delete category"
                    : "Move and delete"
                  : dialog?.kind === "move"
                    ? "Move category"
                    : "Create category"}
              </Button>
            </FormActions>
          </form>
        )}
      </Modal>
    </>
  );
}
