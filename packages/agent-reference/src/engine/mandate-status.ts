// AUTHORED-BY Claude Opus 5.6
/**
 * The places scenario principals publish their signed mandate status (`mandate-signed` 0.2).
 * Each place signs an answer when it is asked, with the key that signed the mandate.
 */
import { digestOf } from "../core/canonical.js";
import { type OwnerMandate, signMandate } from "../mechanisms/mandate.js";
import { signMandateStatus } from "../mechanisms/mandate-status-answer.js";
import type { DocumentResolver } from "../mechanisms/organizations.js";
import { type RepresentationStatement, signStatement, TYP } from "../mechanisms/statements.js";
import type { Cast } from "../scenarios/common.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import type { Scenario } from "./schema.js";

type Declared = NonNullable<Scenario["mandateStatusAnswers"]>;
type Change = Declared["changes"][number]["kind"];

const ANSWER_MS = 60_000;

export const mandateStatusPlace = (agent: string) => `https://mandate-status.example/${agent}`;

/** What version 0.2 adds to an authored mandate: the agent's key, and the place to ask. */
export function withStatusPlace(
  mandate: OwnerMandate,
  agent: string,
  actorKid: string,
  declared: Declared,
): OwnerMandate {
  return {
    ...mandate,
    actorKid,
    ...(declared.withoutPlace.includes(agent) ? {} : { statusPlace: mandateStatusPlace(agent) }),
  };
}

export class MandateStatusPlaces {
  private readonly mandates = new Map<string, { agent: string; digest: string }>();
  private readonly changes = new Map<string, Change>();
  private readonly last = new Map<string, { jws: string; madeAt: string }>();

  constructor(
    private readonly cast: Cast,
    private readonly now: () => Date,
  ) {}

  /** Sign each agent's mandate again in the 0.2 form, and show it inside the representation. */
  async install(declared: Declared): Promise<void> {
    for (const [id, agent] of this.cast.agents) {
      const mandate = withStatusPlace(
        decodeCompactPayload(agent.mandateJws) as unknown as OwnerMandate,
        id,
        agent.actorKey.kid,
        declared,
      );
      const mandateJws = await signMandate(agent.ownerKey, mandate);
      const representation = decodeCompactPayload(
        agent.representationJws,
      ) as unknown as RepresentationStatement;
      this.cast.agents.set(id, {
        ...agent,
        mandateJws,
        representationJws: await signStatement(agent.ownerKey, TYP.representation, {
          ...representation,
          mandate: mandateJws,
        }),
      });
      if (mandate.statusPlace)
        this.mandates.set(mandate.statusPlace, { agent: id, digest: digestOf(mandate) });
    }
  }

  change(agent: string, kind: Change): void {
    // A withdrawn mandate does not come back, but its place can still repeat an old answer.
    this.changes.set(agent, kind);
  }

  resolver(asked: (agent: string, says: string) => void): DocumentResolver {
    return {
      resolve: async (place) => {
        const mandate = this.mandates.get(place);
        const change = mandate && this.changes.get(mandate.agent);
        if (!mandate || change === "unreachable") {
          if (mandate) asked(mandate.agent, "does not answer");
          return undefined;
        }
        const earlier = this.last.get(mandate.agent);
        if (change === "earlier" && earlier) {
          asked(mandate.agent, `repeats the answer signed at ${time(earlier.madeAt)}: in force`);
          return earlier.jws;
        }
        const madeAt = this.now().toISOString();
        const validUntil = new Date(this.now().getTime() + ANSWER_MS).toISOString();
        const { identity, ownerKey } = this.cast.get(mandate.agent);
        const withdrawn = change === "withdrawn";
        const jws = await signMandateStatus(ownerKey, {
          type: "MandateStatusAnswer",
          issuer: identity.party,
          mandate: mandate.digest,
          withdrawn,
          madeAt,
          validUntil,
        });
        this.last.set(mandate.agent, { jws, madeAt });
        asked(
          mandate.agent,
          `answers: ${withdrawn ? "withdrawn" : "in force"}, signed at ${time(madeAt)}, expires at ${time(validUntil)}`,
        );
        return jws;
      },
    };
  }
}

const time = (at: string) => `${at.slice(11, 19)} UTC`;
