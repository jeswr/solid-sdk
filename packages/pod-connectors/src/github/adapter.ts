// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * GitHub → Work & education. `/user` (profile, as `foaf:OnlineAccount`) +
 * `/user/repos` (as `schema:SoftwareSourceCode`). Snapshot semantics — the
 * repos endpoint has no change cursor, so every import rewrites the
 * collection (idempotent by construction).
 *
 * Live-mode honesty: GitHub OAuth apps do NOT support secretless PKCE — the
 * code→token exchange requires the client secret, so live mode needs the
 * maintainer's token proxy as well as the client id.
 */
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import type { RunLimits } from "../core/budget.js";
import { IntegrationSyncError } from "../core/errors.js";
import { getJson } from "../core/fixture-fetch.js";
import { copyDataset } from "../core/incremental.js";
import { Provenance } from "../core/provenance.js";
import { arr, optionalDate, optionalText, SkipCounter } from "../core/safe.js";
import type { ImportContext, ImportOutcome, IntegrationAdapter } from "../core/types.js";
import { CLASSES, OnlineAccount, SoftwareSourceCode } from "../core/vocab.js";
import { GITHUB_FIXTURES, type GitHubRepo, type GitHubUser } from "./fixtures.js";
import { vocabMap } from "./vocab-map.js";

const ID = "github";
const API = "https://api.github.com";
const SCOPES = ["read:user", "repo"] as const;

export interface GithubAdapterOptions {
  /**
   * The token is a key the person made and pasted in, which may see fewer repositories than the
   * last one, or belong to someone else. GitHub then answers 404 for a repository the key cannot
   * see, so nothing it leaves out is taken as deleted: stored repositories stay, and a key for
   * another account is refused before anything is written.
   */
  readonly accessKey?: boolean;
}

