// AUTHORED-BY Claude Opus 5.6
/** Conditional formatting and data validation, between a worksheet's XML and the engine's rules. */
import type { IRange, ISheetDataValidationRule, IStyleData } from "@univerjs/core";
import { cellRef, children, fromExcelFormula, toExcelFormula, xml } from "./common";

export const CONDITIONAL_FORMATS = "SHEET_CONDITIONAL_FORMATTING_PLUGIN";
export const VALIDATIONS = "SHEET_DATA_VALIDATION_PLUGIN";

/** A threshold of a colour scale or data bar, in the engine's shape. */
interface Threshold {
  type: string;
  value?: number | string;
}
interface FormatRule {
  type: string;
  subType?: string;
  operator?: string;
  value?: unknown;
  style?: IStyleData;
  isBottom?: boolean;
  isPercent?: boolean;
  isShowValue?: boolean;
  config?: unknown;
}
export interface ConditionalFormat {
  ranges: IRange[];
  cfId: string;
  stopIfTrue: boolean;
  rule: FormatRule;
}

const on = (value: string | null) => value === "1" || value === "true";
const flag = (name: string, value: unknown) => (value ? ` ${name}="1"` : "");
const text = (element: Element, name: string) => children(element, name)[0]?.textContent ?? "";

const COMPARISONS = [
  "between",
  "notBetween",
  "equal",
  "notEqual",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
];
/** Excel's rule types for text, blanks and errors, by the engine's operator. */
const TEXT_RULES: Record<string, string> = {
  containsText: "containsText",
  notContainsText: "notContainsText",
  beginsWith: "beginsWith",
  endsWith: "endsWith",
  containsBlanks: "containsBlanks",
  notContainsBlanks: "notContainsBlanks",
  containsErrors: "containsErrors",
  notContainsErrors: "notContainsErrors",
};
const PERIODS = [
  "today",
  "yesterday",
  "tomorrow",
  "last7Days",
  "thisMonth",
  "lastMonth",
  "nextMonth",
  "thisWeek",
  "lastWeek",
  "nextWeek",
];

/** Undefined for a limit that can't be read; the rule is then left out rather than broken. */
function threshold(element: Element): Threshold | undefined {
  const type = element.getAttribute("type") as string;
  const value = element.getAttribute("val");
  if (type === "min" || type === "max" || value === null) return { type };
  const number = value.trim() ? Number(value) : Number.NaN;
  if (type !== "formula" && Number.isFinite(number)) return { type, value: number };
  // Excel keeps a limit that is taken from a cell as a "num" with a reference in it.
  return (type === "formula" || type === "num") && value.trim()
    ? { type: "formula", value: `=${fromExcelFormula(value)}` }
    : undefined;
}

/** One Excel rule in the engine's shape, or undefined for a kind it doesn't have. */
function readRule(
  rule: Element,
  styles: readonly IStyleData[],
  color: (element: Element) => string | undefined,
  formula: (text: string) => string,
): FormatRule | undefined {
  const type = rule.getAttribute("type") as string;
  const formulas = children(rule, "formula").map((item) => formula(item.textContent as string));
  const highlight = (subType: string, extra: Partial<FormatRule>): FormatRule => ({
    type: "highlightCell",
    subType,
    ...extra,
    style: { ...styles[Number(rule.getAttribute("dxfId") ?? -1)] },
  });
  const operator = rule.getAttribute("operator") ?? "";
  if (type === "cellIs" && COMPARISONS.includes(operator)) {
    const values = formulas.map(Number);
    if (formulas.length && formulas.every((item) => item.trim()) && values.every(Number.isFinite))
      return highlight("number", {
        operator,
        value: /between/i.test(operator) ? values : values[0],
      });
    const literal = /^"((?:[^"]|"")*)"$/.exec(formulas[0] ?? "")?.[1];
    return literal !== undefined && /^(?:not)?equal$/i.test(operator)
      ? highlight("text", { operator, value: literal.replaceAll('""', '"') })
      : undefined;
  }
  if (type === "expression" && formulas[0])
    return highlight("formula", { value: `=${formulas[0]}` });
  if (TEXT_RULES[type])
    return highlight("text", { operator: type, value: rule.getAttribute("text") ?? "" });
  if (type === "duplicateValues" || type === "uniqueValues") return highlight(type, {});
  if (type === "top10")
    return highlight("rank", {
      isBottom: on(rule.getAttribute("bottom")),
      isPercent: on(rule.getAttribute("percent")),
      value: Number(rule.getAttribute("rank") ?? 10),
    });
  if (type === "aboveAverage") {
    const above = rule.getAttribute("aboveAverage") !== "0";
    return highlight("average", {
      operator: `${above ? "greaterThan" : "lessThan"}${on(rule.getAttribute("equalAverage")) ? "OrEqual" : ""}`,
    });
  }
  const period = rule.getAttribute("timePeriod") ?? "";
  if (type === "timePeriod" && PERIODS.includes(period))
    return highlight("timePeriod", { operator: period });
  const scale = children(rule, "colorScale")[0];
  if (scale) {
    const colors = children(scale, "color").map(color);
    const stops = children(scale, "cfvo").map(threshold);
    if (
      stops.length < 2 ||
      colors.length !== stops.length ||
      colors.includes(undefined) ||
      stops.includes(undefined)
    )
      return undefined;
    return {
      type: "colorScale",
      config: stops.map((value, index) => ({ index, color: colors[index], value })),
    };
  }
  const bar = children(rule, "dataBar")[0];
  const [min, max] = bar ? children(bar, "cfvo").map(threshold) : [];
  const positiveColor = bar && children(bar, "color").map(color)[0];
  if (!bar || !min || !max || !positiveColor) return undefined;
  return {
    type: "dataBar",
    isShowValue: bar.getAttribute("showValue") !== "0",
    config: { min, max, isGradient: true, positiveColor, nativeColor: positiveColor },
  };
}

