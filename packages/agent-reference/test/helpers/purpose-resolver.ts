// AUTHORED-BY Claude Opus 5.6 (sst-ans.278)
import {
  type Resolution,
  type SourceQuery,
  TrustResolver,
  type TrustResolverOptions,
} from "../../src/trust/resolver.js";

/** Accepts a source only while it is relied on for `purpose`. */
export class PurposeResolver extends TrustResolver {
  constructor(
    options: TrustResolverOptions,
    private readonly purpose: string,
  ) {
    super(options);
  }

  override resolveSource(input: SourceQuery): Resolution {
    const answer = super.resolveSource(input);
    return input.purpose === this.purpose ? answer : { ...answer, outcome: "not-accepted" };
  }
}
