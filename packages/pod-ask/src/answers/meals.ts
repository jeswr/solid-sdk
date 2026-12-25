// AUTHORED-BY Claude Opus 5.6
/** What there is to eat: the plan for the week, the recipes, the food diary and where it was. */
import { addDays, onDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import type { Period } from "../period.js";
import { amountOf, capital, clean, happening, listed, quote, result, titleOf } from "../phrases.js";
import { type Answerer, asks, during, having, inPeriod, overlaps } from "./common.js";
import { totals, value, written } from "./money.js";

const isPlanned = ({ item }: Entry) => fact(item, "type")?.value === "planned meal";
const isEaten = ({ item }: Entry) => fact(item, "type")?.value === "food diary";
/** In the order of the day; what a plan has without a meal is for any of them. */
const PLANNED_MEALS = ["breakfast", "lunch", "dinner"];
const mealOf = ({ item }: Entry) => (item.group ?? "").toLowerCase();
/** What a meal is called in a plan. */
const CALLED: Record<string, readonly string[]> = {
  supper: ["dinner"],
  tea: ["dinner"],
  brunch: ["breakfast", "lunch"],
};
const MEAL = "breakfast|lunch|dinner|supper|tea|brunch|a snack|snacks";

/** "What's for dinner tonight?" */
export const planned: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    new RegExp(
      `^(?:what (?:is|are) (?:we having |i having |there )?for|what (?:am|are) (?:i|we) (?:having|eating|cooking|making)(?: for)?|what is (?:planned )?for) (${MEAL}|to eat)$|^what are (?:we|you) having(?: for food)?$|^what is (?:on )?(?:my|the|our) (?:meal|dinner|menu) ?(?:plan|planned)?$|^(?:what is on )?(?:my |the )?(?:meal plan|menu)$|^what (?:am|are) (?:i|we) (?:cooking|eating|having to eat)$`,
      "u",
    ),
  );
  if (!match || reading.past) return undefined;
  const { today } = corpus.calendar;
  const meal = match[1] === "to eat" ? undefined : match[1];
  const isPlan = /\b(?:plan|menu)\b/u.test(reading.full);
  const period = reading.period ?? {
    from: today,
    ...(isPlan ? {} : { to: today }),
    label: isPlan ? "from today" : onDay(today, today),
  };
  const wanted = meal === undefined ? undefined : (CALLED[meal] ?? [meal]);
  // The plan has a day for each recipe, not a time.
  const days = {
    ...(period.from ? { from: period.from } : {}),
    ...(period.to ? { to: period.to } : {}),
    label: period.label,
  };
  const plan = corpus.entries
    .filter(
      (entry) =>
        isPlanned(entry) &&
        inPeriod(entry.date, days) &&
        (!wanted || !mealOf(entry) || wanted.includes(mealOf(entry))),
    )
    .sort(
      (a, b) =>
        (a.date?.at ?? 0) - (b.date?.at ?? 0) ||
        PLANNED_MEALS.indexOf(mealOf(a)) - PLANNED_MEALS.indexOf(mealOf(b)),
    );
  // A plan with dinners alone is one dish a day, as people say it.
  const severalMeals = plan.some((entry) => !["", "dinner"].includes(mealOf(entry)));
  const forMeal = (entry: Entry) =>
    severalMeals && mealOf(entry) && wanted?.length !== 1 ? ` for ${mealOf(entry)}` : "";
  const events = meal
    ? having(corpus, corpus.stemsOf(meal), ["event"]).flatMap(({ entry }) =>
        entry.spans.filter((span) => overlaps(span, period)).map((span) => ({ entry, span })),
      )
    : [];
  const understood = `The meal plan${during(period)}`;
  if (!plan.length && !events.length) {
    const any = corpus.entries.some(isPlanned);
    return result(
      "not-found",
      `${any ? `Your meal plan has nothing${meal ? ` for ${meal}` : ""}` : "Your pod has no meal plan"} ${any ? period.label : ""}`.trim() +
        (corpus.entries.some(({ item }) => item.kind === "recipe")
          ? `. You have ${amountOf(corpus.entries.filter(({ item }) => item.kind === "recipe").length, "recipe")} to choose from.`
          : "."),
      [],
      understood,
    );
  }
  const single = days.from === days.to;
  return result(
    plan.length > 1 ? "list" : "fact",
    [
      ...events.map(({ entry, span }) => happening(entry, span, corpus)),
      plan.length
        ? `Your meal plan ${single ? `${period.label} has` : "has"} ${listed(
            plan.map(
              (entry) =>
                `${quote(titleOf(entry.item), 80)}${forMeal(entry)}${single ? "" : ` ${onDay(entry.date?.day ?? "", today)}`}`,
            ),
            7,
          )}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    [...events.map(({ entry }) => entry), ...plan],
    understood,
    events,
  );
};

/** "What can I cook tonight?" */
export const cookable: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    new RegExp(
      `^what (?:can|could|should|shall) (?:i|we) (?:cook|make|eat|have)(?: for (${MEAL}))?$|^(?:any )?ideas for (${MEAL})$`,
      "u",
    ),
  );
  if (!match || reading.past) return undefined;
  // "What can I make?" could be about anything.
  const meal = match[1] ?? match[2];
  if (!meal && !/\b(?:cook|eat)\b/u.test(reading.full)) return undefined;
  const recipes = corpus.entries.filter(({ item }) => item.kind === "recipe");
  if (!recipes.length) return result("not-found", "Your pod has no recipes.", [], "Recipes");
  const wanted = meal === "supper" || meal === "tea" ? "dinner" : meal;
  const suits = wanted
    ? recipes.filter(({ item }) => (item.group ?? "").toLowerCase() === wanted)
    : recipes;
  const shown = (suits.length ? suits : recipes).sort((a, b) =>
    a.item.title.localeCompare(b.item.title),
  );
  return result(
    "list",
    `${wanted && !suits.length ? `None of your recipes is filed under ${wanted}. You have` : wanted ? `Your recipes for ${wanted}:` : "You have recipes for"} ${listed(
      shown.map(({ item }) => {
        const time = fact(item, "total time")?.value;
        return `${quote(titleOf(item), 80)}${time ? ` (${clean(time, 40)})` : ""}`;
      }),
      8,
    )}. I can't tell what you have in the kitchen.`,
    shown,
    `Recipes${wanted ? ` for ${wanted}` : ""}`,
  );
};