export interface RuleContext {
  readonly id: string;
  /** The differential styles that conditional formats refer to by number. */
  readonly styles: readonly IStyleData[];
  readonly color: (element: Element) => string | undefined;
  readonly formula: (text: string) => string;
  readonly ranges: (refs: string) => IRange[];
}

export function readConditionalFormats(doc: Document, context: RuleContext) {
  const found: { priority: number; format: ConditionalFormat }[] = [];
  let skipped = 0;
  for (const block of children(doc, "conditionalFormatting")) {
    const ranges = context.ranges(block.getAttribute("sqref") ?? "");
    for (const element of children(block, "cfRule")) {
      const rule = readRule(element, context.styles, context.color, context.formula);
      if (!rule || !ranges.length) skipped++;
      else
        found.push({
          priority: Number(element.getAttribute("priority") ?? 0),
          format: {
            ranges,
            cfId: "",
            stopIfTrue: on(element.getAttribute("stopIfTrue")),
            rule,
          },
        });
    }
  }
  // The engine applies its rules in list order; Excel numbers them.
  found.sort((a, b) => a.priority - b.priority);
  return {
    formats: found.map(({ format }, index) => ({ ...format, cfId: `${context.id}-c${index}` })),
    skipped,
  };
}

const thresholdXml = ({ type, value }: Threshold) =>
  `<cfvo type="${xml(type)}"${value === undefined || value === "" ? "" : ` val="${xml(typeof value === "string" ? toExcelFormula(value) : String(value))}"`}/>`;

const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** The formula Excel keeps beside a text rule; it is what the rule really does. */
function textFormula(operator: string, value: string, cell: string): string {
  const length = [...value].length;
  switch (operator) {
    case "containsText":
      return `NOT(ISERROR(SEARCH(${quoted(value)},${cell})))`;
    case "notContainsText":
      return `ISERROR(SEARCH(${quoted(value)},${cell}))`;
    case "beginsWith":
      return `LEFT(${cell},${length})=${quoted(value)}`;
    case "endsWith":
      return `RIGHT(${cell},${length})=${quoted(value)}`;
    case "containsBlanks":
      return `LEN(TRIM(${cell}))=0`;
    case "notContainsBlanks":
      return `LEN(TRIM(${cell}))>0`;
    case "containsErrors":
      return `ISERROR(${cell})`;
    default:
      return `NOT(ISERROR(${cell}))`;
  }
}

