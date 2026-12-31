// AUTHORED-BY GPT-6.3 Astra
/** A named editor may POST one drawing at a time. Even the list of earlier
 * drawings is private. No rule for an editor applies to a child. */
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { serializeTurtle } from "@jeswr/solid-docs";
import { AclResource } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { isStrongEtag } from "@/lib/strong-etag";
import { wacView } from "@/lib/wac-view";
import { ShareError } from "@/shell/share/types";
import { VerifiedWacSharingAdapter, wacOnlyFetch } from "@/shell/share/verified-wac-adapter";
import { ACL, ScopedAuthorization } from "@/shell/share/wac-rules";
import { privateAcl } from "../../drive/lib/client/access";
import { sameGraph } from "../../drive/lib/client/rdf";
import { boundedText } from "./drawing-io";
import { versionsOf } from "./versions";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];
const unsupported = () => new ShareError("dependents-unavailable");

/** Only the exact owner policy installed by the verified adapter, plus our own
 * separate grants. Do not reinterpret or replace a person's custom policy. */
function policy(folder: string, owner: string, editors: Set<string>): Store {
  const data = privateAcl(folder, owner);
  for (const agent of editors) {
    const rule = new ScopedAuthorization(DataFactory.blankNode(), data, DataFactory);
    rule.type.add(`${ACL}Authorization`);
    rule.accessTo = folder;
    rule.agent.add(agent);
    rule.mode.add(`${ACL}Append`);
  }
  return data;
}

export async function setVersionAccess(
  session: Session,
  descriptor: string,
  person: string,
  allow: boolean,
  signal: AbortSignal,
  /** A second tab can withdraw an invitation while this folder is being made. */
  stillInvited?: (check: AbortSignal) => Promise<boolean>,
) {
  const folder = assertWithinPodScope(session.storageUrl, versionsOf(descriptor));
  if (person === session.webId || safeHttpIri(person) !== person) throw unsupported();
  const acl = `${folder}.acl`;
  const http = wacOnlyFetch(wacView(session.fetch, session.storageUrl));
  const options = { cache: "no-store" as const, signal };
  const discover = async () => {
    const head = await http(folder, { ...options, method: "HEAD" });
    if (head.status === 404) return false;
    if (!head.ok || !head.headers.get("link")?.includes(`<${acl}>; rel="acl"`)) throw unsupported();
    return true;
  };
  if (!(await discover())) {
    if (!allow) return;
    const result = await http(folder, {
      ...options,
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        "if-none-match": "*",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
    });
    if (!result.ok || !(await discover())) throw unsupported();
  }
  const read = async () => {
    const result = await http(acl, { ...options, headers: { accept: "text/turtle" } });
    if (result.status === 404) return;
    const etag = result.headers.get("etag");
    if (!result.ok || !isStrongEtag(etag)) throw unsupported();
    const graph = await parseRdf(
      await boundedText(result.body, acl, 128 * 1024),
      result.headers.get("content-type"),
      { baseIRI: acl },
    );
    const editors = new Set<string>();
    for (const rule of new AclResource(graph, DataFactory).authorizations) {
      const [agent] = rule.agent;
      if (agent && agent !== session.webId) editors.add(agent);
    }
    if (!sameGraph(policy(folder, session.webId, editors), graph)) throw unsupported();
    return { editors, etag };
  };
  let current = await read();
  if (!current) {
    if (!allow) return;
    // Only bootstrap if this folder can be separated from its parent without
    // displacing anybody. This also verifies the ACL endpoint again.
    await new VerifiedWacSharingAdapter(session).load(folder, signal);
    current = await read();
    if (!current) throw unsupported();
  }
  const { editors, etag } = current;
  if (editors.has(person) === allow) return;
  if (allow) editors.add(person);
  else editors.delete(person);
  const body = await serializeTurtle(policy(folder, session.webId, editors));
  if (!(await discover())) throw unsupported();
  if (allow && stillInvited && !(await stillInvited(signal))) return;
  signal.throwIfAborted();
  // A lost response is settled by reading the exact policy back. Never retry
  // over a later change of role from another tab. Once sent, the verification
  // has its own lifetime even if the person closes the sharing dialog.
  options.signal = AbortSignal.timeout(15_000);
  await http(acl, {
    ...options,
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": etag },
    body,
  }).catch(() => {});
  if (!(await discover()) || (await read())?.editors.has(person) !== allow) throw unsupported();
  // The invitation could have been withdrawn in the time the PUT spent in
  // transit, before the other tab could see anything here to take back.
  if (allow && stillInvited && !(await stillInvited(options.signal)))
    await setVersionAccess(session, descriptor, person, false, options.signal);
}
