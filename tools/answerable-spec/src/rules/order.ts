// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import type { Finding } from "../model.ts";
import { ANS, RDF } from "../names.ts";

const GIVES_WAY = `${ANS}givesWayTo`;

/** Rules that give way to themselves, directly or through others, and targets that are no rule. */
export function circles(data: Store): Finding[] {
  const next = (rule: string) => data.getObjects(rule, GIVES_WAY, null).map((term) => term.value);
  return data.getSubjects(GIVES_WAY, null, null).flatMap(({ value: where }) => {
    const reached = new Set(next(where));
    for (const each of reached) for (const further of next(each)) reached.add(further);
    return [
      ...(reached.has(where) ? [{ where, what: "gives way to itself" }] : []),
      ...next(where)
        .filter((rule) => !data.countQuads(rule, `${RDF}type`, `${ANS}CheckRule`, null))
        .map((rule) => ({ where, what: `gives way to ${rule}, which is not a check rule` })),
    ];
  });
}

/** Applicabilities that both cover and exclude one version. */
export function disputedVersions(data: Store): Finding[] {
  return data
    .getQuads(null, `${ANS}coversVersion`, null, null)
    .filter(({ subject, object }) =>
      data.countQuads(subject, `${ANS}excludesVersion`, object, null),
    )
    .map(({ subject, object }) => ({
      where: subject.value,
      what: `both covers and excludes ${object.value}`,
    }));
}

/** Pairs of rules that have an order in one place and no order in another. */
export function disputedOrders(data: Store): Finding[] {
  return data
    .getQuads(null, `${ANS}noOrderWith`, null, null)
    .filter(
      ({ subject, object }) =>
        data.countQuads(subject, GIVES_WAY, object, null) ||
        data.countQuads(object.value, GIVES_WAY, subject, null),
    )
    .map(({ subject, object }) => ({
      where: subject.value,
      what: `has no order with ${object.value}, and one of the two gives way to the other`,
    }));
}