/** The attributes and contents of one `cfRule`, or undefined for a rule Excel doesn't have. */
function ruleXml(
  rule: FormatRule,
  cell: string,
  color: (value: unknown) => string | undefined,
): [attributes: string, body: string] | undefined {
  const formula = (value: unknown) => `<formula>${xml(toExcelFormula(String(value)))}</formula>`;
  const { subType, operator = "" } = rule;
  if (rule.type === "colorScale") {
    const stops = rule.config as { color: string; value: Threshold }[];
    return [
      'type="colorScale"',
      `<colorScale>${stops.map((stop) => thresholdXml(stop.value)).join("")}${stops.map((stop) => `<color rgb="${color(stop.color) ?? "FFFFFFFF"}"/>`).join("")}</colorScale>`,
    ];
  }
  if (rule.type === "dataBar") {
    const { min, max, positiveColor } = rule.config as {
      min: Threshold;
      max: Threshold;
      positiveColor: string;
    };
    return [
      'type="dataBar"',
      `<dataBar${rule.isShowValue === false ? ' showValue="0"' : ""}>${thresholdXml(min)}${thresholdXml(max)}<color rgb="${color(positiveColor) ?? "FF638EC6"}"/></dataBar>`,
    ];
  }
  switch (subType) {
    case "number":
      return [
        `type="cellIs" operator="${xml(operator)}"`,
        [rule.value].flat().map(formula).join(""),
      ];
    case "text": {
      const value = String(rule.value ?? "");
      if (operator === "equal" || operator === "notEqual")
        return [`type="cellIs" operator="${operator}"`, formula(quoted(value))];
      const type = TEXT_RULES[operator];
      if (!type) return undefined;
      const shown = /Text$|With$/.test(type)
        ? ` operator="${type === "notContainsText" ? "notContains" : type}" text="${xml(value)}"`
        : "";
      return [`type="${type}"${shown}`, formula(textFormula(type, value, cell))];
    }
    case "formula":
      return ['type="expression"', formula(rule.value)];
    case "duplicateValues":
    case "uniqueValues":
      return [`type="${subType}"`, ""];
    case "rank":
      return [
        `type="top10"${flag("percent", rule.isPercent)}${flag("bottom", rule.isBottom)} rank="${Number(rule.value) || 10}"`,
        "",
      ];
    case "average":
      return [
        `type="aboveAverage"${operator.startsWith("less") ? ' aboveAverage="0"' : ""}${flag("equalAverage", operator.endsWith("OrEqual"))}`,
        "",
      ];
    case "timePeriod":
      return PERIODS.includes(operator)
        ? [`type="timePeriod" timePeriod="${operator}"`, formula(periodFormula(operator, cell))]
        : undefined;
    default:
      return undefined;
  }
}

function periodFormula(period: string, cell: string): string {
  const day = `FLOOR(${cell},1)`;
  const month = (shift: number) =>
    `AND(MONTH(${cell})=MONTH(EDATE(TODAY(),${shift})),YEAR(${cell})=YEAR(EDATE(TODAY(),${shift})))`;
  const week = (shift: number) =>
    `AND(${day}>=TODAY()-WEEKDAY(TODAY())+${1 + shift * 7},${day}<=TODAY()-WEEKDAY(TODAY())+${7 + shift * 7})`;
  return (
    {
      today: `${day}=TODAY()`,
      yesterday: `${day}=TODAY()-1`,
      tomorrow: `${day}=TODAY()+1`,
      last7Days: `AND(TODAY()-${day}<=6,${day}<=TODAY())`,
      thisMonth: month(0),
      lastMonth: month(-1),
      nextMonth: month(1),
      thisWeek: week(0),
      lastWeek: week(-1),
      nextWeek: week(1),
    } as Record<string, string>
  )[period] as string;
}

export const rangeRef = (range: IRange) => {
  const start = cellRef(range.startRow, range.startColumn);
  const end = cellRef(range.endRow, range.endColumn);
  return start === end ? start : `${start}:${end}`;
};

export function conditionalFormatsXml(
  formats: readonly ConditionalFormat[],
  dxf: (style: IStyleData | undefined) => number | undefined,
  color: (value: unknown) => string | undefined,
): string {
  return formats
    .map(({ ranges, rule, stopIfTrue }, index) => {
      const first = ranges[0];
      const written = first && ruleXml(rule, cellRef(first.startRow, first.startColumn), color);
      if (!written) return "";
      const style = dxf(rule.style);
      return `<conditionalFormatting sqref="${ranges.map(rangeRef).join(" ")}"><cfRule ${written[0]}${style === undefined ? "" : ` dxfId="${style}"`} priority="${index + 1}"${flag("stopIfTrue", stopIfTrue)}>${written[1]}</cfRule></conditionalFormatting>`;
    })
    .join("");
}

const VALIDATION_TYPES = ["whole", "decimal", "date", "time", "textLength", "custom", "list"];
const ERROR_STYLES = ["information", "stop", "warning"];

/** Excel has no tick box as a rule: one is a list of these two there. */
const TICKS = /^TRUE\s*,\s*FALSE$/i;

/**
 * The engine's own menu writes a list as JSON; an imported one has commas. Undefined where a
 * choice has a comma of its own, which Excel would take for two.
 */
function choicesOf(list: string): string | undefined {
  if (!list.startsWith("[")) return list;
  try {
    const choices = JSON.parse(list) as unknown[];
    return choices.some((choice) => String(choice).includes(",")) ? undefined : choices.join();
  } catch {
    return list;
  }
}

