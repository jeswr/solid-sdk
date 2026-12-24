// AUTHORED-BY Claude Opus 5.6
// The people of the PodSpaces journeys, with accounts on this machine's stand-ins.
import { openAccount } from "../../test/css/account.js";
import { playedHosts } from "../../test/css/auth.js";
import { ID_ORIGIN, LOGIN_ORIGIN, type PodSpaces, STORAGE_ORIGIN } from "./podspaces.js";
import { COMMUNITY_ORIGIN, communityPod } from "./solidcommunity.js";

for (const origin of [ID_ORIGIN, LOGIN_ORIGIN, STORAGE_ORIGIN, COMMUNITY_ORIGIN])
  playedHosts.add(new URL(origin).hostname);

export interface Person {
  webId: string;
  login: { email: string; password: string };
  /** What this person can do from outside the app. */
  fetch: typeof fetch;
}

/** Someone with a PodSpaces account. `visits` are the new pods they may ask for something. */
export async function podSpacesPerson(
  service: PodSpaces,
  name: string,
  visits: string[],
): Promise<Person> {
  const webId = service.person(name);
  const account = await openAccount(`${LOGIN_ORIGIN}/`, service.fetch, name);
  await account.linkWebId(webId, (proof, link) => service.prove(webId, proof, link));
  const origins = [STORAGE_ORIGIN, ...visits.map((visit) => communityPod(visit))];
  const session = await account.session(webId, origins);
  return { webId, login: account.login, fetch: session.fetch };
}

/** Someone who has just made an account and a pod on solidcommunity.net, with its own form. */
export async function communityPerson(
  fetcher: typeof fetch,
  name: string,
): Promise<Person & { pod: string }> {
  const account = await openAccount(`${COMMUNITY_ORIGIN}/`, fetcher, name);
  const made = await account.createPod({});
  const pod = communityPod(name);
  const webId = `${pod}profile/card#me`;
  if (made.pod !== pod || made.webId !== webId) throw new Error("The new pod is not at its name");
  const session = await account.session(webId, [pod]);
  return { webId, login: account.login, fetch: session.fetch, pod };
}
