// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { cliClientIri, loadCliConfig, parseCliArguments } from "./cli-config.js";
import { createCliFetch } from "./client-credentials.js";
import { setupSharedContext } from "./context-tools.js";
import { createFetchPodPort } from "./pod-port.js";
import { createSolidMcpServer } from "./server.js";

async function main(): Promise<void> {
  const args = parseCliArguments(process.argv.slice(2));
  const config = await loadCliConfig();
  const publicFetch: typeof fetch = (url, init) => fetch(url, { ...init, credentials: "omit" });
  if (args.command === "context-init") {
    if (!config.webId) throw new Error("context-init requires a configured owner WebID");
    const pod = createFetchPodPort({
      ...config,
      readOnly: false,
      fetch: await createCliFetch(config),
      publicFetch,
    });
    const result = await setupSharedContext(pod, {
      webId: config.webId,
      initialText: args.initialText,
    });
    process.stderr.write(`[solid-mcp] ${JSON.stringify(result)}\n`);
    if (result.status === "error") process.exitCode = 1;
    return;
  }
  const { podRoot, webId, readOnly } = config;
  // An invalid client IRI stops this server only, not other tools that share the config.
  const clientIri = cliClientIri(config);
  // This runs on the person's own computer, so its clock setting is theirs. Plain UTC usually
  // means a container or server that nobody configured, so then the tools ask for a zone.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const server = createSolidMcpServer({
    podRoot,
    webId,
    readOnly,
    ...(timeZone && timeZone !== "UTC" ? { timeZone } : {}),
    // Without a configured client IRI the personal tools refuse and say how to set one.
    ...(clientIri === undefined ? {} : { clientInfo: { clientId: clientIri } }),
    fetch: await createCliFetch(config),
    publicFetch,
  });
  await server.connect(new StdioServerTransport());
  process.stderr.write(`[solid-mcp] connected (stdio). readOnly=${config.readOnly}\n`);
}

main().catch((error) => {
  // Config/auth errors deliberately contain no values or remote response bodies.
  process.stderr.write(
    `[solid-mcp] ${error instanceof Error ? error.message : "startup failed"}\n`,
  );
  process.exit(1);
});