export function readValidations(doc: Document, context: RuleContext) {
  const rules: ISheetDataValidationRule[] = [];
  let skipped = 0;
  for (const element of children(doc, "dataValidations", "dataValidation")) {
    const type = element.getAttribute("type") ?? "none";
    const ranges = context.ranges(element.getAttribute("sqref") ?? "");
    // A rule of no type only shows a hint when its cell is chosen.
    if (!VALIDATION_TYPES.includes(type) || !ranges.length) {
      skipped++;
      continue;
    }
    const formula = (name: string) => {
      const value = context.formula(text(element, name));
      if (!value) return undefined;
      // A list written out in the rule has quotes round it in the file.
      if (type === "list" && /^"[\s\S]*"$/.test(value))
        return value.slice(1, -1).replaceAll('""', '"');
      return Number.isFinite(Number(value)) ? value : `=${value}`;
    };
    const [formula1, formula2] = [formula("formula1"), formula("formula2")];
    if (type === "list" && TICKS.test(String(formula1))) {
      rules.push({ uid: `${context.id}-v${rules.length}`, type: "checkbox", ranges } as never);
      continue;
    }
    const error = element.getAttribute("error");
    const prompt = element.getAttribute("prompt");
    rules.push({
      uid: `${context.id}-v${rules.length}`,
      type,
      ranges,
      ...(type === "list" || type === "custom"
        ? {}
        : { operator: element.getAttribute("operator") ?? "between" }),
      ...(formula1 === undefined ? {} : { formula1 }),
      ...(formula2 === undefined ? {} : { formula2 }),
      allowBlank: on(element.getAttribute("allowBlank")),
      // Excel's attribute hides the arrow, whatever its name says.
      ...(type === "list" ? { showDropDown: !on(element.getAttribute("showDropDown")) } : {}),
      // Excel refuses a wrong value; the engine marks it unless the rule says to stop.
      errorStyle: Math.max(0, ERROR_STYLES.indexOf(element.getAttribute("errorStyle") ?? "stop")),
      showErrorMessage: on(element.getAttribute("showErrorMessage")),
      ...(error ? { error } : {}),
      ...(prompt ? { prompt, showInputMessage: true } : {}),
    } as ISheetDataValidationRule);
  }
  return { rules, skipped };
}

/** The choices of a list with commas between them, as Excel has them; the engine keeps JSON. */
function choices(value: string): string {
  try {
    const list: unknown = JSON.parse(value);
    if (Array.isArray(list)) return list.join(",");
  } catch {
    // Read from Excel, with its commas.
  }
  return value;
}

export function validationsXml(rules: readonly ISheetDataValidationRule[]): string {
  const written = rules.flatMap((rule) => {
    const tick = rule.type === "checkbox";
    // A box with values of its own would show as wrong in Excel.
    if (tick && (rule.formula1 || rule.formula2)) return [];
    const type = tick || rule.type === "listMultiple" ? "list" : rule.type;
    if (!VALIDATION_TYPES.includes(type) || !rule.ranges.length) return [];
    const formula = (name: "formula1" | "formula2") => {
      // The engine keeps the choices' colours in the second.
      if (type === "list" && name === "formula2") return "";
      const own = tick ? "TRUE,FALSE" : rule[name];
      const value = own && type === "list" ? choicesOf(own) : own;
      if (own && value === undefined) return undefined;
      if (value === undefined || value === "") return "";
      const inner =
        type === "list" && !value.startsWith("=") ? quoted(choices(value)) : toExcelFormula(value);
      // Excel can't open a rule with more than 255 characters of written-out choices.
      return inner.length > 257 && type === "list" ? undefined : `<${name}>${xml(inner)}</${name}>`;
    };
    const formulas = [formula("formula1"), formula("formula2")];
    if (formulas.includes(undefined)) return [];
    const attributes = [
      ` type="${type}"`,
      rule.errorStyle === 1 || rule.errorStyle === undefined
        ? ""
        : ` errorStyle="${ERROR_STYLES[rule.errorStyle]}"`,
      rule.operator && type !== "list" && type !== "custom" ? ` operator="${rule.operator}"` : "",
      flag("allowBlank", rule.allowBlank),
      flag("showDropDown", type === "list" && rule.showDropDown === false),
      flag("showInputMessage", rule.prompt),
      flag("showErrorMessage", rule.showErrorMessage ?? rule.errorStyle === 1),
      rule.error ? ` error="${xml(rule.error.slice(0, 255))}"` : "",
      rule.prompt ? ` prompt="${xml(rule.prompt.slice(0, 255))}"` : "",
    ];
    return `<dataValidation${attributes.join("")} sqref="${rule.ranges.map(rangeRef).join(" ")}">${formulas.join("")}</dataValidation>`;
  });
  return written.length
    ? `<dataValidations count="${written.length}">${written.join("")}</dataValidations>`
    : "";
}