const INGREDIENTS =
  /^what (?:ingredients )?(?:do|will|would|did) (?:i|we) need(?: to (?:buy|get|have))? (?:for|to (?:make|cook|bake)) (?:the |my |an? |some )?(.+)$|^what (?:is|goes) in(?:to)? (?:the |my |an? )?(.+)$|^(?:what are )?(?:the )?ingredients (?:for|of|in) (?:the |my |an? )?(.+)$/u;
/** "What do I need for the dal?" */
export const ingredients: Answerer = (context) => {
  const { corpus, reading } = context;
  const text = reading.full
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .slice(0, 200);
  const match = INGREDIENTS.exec(text);
  const terms = corpus.stemsOf(match?.[1] ?? match?.[2] ?? match?.[3] ?? "");
  if (!terms.length) return undefined;
  const found = corpus.entries.filter(
    ({ item, title }) => item.kind === "recipe" && terms.every((term) => title.has(term)),
  );
  const [recipe] = found;
  const list = /^Ingredients: (.+)$/mu.exec(recipe?.item.text ?? "")?.[1];
  // "The Lisbon folder" is no recipe, and of two cakes neither is the one that was meant.
  if (!recipe || !list || found.length > 1) return undefined;
  context.claims.all();
  return result(
    "list",
    `The recipe ${quote(titleOf(recipe.item), 80)} needs ${quote(clean(list, 700).replaceAll(":; ", ": "), 700)}. I can't tell what you already have.`,
    [recipe],
    "The ingredients of a recipe",
  );
};

/** "What did I have for lunch yesterday?" */
export const eaten: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    new RegExp(
      `^what (?:did|have) (?:i|we) (?:have|had|eat|eaten|ate)(?: (?:for|at) (${MEAL}))?( last night| the night before last)?$`,
      "u",
    ),
  );
  if (!match) return undefined;
  const meal =
    match[1] === "supper" || match[1] === "tea" ? "dinner" : match[1]?.replace(/^a /u, "");
  if (!meal && !/\b(?:eat|eaten|ate)\b/u.test(reading.full)) return undefined;
  const diary = corpus.entries.filter(isEaten);
  if (!diary.length) return undefined;
  const { today } = corpus.calendar;
  const night = match[2] && addDays(today, /before/u.test(match[2]) ? -2 : -1);
  const period: Period = night
    ? {
        from: night,
        to: night,
        label: match[2] === " last night" ? "last night" : onDay(night, today),
      }
    : (reading.period ?? { from: today, to: today, label: onDay(today, today) });
  const { fromTime: _from, toTime: _to, ...days } = period;
  const found = diary.filter(
    (entry) =>
      inPeriod(entry.date, days) &&
      (!meal || (entry.item.group ?? "").toLowerCase().startsWith(meal.replace(/s$/u, ""))),
  );
  const what = meal ? ` for ${meal}` : "";
  const understood = `Your food diary${what}${during(period)}`;
  if (!found.length)
    return result(
      "not-found",
      `Your food diary has nothing${what} ${period.label}.`,
      [],
      understood,
    );
  const meals = new Map<string, Entry[]>();
  const single = period.from === period.to;
  for (const entry of [...found].sort((a, b) => (a.date?.at ?? 0) - (b.date?.at ?? 0))) {
    const key = `${single ? "" : `${onDay(entry.date?.day ?? "", today)}, `}${meal ? "" : (entry.item.group ?? "other").toLowerCase()}`;
    meals.set(key, [...(meals.get(key) ?? []), entry]);
  }
  const parts = [...meals].map(([key, entries]) => {
    const food = listed(
      entries.map(({ item }) => clean(item.title, 60).toLowerCase()),
      8,
    );
    return key.replace(/, $/u, "") ? `${key.replace(/, $/u, "")}: ${food}` : food;
  });
  return result(
    "list",
    `Your food diary${what} ${period.label} has ${parts.length > 1 ? `${parts.slice(0, 9).join("; ")}` : (parts[0] ?? "")}.`,
    found,
    understood,
  );
};

