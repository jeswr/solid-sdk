// AUTHORED-BY Claude Opus 5.6
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { type PrincipalModes, readAccessModes } from "@jeswr/pod-access/roles";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { Authorization } from "@solid/object";
import { DataFactory, type Store } from "n3";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";
import { ShareError } from "../../../../shell/share/types";
import { serializeTurtle } from "../../../docs/lib/model/rdf-io";
import { privateAcl } from "../../../drive/lib/client/access";

const ACL = "http://www.w3.org/ns/auth/acl#";
/** What someone may do with a presentation's comments. Viewers don't see them. */
export type CommentRole = "commenter" | "editor";
export type CommentRoles = ReadonlyMap<string, CommentRole>;

/**
 * Where a presentation's comments are kept: a folder of their own beside it. No part of the address
 * starts with a dot, as nobody may be let into such a folder when the pod is where they sign in.
 */
export function commentsFolder(deck: string): string {
  const name = deck.slice(deck.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
  return new URL(`comments/${name}/`, deck).href;
}

class Rule extends Authorization {
  static add(
    dataset: Store,
    folder: string,
    scope: "accessTo" | "default",
    agents: readonly string[],
    modes: readonly string[],
  ) {
    if (!agents.length) return;
    const rule = new Rule(DataFactory.blankNode(), dataset, DataFactory);
    rule.type.add(`${ACL}Authorization`);
    SetFrom.subjectPredicate(rule, ACL + scope, NamedNodeAs.string, NamedNodeFrom.string).add(
      folder,
    );
    for (const agent of agents) rule.agent.add(agent);
    for (const mode of modes) rule.mode.add(ACL + mode);
  }
}

/**
 * Who, besides the owner, reaches a presentation's comments. Editors can change them; commenters
 * can read them and add their own (Append on the folder, Read inside it). The folder's access
 * document is written as one, so nobody is ever left with half of what was meant.
 */
export class CommentAccess {
  readonly folder: string;
  private readonly fetch: typeof fetch;
  constructor(
    private readonly session: Pick<PodSession, "fetch" | "webId" | "storageUrl">,
    private readonly deck: string,
  ) {
    this.folder = commentsFolder(deck);
    this.fetch = refuseRedirects(wacView(session.fetch, session.storageUrl));
  }
  /** The rules `read` found, until they are changed. */
  private seen: string | null | undefined;
  private modes(url: string) {
    const { webId, storageUrl } = this.session;
    return readAccessModes(url, {
      fetch: this.fetch,
      root: storageUrl,
      model: "wac",
      kind: url.endsWith("/") ? "folder" : "resource",
    }).then(({ resource, ...rest }) => ({
      ...rest,
      others: resource.flatMap(({ agent, modes }: PrincipalModes) =>
        agent.type === "webid" && agent.id !== webId ? [{ webId: agent.id, modes }] : [],
      ),
    }));
  }
  private async exists(): Promise<boolean> {
    const response = await this.fetch(this.folder, { method: "HEAD", cache: "no-store" });
    if (response.status === 404) return false;
    if (!response.ok) throw new ShareError(response.status === 403 ? "forbidden" : "network");
    return true;
  }
  /** Which rules the folder has now, to change exactly those; null when it has none of its own. */
  private async rules(): Promise<string | null> {
    const current = await this.fetch(`${this.folder}.acl`, { cache: "no-store" });
    if (current.status === 404) return null;
    const etag = current.headers.get("etag");
    if (!current.ok || !etag) throw new ShareError("unsupported");
    return etag;
  }
  async read(): Promise<CommentRoles> {
    this.seen = undefined;
    if (!(await this.exists())) return new Map();
    this.seen = await this.rules();
    const { others, governedBy } = await this.modes(this.folder);
    if (governedBy !== this.folder) return new Map();
    const roles = new Map<string, CommentRole>();
    for (const { webId, modes } of others)
      if (modes.includes("write")) roles.set(webId, "editor");
      else if (modes.includes("append")) roles.set(webId, "commenter");
    return roles;
  }
  /**
   * Gives exactly these people access, and makes the folder first if there is none yet. Refused if
   * someone changed the rules since `read`, so a person removed elsewhere is never let back in.
   */
  async write(roles: CommentRoles): Promise<void> {
    if (!(await this.exists())) {
      if (!roles.size) return;
      const made = await this.fetch(this.folder, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-none-match": "*" },
        body: "",
      });
      // Another window may have made it meanwhile.
      if (!made.ok && made.status !== 412 && made.status !== 409)
        throw new ShareError(made.status === 403 ? "forbidden" : "network");
    }
    const { folder } = this;
    const people = (role: CommentRole) =>
      [...roles].filter(([, held]) => held === role).map(([webId]) => webId);
    const dataset = privateAcl(folder, this.session.webId);
    for (const scope of ["accessTo", "default"] as const) {
      Rule.add(dataset, folder, scope, people("editor"), ["Read", "Write", "Append"]);
      Rule.add(
        dataset,
        folder,
        scope,
        people("commenter"),
        scope === "accessTo" ? ["Read", "Append"] : ["Read"],
      );
    }
    const etag = this.seen === undefined ? await this.rules() : this.seen;
    this.seen = undefined;
    const written = await this.fetch(`${folder}.acl`, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        ...(etag === null ? { "if-none-match": "*" } : { "if-match": etag }),
      },
      body: await serializeTurtle(dataset),
    });
    if (written.status === 412) throw new ShareError("conflict");
    if (!written.ok) throw new ShareError(written.status === 403 ? "forbidden" : "network");
  }
  /**
   * Before the owner's first comment on a presentation shared earlier: its editors get to see
   * the comments too. Afterwards the folder has rules of its own, and sharing keeps them up to date.
   */
  async start(): Promise<void> {
    // A folder without its own rules is left from an attempt that failed halfway.
    if ((await this.exists()) && (await this.rules()) !== null) return;
    const { others } = await this.modes(this.deck);
    await this.write(
      new Map(
        others.flatMap(({ webId, modes }) =>
          modes.includes("write") ? [[webId, "editor"] as const] : [],
        ),
      ),
    );
  }
}