/** Create an adapter with host-selected per-run source limits. */
export function createGithubAdapter(
  limits?: RunLimits,
  { accessKey = false }: GithubAdapterOptions = {},
): IntegrationAdapter {
  return {
    limits: limits && { ...limits },
    vocabMap,
    metadata: {
      id: ID,
      name: "GitHub",
      tier: "A",
      authKind: "oauth-pkce",
      scopes: SCOPES,
      categories: ["work-education"],
      whatYouGet: "Your developer profile and your repositories, filed under Work & education.",
      requirements: [
        "Register an OAuth App at github.com/settings/developers.",
        "Add <app-origin>/oauth-callback.html as the Authorization callback URL.",
        "Set NEXT_PUBLIC_GITHUB_CLIENT_ID.",
        "GitHub's token endpoint requires the client secret (no public PKCE): deploy the token-exchange proxy and set NEXT_PUBLIC_GITHUB_TOKEN_PROXY.",
      ],
    },
    oauth: {
      clientId: undefined,
      authorizationEndpoint: "https://github.com/login/oauth/authorize",
      tokenEndpoint: "https://github.com/login/oauth/access_token",
      scopes: SCOPES,
      tokenExchange: "proxy",
      tokenProxyUrl: undefined,
    },
    apiHeaders: { accept: "application/vnd.github+json" },
    fixtures: () => GITHUB_FIXTURES,

    async import(ctx: ImportContext): Promise<ImportOutcome> {
      const budget = ctx.budget;
      const skipped = new SkipCounter();

      ctx.progress({ label: "Fetching your GitHub profile…", done: 0, total: 2 });
      const user = (await getJson<GitHubUser>(ID, ctx.api, `${API}/user`, undefined)) ?? {};
      budget.items(1);

      const profileDoc = ctx.resolve("work/profile.ttl");
      const profile = new Store();
      const account = new OnlineAccount(`${profileDoc}#account`, profile, DataFactory).mark();
      const login = optionalText(user.login);
      if (accessKey) await refuseOtherAccount(ctx, login, optionalDate(user.created_at));
      account.accountName = login;
      account.name = optionalText(user.name) ?? login;
      // description, html_url, bio are all commonly null on the live API.
      account.description = optionalText(user.bio);
      account.sourceUrl = optionalText(user.html_url);
      account.accountServiceHomepage = "https://github.com/";
      account.dateCreated = optionalDate(user.created_at);
      await ctx.write({
        slug: "work/profile.ttl",
        category: "work-education",
        forClass: CLASSES.OnlineAccount,
        dataset: profile,
        sourceUrl: `${API}/user`,
        // Companion doc: it rides along in the registered work container —
        // registering OnlineAccount would misfile GitHub under Social.
        skipRegistration: true,
      });

      ctx.progress({ label: "Fetching your repositories…", done: 1, total: 2 });
      const repos: (GitHubRepo | null)[] = [];
      const seen = new Set<number>();
      for (let page = 1; ; page += 1) {
        const batch = arr(
          await getJson<GitHubRepo[] | null>(
            ID,
            ctx.api,
            // Pushes must not move unseen repositories ahead of a page already read.
            `${API}/user/repos?sort=created&direction=asc&per_page=100&page=${page}`,
            undefined,
          ),
        );
        budget.items(batch.length);
        const previousSize = seen.size;
        let identified = 0;
        for (const repo of batch) {
          if (repo?.id !== undefined && repo.id !== null) {
            identified += 1;
            if (seen.has(repo.id)) continue;
            seen.add(repo.id);
          }
          repos.push(repo);
        }
        if (identified > 0 && seen.size === previousSize) {
          throw new IntegrationSyncError(
            ID,
            "The platform returned a non-advancing repository page.",
          );
        }
        if (batch.length < 100) break;
      }

      const reposDoc = ctx.resolve("work/repositories.ttl");
      const previous = copyDataset(await ctx.read("work/repositories.ttl"));
      // A deletion can shift an unseen repository into a numbered page already read.
      // Verify omissions before replacing the snapshot; only a 404 confirms removal.
      // An access key cannot confirm one: a repository it may not see is a 404 too.
      const kept = accessKey
        ? [...previous.getSubjects(null, null, null)]
            .map(({ value }) => value)
            .filter((subject) => {
              const id = /#repo-(\d+)$/.exec(subject)?.[1];
              return id !== undefined && !seen.has(Number(id));
            })
        : [];
      for (const subject of accessKey ? [] : previous.getSubjects(null, null, null)) {
        if (subject.termType !== "NamedNode") continue;
        const previousRepo = new SoftwareSourceCode(subject.value, previous, DataFactory);
        if (!previousRepo.types.has(CLASSES.SoftwareSourceCode)) continue;
        const identifier = previousRepo.identifier;
        if (!identifier || !/^\d+$/.test(identifier)) continue;
        const id = Number(identifier);
        if (!Number.isSafeInteger(id) || seen.has(id)) continue;
        seen.add(id);
        const url = `${API}/repositories/${id}`;
        let repo: GitHubRepo | null;
        try {
          repo = await getJson<GitHubRepo | null>(
            ID,
            async (input, init) => {
              const response = await ctx.api(input, init);
              // getJson maps errors (including 429); verification requires exactly 200.
              if (response.ok && response.status !== 200) {
                throw new IntegrationSyncError(
                  ID,
                  `The platform answered ${response.status} for ${url}.`,
                  { url, status: response.status },
                );
              }
              return response;
            },
            url,
            undefined,
          );
        } catch (error) {
          if (error instanceof IntegrationSyncError && error.status === 404) continue;
          throw error;
        }
        budget.items(1);
        if (!repo || repo.id !== id) {
          throw new IntegrationSyncError(ID, "The platform returned an invalid repository.", {
            url,
          });
        }
        repos.push(repo);
      }

      const dataset = new Store();
      for (const r of repos) {
        // A repo with no id has no stable fragment IRI — skip it.
        if (!r || r.id === undefined || r.id === null) {
          skipped.skip();
          continue;
        }
        const repo = new SoftwareSourceCode(
          `${reposDoc}#repo-${r.id}`,
          dataset,
          DataFactory,
        ).mark();
        repo.name = optionalText(r.full_name) ?? optionalText(r.name);
        repo.identifier = String(r.id);
        // description, homepage, language are null for a large fraction of repos.
        repo.description = optionalText(r.description);
        repo.programmingLanguage = optionalText(r.language);
        repo.codeRepository = optionalText(r.html_url);
        repo.sourceUrl = optionalText(r.html_url);
        repo.dateModified = optionalDate(r.pushed_at);
      }
      for (const subject of kept)
        dataset.addQuads(previous.getQuads(DataFactory.namedNode(subject), null, null, null));
      await ctx.write({
        slug: "work/repositories.ttl",
        category: "work-education",
        forClass: CLASSES.SoftwareSourceCode,
        dataset,
        carriedForward: kept,
        sourceUrl: `${API}/user/repos`,
      });

      ctx.progress({ label: "Done", done: 2, total: 2 });
      return { skipped: skipped.value };
    },
  };
}

/** A renamed account keeps its creation date; another person's account has a different one. */
async function refuseOtherAccount(
  ctx: ImportContext,
  login: string | undefined,
  created: Date | undefined,
): Promise<void> {
  const subject = `${ctx.resolve("work/profile.ttl")}#account`;
  const dataset = await ctx.read("work/profile.ttl");
  if (!dataset) return;
  const { accountName, dateCreated } = new OnlineAccount(subject, dataset, DataFactory);
  const sample = new Provenance(subject, dataset, DataFactory).attributedTo.has(DEMO_CONNECTOR.iri);
  if (!accountName || sample || accountName.toLowerCase() === login?.toLowerCase()) return;
  if (dateCreated && created && dateCreated.getTime() === created.getTime()) return;
  throw new IntegrationSyncError(
    ID,
    `This access key is for ${login ? `the GitHub account ${login}` : "another GitHub account"}, but what you have here came from ${accountName}. Nothing was changed. Use a key from ${accountName}.`,
  );
}

export const githubAdapter: IntegrationAdapter = createGithubAdapter();
