// AUTHORED-BY Claude Opus 5.6
/**
 * The places scenario principals publish their signed mandate status (`mandate-signed` 0.2).
 * Each place signs an answer when it is asked: with the status key that the mandate names, held
 * by another party, or else with the key that signed the mandate.
 */
import type { JWK } from "jose";
import { digestOf } from "../core/canonical.js";
import type { SigningKey } from "../mechanisms/jws.js";
import { type OwnerMandate, signMandate } from "../mechanisms/mandate.js";
import { signMandateStatus } from "../mechanisms/mandate-status-answer.js";
import type { DocumentResolver } from "../mechanisms/organizations.js";
import { type RepresentationStatement, signStatement, TYP } from "../mechanisms/statements.js";
import { statusKeySchema } from "../mechanisms/status-key.js";
import { testKey } from "../reference/keys.js";
import type { Cast } from "../scenarios/common.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import type { Scenario } from "./schema.js";

type Declared = NonNullable<Scenario["mandateStatusAnswers"]>;
type Change = Declared["changes"][number]["kind"];

const ANSWER_MS = 60_000;

/** The label of the key that a party holds for other principals' mandate status, only. */
export const statusKeyLabel = (holder: string) => `engine/${holder}/status`;

export const mandateStatusPlace = (agent: string) => `https://mandate-status.example/${agent}`;

/** What version 0.2 adds to an authored mandate: the agent's key, whom to ask and where. */
export function withStatusPlace(
  mandate: OwnerMandate,
  agent: string,
  actorKid: string,
  declared: Declared,
  statusKey?: JWK,
): OwnerMandate {
  return {
    ...mandate,
    actorKid,
    ...(declared.withoutPlace.includes(agent) ? {} : { statusPlace: mandateStatusPlace(agent) }),
    ...(statusKey ? { statusKey: statusKeySchema.parse(statusKey) } : {}),
  };
}

export class MandateStatusPlaces {
  private readonly mandates = new Map<string, { agent: string; digest: string }>();
  /** Who holds the status key of each agent's mandate, where it names one. */
  private readonly holders = new Map<string, { holder: string; key: SigningKey }>();
  private readonly changes = new Map<string, Change>();
  private readonly last = new Map<string, { jws: string; madeAt: string }>();

  constructor(
    private readonly cast: Cast,
    private readonly now: () => Date,
  ) {}

  /** Sign each agent's mandate again in the 0.2 form, and show it inside the representation. */
  async install(declared: Declared): Promise<void> {
    for (const { agent, holder } of declared.statusKeys)
      this.holders.set(agent, { holder, key: await testKey(statusKeyLabel(holder)) });
    for (const [id, agent] of this.cast.agents) {
      const mandate = withStatusPlace(
        decodeCompactPayload(agent.mandateJws) as unknown as OwnerMandate,
        id,
        agent.actorKey.kid,
        declared,
        this.holders.get(id)?.key.publicJwk,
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

  resolver(
    asked: (agent: string, says: string) => void,
    name: { principal: (agent: string) => string; holder: (party: string) => string },
  ): DocumentResolver {
    return {
      resolve: async (place) => {
        const mandate = this.mandates.get(place);
        const change = mandate && this.changes.get(mandate.agent);
        // A principal who has the key signs the withdrawal; every other answer is the holder's.
        const by = mandate && change !== "withdrawn" ? this.holders.get(mandate.agent) : undefined;
        if (!mandate || change === "unreachable" || (change === "key-lost" && !by)) {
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
        const withdrawn = change === "withdrawn" || change === "key-lost";
        const jws = await signMandateStatus(by?.key ?? ownerKey, {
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
          `answers: ${withdrawn ? "withdrawn" : "in force"}, signed by ${
            by ? `${name.holder(by.holder)} with the status key` : name.principal(mandate.agent)
          } at ${time(madeAt)}, expires at ${time(validUntil)}`,
        );
        return jws;
      },
    };
  }
}

const time = (at: string) => `${at.slice(11, 19)} UTC`;
