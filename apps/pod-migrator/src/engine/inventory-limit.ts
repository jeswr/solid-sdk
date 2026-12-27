// AUTHORED-BY GPT-6.3 Astra
/** The upper bound of the shared source inventory. A move must fit the next inventory too. */
export const MAX_ITEMS = 65_533;
export class InventoryLimitError extends Error {
  constructor(side: "old" | "new", limit = MAX_ITEMS) {
    super(
      `This app can check up to ${limit} files and folders in the ${side} pod. ${side === "new" ? "The new pod must fit that check after the move too. Leave out some folders or choose another pod." : "There are too many to make a safe plan."}`,
    );
  }
}
export function checkCapacity(count: number, limit = MAX_ITEMS) {
  if (count > limit) throw new InventoryLimitError("new", limit);
}