/** "When did I last have pizza?" is in the food diary, before it is a payment to somewhere. */
export const lastEaten: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period) return undefined;
  const text = reading.full
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .slice(0, 200);
  const match =
    /^when (?:did|have) (?:i|we) (?:last )?(?:eat|eaten|have|had|drink|cook|make) (?:an? |any |some |the )?(.+?)(?: last)?$|^when was the last time (?:i|we) (?:ate|had|drank|cooked|made) (?:an? |any |some |the )?(.+)$/u.exec(
      text,
    );
  const terms = corpus.stemsOf(match?.[1] ?? match?.[2] ?? "");
  if (!match || !terms.length) return undefined;
  const { today } = corpus.calendar;
  const found = corpus.entries
    .filter((entry) => isEaten(entry) && entry.date && terms.every((term) => entry.title.has(term)))
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const [last] = found;
  if (!last) return undefined;
  context.claims.all();
  const meal = (last.item.group ?? "").toLowerCase();
  return result(
    "fact",
    `Your food diary has ${quote(titleOf(last.item), 80)} ${onDay(last.date?.day ?? "", today)}${meal ? `, for ${meal}` : ""}. That is the last time it mentions ${quote(clean(match[1] ?? match[2] ?? "", 40))}.`,
    [last],
    "Your food diary",
  );
};

/** "How long does the pear cake take?", "Is there garlic in the traybake?", "How do I make the dal?" */
export const cooking: Answerer = (context) => {
  const { corpus, reading } = context;
  const text = reading.full
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .slice(0, 200);
  const time =
    /^how (?:long|much time) (?:does|do|will|would) (?:it take to (?:make|cook|bake) )?(?:the |my |an? )?(.+?)(?: (?:take|need|take to (?:make|cook|bake)))?$/u.exec(
      text,
    )?.[1];
  const method =
    /^how (?:do|would|should|can) (?:i|you|we) (?:make|cook|bake|prepare) (?:the |my |an? )?(.+)$|^(?:what is the )?(?:method|recipe|instructions) (?:for|of) (?:the |my |an? )?(.+)$/u.exec(
      text,
    );
  const has =
    /^(?:is|are) there (?:any |an? )?(.+?) in (?:the |my |an? )?(.+)$|^(?:does|do) (?:the |my |an? )?(.+?) (?:have|contain|need|use)(?: any| an?)? (.+?)(?: in it)?$/u.exec(
      text,
    );
  const dish = time ?? method?.[1] ?? method?.[2] ?? has?.[2] ?? has?.[3] ?? "";
  const terms = corpus.stemsOf(dish);
  if (!terms.length) return undefined;
  const found = corpus.entries.filter(
    ({ item, title }) => item.kind === "recipe" && terms.every((term) => title.has(term)),
  );
  const [recipe] = found;
  if (!recipe || found.length > 1) return undefined;
  const { item } = recipe;
  const name = quote(titleOf(item), 80);
  if (time) {
    const total = fact(item, "total time")?.value;
    if (!total) return undefined;
    context.claims.all();
    const parts = ["preparation time", "cooking time"].flatMap((label) => {
      const part = fact(item, label)?.value;
      return part
        ? [`${clean(part, 40)} ${label === "preparation time" ? "to prepare" : "to cook"}`]
        : [];
    });
    return result(
      "fact",
      `${name} takes ${clean(total, 40)} in all${parts.length ? `: ${parts.join(" and ")}` : ""}.`,
      [recipe],
      "The time that a recipe takes",
    );
  }
  const list = /^Ingredients: (.+)$/mu.exec(item.text ?? "")?.[1];
  if (has) {
    const what = has[1] ?? has[4] ?? "";
    const wanted = corpus.stemsOf(what);
    if (!list || !wanted.length) return undefined;
    context.claims.all();
    const lines = list
      .split("; ")
      .filter((one) => wanted.every((term) => corpus.stemsOf(one).includes(term)));
    // "Gluten-free flour" has the word and not the thing.
    const line = lines.find((one) => !/\bfree\b|\bno\b|\bwithout\b/iu.test(one));
    return result(
      "fact",
      !line && lines[0]
        ? `The ingredients of ${name} have ${quote(lines[0], 100)}, and nothing else with ${quote(what, 40)}. I only compare words, so check the list if it matters.`
        : line
          ? `Yes: ${quote(line, 100)} is in the ingredients of ${name}.`
          : `The ingredients of ${name} don't mention ${quote(what, 40)}. I only compare words, so check the list if it matters.`,
      [recipe],
      "The ingredients of a recipe",
    );
  }
  const steps = (item.text ?? "")
    .split("\n")
    .slice((item.text ?? "").split("\n").findIndex((line) => line.startsWith("Ingredients: ")) + 1)
    .join(" ")
    .trim();
  if (!list || !steps) return undefined;
  context.claims.all();
  return result(
    "fact",
    `The recipe ${name} says: ${quote(steps, 900)}`,
    [recipe],
    "The method of a recipe",
  );
};

