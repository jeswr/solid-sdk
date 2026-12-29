// AUTHORED-BY GPT-6.3 Astra
/** Preserve the internal diagnostic for engine consumers. The screen uses the reason and path. */
export class PlanBlock extends TypeError {
  constructor(
    readonly reason:
      | "content-version"
      | "access-version"
      | "permissions"
      | "control"
      | "complex"
      | "choice"
      | "stale"
      | "parent",
    readonly resourceUrl: string,
    message: string,
  ) {
    super(message);
  }
}
