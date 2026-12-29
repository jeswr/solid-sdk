// AUTHORED-BY Claude Opus 5.6
import type { DiaryDraft, DiaryEntry } from "./diary";

type Meal = Extract<DiaryEntry, { kind: "meal" }>;
type Symptom = Extract<DiaryEntry, { kind: "symptom" }>;
const HOUR = 3_600_000;
const isMeal = (entry: DiaryEntry): entry is Meal => entry.kind === "meal";
const named = (foods: readonly string[]) =>
  foods
    .map((food) => food.trim().toLowerCase())
    .sort()
    .join("\u0000");
/** Meals logged at least twice, the most frequent first, each as it was last logged. */
export function commonMeals(entries: readonly DiaryEntry[], limit = 4): Meal[] {
  const groups = new Map<string, { meal: Meal; count: number }>();
  for (const meal of entries.filter(isMeal)) {
    const key = named(meal.foods);
    const group = groups.get(key);
    groups.set(key, {
      count: (group?.count ?? 0) + 1,
      meal: group && group.meal.at >= meal.at ? group.meal : meal,
    });
  }
  return [...groups.values()]
    .filter(({ count }) => count > 1)
    .sort((a, b) => b.count - a.count || b.meal.at.getTime() - a.meal.at.getTime())
    .slice(0, limit)
    .map(({ meal }) => meal);
}
/**
 * The same meal at another time. Its foods and what they are known to contain are repeated. The
 * note, an exposure suspected on that one occasion and a claim of being free of something are not.
 */
export function repeatMeal(meal: Meal, at: Date): DiaryDraft {
  return {
    kind: "meal",
    at,
    note: "",
    foods: [...meal.foods],
    ingredients: meal.ingredients,
    tags: [...meal.tags],
    ...(meal.items ? { items: meal.items.map(({ id: _, ...item }) => item) } : {}),
    exposures: (meal.exposures ?? []).filter(
      ({ exposureLevel }) => exposureLevel !== "possible-undeclared" && exposureLevel !== "absent",
    ),
  };
}

export interface CoOccurrence {
  /** Foods or tags that were always logged together, as one. */
  foods: string[];
  symptomType: Symptom["symptomType"];
  followed: number;
  meals: number;
  otherFollowed: number;
  otherMeals: number;
}
/** Below these, a handful of meals would be read as a pattern. */
const FEWEST_FOLLOWED = 3;
const FEWEST_MEALS = 4;
const SMALLEST_GAP = 0.25;
/**
 * The foods a symptom followed clearly more often than it followed other meals. Counting only
 * meals followed by a symptom would put every everyday food at the top.
 */
export function strongestPatterns(
  entries: readonly DiaryEntry[],
  minHours: number,
  maxHours: number,
  now: Date,
  limit = 3,
): CoOccurrence[] {
  // A meal counts once its whole window has passed.
  const meals = entries
    .filter(isMeal)
    .filter((meal) => meal.at.getTime() + maxHours * HOUR <= now.getTime());
  const symptoms = entries.filter(
    (entry): entry is Symptom => entry.kind === "symptom" && entry.at <= now,
  );
  const withFood = new Map<string, Set<Meal>>();
  for (const meal of meals)
    for (const food of meal.foods.map((name) => name.trim().toLowerCase()).filter(Boolean))
      withFood.set(food, (withFood.get(food) ?? new Set()).add(meal));
  const groups = new Map<string, { foods: string[]; meals: Set<Meal> }>();
  for (const [food, set] of withFood) {
    const key = [...set].map(({ url }) => url).join("\n");
    const group = groups.get(key);
    if (group) group.foods.push(food);
    else groups.set(key, { foods: [food], meals: set });
  }
  const found: CoOccurrence[] = [];
  for (const symptomType of new Set(symptoms.map((symptom) => symptom.symptomType))) {
    const times = symptoms
      .filter((symptom) => symptom.symptomType === symptomType)
      .map(({ at }) => at.getTime());
    const followed = new Set(
      meals.filter(({ at }) =>
        times.some(
          (time) =>
            time - at.getTime() >= minHours * HOUR && time - at.getTime() <= maxHours * HOUR,
        ),
      ),
    );
    for (const { foods, meals: own } of groups.values()) {
      const count = [...own].filter((meal) => followed.has(meal)).length;
      const others = meals.length - own.size;
      if (count < FEWEST_FOLLOWED || own.size < FEWEST_MEALS || others < FEWEST_MEALS) continue;
      const otherFollowed = followed.size - count;
      if (count / own.size - otherFollowed / others < SMALLEST_GAP) continue;
      found.push({
        foods,
        symptomType,
        followed: count,
        meals: own.size,
        otherFollowed,
        otherMeals: others,
      });
    }
  }
  const gap = (row: CoOccurrence) => row.followed / row.meals - row.otherFollowed / row.otherMeals;
  return found
    .sort(
      (a, b) => gap(b) - gap(a) || b.meals - a.meals || a.symptomType.localeCompare(b.symptomType),
    )
    .slice(0, limit);
}

/** The diagnosis itself. "Suspected coeliac disease" or "coeliac disease in the family" is not. */
const COELIAC = /^(?:coeliac|cœliac|celiac)(?: disease| sprue)?$/i;
/** Whether somebody keeps coeliac disease among their own conditions. */
export function hasCoeliacDisease(conditions: readonly { name: string }[]): boolean {
  return conditions.some(({ name }) => COELIAC.test(name.trim()));
}
