// AUTHORED-BY Codex GPT-6.1-Sol
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { cliClientIri, loadCliConfig } from "./cli-config.js";
import { createCliFetch } from "./client-credentials.js";
import { createSolidMcpServer } from "./server.js";

async function main(): Promise<void> {
  const config = await loadCliConfig();
  const { podRoot, webId, readOnly } = config;
  // An invalid client IRI stops this server only, not other tools that share the config.
  const clientIri = cliClientIri(config);
  const server = createSolidMcpServer({
    podRoot,
    webId,
    readOnly,
    // Without a configured client IRI the personal tools refuse and say how to set one.
    ...(clientIri === undefined ? {} : { clientInfo: { clientId: clientIri } }),
    fetch: await createCliFetch(config),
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