/** "Where did we eat in Ghent?" */
export const eatenAt: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    new RegExp(
      `^where (?:did|have) (?:i|we) (?:eat|eaten|ate|(?:have|had|go for|gone for|get|got) (?:${MEAL}|coffee|food))(?: (?:in|at|near|with) .+)?$`,
      "u",
    ),
  );
  if (!match) return undefined;
  const drop = new Set(
    corpus.stemsOf(
      "eat eaten ate have lunch dinner breakfast supper tea brunch coffee food get got",
    ),
  );
  const terms = reading.subject.filter((term) => !drop.has(term));
  const { period } = reading;
  const places = having(corpus, terms, ["place"])
    .map(({ entry }) => entry)
    .filter(
      ({ item, spans }) =>
        /food|restaurant|caf[eé]|bar/iu.test(fact(item, "category")?.value ?? "") &&
        (!period || spans.some((span) => overlaps(span, period))),
    );
  // During a trip there, or paid with its name.
  const trips = terms.length
    ? having(corpus, terms, ["trip"]).flatMap(({ entry }) => entry.spans)
    : [];
  const paid = corpus.entries.filter(
    (entry) =>
      entry.item.kind === "transaction" &&
      value(entry) < 0 &&
      /^(?:eating out|restaurants?|dining|coffee|cafes?)$/iu.test(entry.item.group ?? "") &&
      (!period || inPeriod(entry.date, period)) &&
      (!terms.length ||
        corpus.relevance(entry, terms).all ||
        trips.some(
          (span) =>
            (entry.date?.day ?? "") >= span.start.day && (entry.date?.day ?? "") <= span.lastDay,
        )),
  );
  if (!places.length && !paid.length) return undefined;
  const { today } = corpus.calendar;
  if (!terms.length && !period) {
    // Of all the years, the last few times.
    const day = (entry: Entry) => entry.date?.at ?? entry.spans.at(-1)?.start.at ?? 0;
    const coffee = /\bcoffee\b/u.test(reading.full);
    const recent = [...places, ...paid]
      .filter(
        ({ item }) =>
          !coffee ||
          /coffee|caf[eé]/iu.test(`${item.title} ${item.group ?? ""} ${item.text ?? ""}`),
      )
      .sort((a, b) => day(b) - day(a))
      .slice(0, 5);
    if (!recent.length) return undefined;
    return result(
      "list",
      `Most recently: ${listed(
        recent.map(
          (entry) =>
            `${quote(titleOf(entry.item), 80)} ${onDay(entry.date?.day ?? entry.spans.at(-1)?.start.day ?? today, today)}`,
        ),
        5,
      )}.`,
      recent,
      "The last places you went to eat or drink",
    );
  }
  return result(
    "list",
    [
      places.length
        ? `Places you went to eat: ${listed(places.map(({ item, spans }) => `${quote(titleOf(item), 80)} ${onDay(spans[0]?.start.day ?? today, today)}`))}.`
        : "",
      paid.length
        ? `${places.length ? "You also paid" : "You paid"} for eating out at ${listed(
            paid.map(
              (entry) =>
                `${quote(titleOf(entry.item), 80)} (${written(totals([entry]))}, ${onDay(entry.date?.day ?? "", today).replace(/^on /u, "")})`,
            ),
            6,
          )}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    [...places, ...paid],
    `${capital("where you ate")}${during(period)}`,
  );
};
