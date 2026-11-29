// AUTHORED-BY Codex GPT-6

import { loadProfileText } from "../engine/load.js";
import { packageText } from "../platform/index.js";

// Read through the platform seam so the browser build uses the embedded copy.
export const MORTGAGE_PROFILE = loadProfileText(
  "profiles/mortgage.json",
  packageText("profiles/mortgage.json"),
);
export const MORTGAGE_CONTENT = {
  vocabulary: MORTGAGE_PROFILE.vocabulary,
  reliance: {
    id: "urn:profile:mortgage:reliance",
    rules: MORTGAGE_PROFILE.claims.map((claim) => ({
      id: `urn:profile:mortgage:${claim.kind}`,
      claimType: claim.kind,
      methods: claim.methods,
      maxAgeDays: claim.maxAgeDays,
      text: `Mortgage reliance for ${claim.kind}`,
    })),
  },
  identifiers: MORTGAGE_PROFILE.identifiers,
  purposes: Object.fromEntries(MORTGAGE_PROFILE.purposes.map((p) => [p.id, p.claims])),
};
