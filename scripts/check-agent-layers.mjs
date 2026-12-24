#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)

// Agent DESIGN §2.2. Fold this into check-sdk-layers.mjs when sdk-core T-003 lands.
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceExtensions = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const ignoredDirectories = new Set([
  "node_modules",
  "dist",
  ".next",
  "out",
  "coverage",
  ".git",
  ".turbo",
  "__fixtures__",
  // Gitignored install of sparq's research package (scripts/install-sparq.mjs); never committed.
  ".sparq",
]);
const dependencyFields = ["dependencies", "optionalDependencies", "peerDependencies"];
const modelSdks = ["openai", "@anthropic-ai/sdk", "@anthropic-ai/claude-agent-sdk"];
const agent = (name) => `@jeswr/agent-${name}`;
const allowed = {
  "agent-executor": new Set(["model", "mandate", "audit", "credentials", "channels"].map(agent)),
  "agent-model-gateway": new Set([
    agent("model"),
    agent("channels"),
    agent("credentials"),
    "@jeswr/agentic-legacy-bridge",
    "@jeswr/solid-mcp",
    "@jeswr/guarded-fetch",
    "zod",
    "@anthropic-ai/claude-agent-sdk",
    "fs",
    "os",
    "path",
    ...modelSdks,
  ]),
  "agent-channels": new Set([
    "@jeswr/matrix-chat-to-pod",
    "@matrix-org/matrix-sdk-crypto-nodejs",
    agent("model"),
    "@jeswr/guarded-fetch",
    "@jeswr/fetch-rdf",
    "@jeswr/rdf-serialize",
    "@solid/object",
    "@rdfjs/wrapper",
    "n3",
  ]),
};

function* walk(directory) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && !ignoredDirectories.has(entry.name))
      yield* walk(join(directory, entry.name));
    else if (entry.isFile()) yield join(directory, entry.name);
  }
}

function packageName(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function allowedModuleSpecifier(specifier) {
  // Check the decoded literal before path normalization can hide a URL/query/fragment.
  // Schemes (including node:) and absolute paths are outside the agent allowlist.
  return (
    !/[:%?#\\\s\p{Cc}]/u.test(specifier) &&
    (/^\.{1,2}\//.test(specifier) ||
      /^(?:@[a-z0-9_~-][a-z0-9._~-]*\/)?[a-z0-9_~-][a-z0-9._~-]*(?:\/[^/]+)*$/i.test(specifier))
  );
}

function testExemptPath(path) {
  // Include extensionless/directory imports without probing for source or build output.
  return /(?:^|\/)(?:test|tests|__fixtures__)(?:\/|$)|\.(?:test|spec)(?:\.[cm]?[jt]sx?)?$|(?:^|\/)vitest\.config(?:\.[cm]?[jt]s)?$/.test(
    path,
  );
}

function context(root, file, projects) {
  const path = relative(root, file).replaceAll("\\", "/");
  const parts = path.split("/");
  const owner = owningProject(projects, resolve(file));
  return {
    path,
    packageName: owner?.manifest.name,
    project: owner?.manifest.name?.startsWith("@jeswr/")
      ? owner.manifest.name.slice("@jeswr/".length)
      : parts[0] === "packages"
        ? parts[1]
        : undefined,
    ownTest:
      /^packages\/agent-channels\/(?:src|test)\//.test(path) &&
      /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path),
    test: testExemptPath(path),
    uiData: /^apps\/suite\/src\/apps\/agent\/lib\//.test(path),
    ui: /^apps\/suite\/(?:src\/)?apps\/agent\//.test(path),
  };
}

// Use pnpm's project globs, including nested projects, rather than assuming a layout.
function workspaceProjects(root) {
  const configPath = join(root, "pnpm-workspace.yaml");
  const patterns = [];
  if (existsSync(configPath)) {
    const config = readFileSync(configPath, "utf8");
    const block = /^packages:\s*\n((?:[ \t]+[^\n]*(?:\n|$)|\n)*)/m.exec(config)?.[1];
    if (!block) throw new Error("Missing pnpm workspace packages list");
    for (const line of block.trimEnd().split("\n")) {
      if (/^\s*(?:#.*)?$/.test(line)) continue;
      const match = /^\s*-\s*(?:"([^"]+)"|'([^']+)'|([^#\s]+))\s*(?:#.*)?$/.exec(line);
      if (!match) throw new Error(`Unsupported pnpm workspace package glob: ${line}`);
      patterns.push(match[1] ?? match[2] ?? match[3]);
    }
  }
  const included = patterns.filter((pattern) => !pattern.startsWith("!"));
  const excluded = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => `${pattern.slice(1)}/package.json`);
  const manifests = globSync(
    included.map((pattern) => `${pattern}/package.json`),
    {
      cwd: root,
      exclude: excluded,
    },
  );
  // pnpm also treats the workspace root as a project (scripts and root tests live here).
  if (existsSync(join(root, "package.json"))) manifests.push("package.json");
  return manifests
    .map((path) => {
      const manifest = JSON.parse(readFileSync(join(root, path), "utf8"));
      return { directory: resolve(root, dirname(path)), manifest };
    })
    .sort((a, b) => b.directory.length - a.directory.length);
}

function owningProject(projects, path) {
  return projects.find(({ directory }) => {
    const suffix = relative(directory, path);
    return (
      suffix === "" || (!suffix.startsWith("../") && suffix !== ".." && !suffix.startsWith("/"))
    );
  });
}

function projectTarget(project, path) {
  const subpath = relative(project.directory, path)
    .replaceAll("\\", "/")
    .replace(/^(?:src|dist)\//, "")
    .replace(/(?:\.d)?\.[cm]?[jt]sx?$/, "")
    .replace(/(?:^|\/)index$/, "");
  return `${project.manifest.name}${subpath ? `/${subpath}` : ""}`;
}

function importTargets(root, projects, file, specifier) {
  if ((specifier.startsWith(".") || isAbsolute(specifier)) && /[^A-Za-z0-9@._/-]/.test(specifier))
    return {
      error: "relative and absolute module specifiers must match ^[A-Za-z0-9@._/-]+$",
    };
  if (
    (specifier.startsWith(".") || isAbsolute(specifier) || /^file:/i.test(specifier)) &&
    /[?#%]/.test(specifier)
  )
    return {
      error: "relative, absolute and file: module specifiers must not contain ?, # or %",
    };
  let target;
  if (/^file:/i.test(specifier)) {
    try {
      target = fileURLToPath(specifier);
    } catch {
      return { error: "invalid file URL import target" };
    }
  } else if (specifier.startsWith(".") || isAbsolute(specifier)) {
    target = resolve(dirname(file), specifier);
  } else {
    // Bare packages are identified by manifest name, independently of installs/exports/builds.
    const name = packageName(specifier);
    const project = projects.find(({ manifest }) => manifest.name === name);
    return {
      targets: [project ? `${project.manifest.name}${specifier.slice(name.length)}` : specifier],
      testExempt: project
        ? testExemptPath(
            relative(root, resolve(project.directory, specifier.slice(name.length + 1))).replaceAll(
              "\\",
              "/",
            ),
          )
        : false,
    };
  }
  const project = owningProject(projects, target);
  if (!project) return { error: "import target is outside every workspace project" };
  return {
    targets: [projectTarget(project, target)],
    testExempt: testExemptPath(relative(root, target).replaceAll("\\", "/")),
  };
}

function importFailures(ctx, target, typeOnly = false, manifest = false, specifier = target) {
  const failures = [];
  const name = packageName(target);
  const send = /^@jeswr\/agent-channels\/.+\/send(?:\/|$)/.test(target);
  // DESIGN A-005 explicitly exposes the composed direct fake through ./testing.
  // This single internal composition edge is not a production send entry point.
  const testingFactory =
    ctx.path === "packages/agent-channels/src/testing.ts" &&
    target === "@jeswr/agent-channels/direct/send";
  // Brief 60-80d: one daemon test composes the A2A and MCP send halves with the real executor
  // and gate end to end (release, projection, transmit, reply intake). Only that test file and
  // only those two bare send subpaths; daemon source and every other daemon test stay refused.
  const carriageComposition =
    ctx.path === "apps/agent-daemon/test/carriage-send-e2e.test.ts" &&
    specifier === target &&
    (target === "@jeswr/agent-channels/a2a/send" || target === "@jeswr/agent-channels/mcp/send");
  if (
    send &&
    ctx.project !== "agent-executor" &&
    !ctx.ownTest &&
    !testingFactory &&
    !carriageComposition
  )
    failures.push("send subpaths are executor-only (except agent-channels tests)");
  if (/^@jeswr\/agent-channels\/(?:src\/|dist\/)?testing(?:\/|$)/.test(target) && !ctx.test)
    failures.push("channel testing helpers are test-only");
  // The legacy pilot (personal-agent) predates DESIGN §2.2 and already ships its Claude actor;
  // that one pre-existing edge stays allowed. New agent code reaches models only via the gateway.
  const legacyPilotActor =
    ctx.project === "personal-agent" && name === "@anthropic-ai/claude-agent-sdk";
  // Maintainer-directed pilot feedback is a server-side interview, outside the agent stack.
  // Admit only its concrete SDK module and manifest edge; browser and other app imports stay forbidden.
  const feedbackInterviewSdk =
    target === "@anthropic-ai/sdk" &&
    ctx.packageName === "@jeswr/app-suite" &&
    ((manifest && ctx.path === "apps/suite/package.json") ||
      (!manifest && ctx.path === "apps/suite/src/feedback/server.ts"));
  if (
    modelSdks.includes(name) &&
    ctx.project !== "agent-model-gateway" &&
    !legacyPilotActor &&
    !feedbackInterviewSdk
  )
    failures.push("model SDKs are gateway-only");
  if (ctx.project === "agent-model-gateway" && name === agent("audit"))
    failures.push("gateway must not import agent-audit");
  if (
    !manifest &&
    !ctx.test &&
    (ctx.ui || ctx.path.startsWith("apps/suite/src/")) &&
    name === agent("audit") &&
    target !== "@jeswr/agent-audit/verify"
  )
    failures.push("agent UI audit imports must use the browser-safe verify subpath");
  // Package self-imports and Node builtins are not cross-layer dependencies.
  const external =
    !target.startsWith(".") &&
    !target.startsWith("node:") &&
    name !== (ctx.packageName ?? `@jeswr/${ctx.project}`);
  if (external && !ctx.test) {
    const allowlist = allowed[ctx.project];
    // A-033 delegates read-only GitHub requests to gh; no other production module gets this edge.
    const githubProcess =
      ctx.path === "packages/agent-channels/src/github.ts" && target === "child_process";
    if (
      allowlist &&
      !allowlist.has(name) &&
      !(ctx.project === "agent-executor" && send) &&
      !githubProcess
    )
      failures.push(`${ctx.project} dependency is outside DESIGN §2.2`);
    if (ctx.project === "agent-executor" && name === agent("channels") && !send && !manifest)
      failures.push("executor may import channel send subpaths only");
    if (
      ctx.project === "agent-model-gateway" &&
      name === agent("channels") &&
      !typeOnly &&
      !manifest
    )
      failures.push("gateway may import channel ingest types only");
    if (ctx.ui) {
      const uiAllowed = new Set([
        agent("model"),
        agent("mandate"),
        agent("registry"),
        "@jeswr/suite-ui",
      ]);
      // A-015 pod adapters and A-016's browser-safe signing/resolver live only
      // in lib; components stay RDF-free.
      if (ctx.uiData)
        for (const dependency of [
          "@jeswr/agent-audit",
          "@jeswr/guarded-fetch",
          "@jeswr/fetch-rdf",
          "@jeswr/rdf-serialize",
          "@jeswr/ldp-container",
          "@jeswr/solid-vc",
        ])
          uiAllowed.add(dependency);
      // Exact targets only: the pure chip parser for item names in messages, the terms of a
      // memory that the owner signs (no store and no network of its own), and the
      // dependency-free answerer the demo agent uses. Neither can fetch or send.
      const uiTargets = new Set(["@jeswr/suite-sdk/react"]);
      if (ctx.uiData)
        for (const allowedTarget of [
          "@jeswr/agent-memory/contract",
          "@jeswr/pod-ask",
          "@jeswr/suite-sdk/chips/core",
        ])
          uiTargets.add(allowedTarget);
      if ((name.startsWith("@jeswr/") && !uiAllowed.has(name) && !uiTargets.has(target)) || send)
        failures.push("agent UI dependency is outside DESIGN §2.2");
      if (
        name === agent("mandate") &&
        !typeOnly &&
        !/^@jeswr\/agent-mandate\/(?:issue|verify)(?:\/|$)/.test(target) &&
        !(ctx.uiData && /^@jeswr\/agent-mandate\/(?:approval|control)(?:\/|$)/.test(target))
      )
        failures.push("agent UI mandate values must use issue/verify or approval/control subpaths");
    }
  }
  return failures;
}

const forbiddenGlobals = new Set(["fetch", "globalThis", "global", "window", "self"]);
const commonJsLoaders = new Set(["require", "createRequire"]);
// The only files allowed a CommonJS loader, each with the reason. Every other agent file
// still fails. sparq's aggregate package ships CommonJS glue around its WASM, verified by
// SHA-256 at install, and has no ESM entry point; the adapter loads it from the gitignored
// .sparq/ directory and validates every result with strict schemas.
const commonJsExempt = new Map([
  [
    "packages/agent-reference/src/derive/adapters/sparq-aggregate.ts",
    "sparq-verifiable-aggregate ships CommonJS only",
  ],
]);

function isPropertyName(node) {
  const parent = node.parent;
  // Computed keys and shorthand properties read an identifier; ordinary keys do not.
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    (ts.isBindingElement(parent) && parent.propertyName === node) ||
    ((ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent)) &&
      parent.name === node)
  );
}

function accessName(expression) {
  const value = ts.skipOuterExpressions(expression);
  if (ts.isIdentifier(value)) return value.text;
  if (ts.isPropertyAccessExpression(value)) return value.name.text;
  if (ts.isElementAccessExpression(value) && value.argumentExpression) {
    const key = ts.skipOuterExpressions(value.argumentExpression);
    if (ts.isStringLiteralLike(key)) return key.text;
  }
}

function commonJsLoad(expression) {
  const value = ts.skipOuterExpressions(expression);
  if (accessName(value) === "require") return true;
  if (
    (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) &&
    accessName(value) === "resolve"
  )
    return commonJsLoad(value.expression);
  return ts.isCallExpression(value) && accessName(value.expression) === "createRequire";
}

function sourceFailures(root, file, projects) {
  const ctx = context(root, file, projects);
  const text = readFileSync(file, "utf8");
  const agentSource =
    ctx.project?.startsWith("agent-") || ctx.ui || ctx.path.startsWith("apps/agent-daemon/");
  const commonJsAllowed = commonJsExempt.has(ctx.path);
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const failures = [];
  const report = (node, message) =>
    failures.push(
      `${ctx.path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${message}`,
    );
  function checkImport(node, specifier, typeOnly = false) {
    const literal = specifier && (agentSource ? specifier : ts.skipOuterExpressions(specifier));
    const value =
      literal && (agentSource ? ts.isStringLiteral(literal) : ts.isStringLiteralLike(literal))
        ? literal.text
        : undefined;
    if (value === undefined) {
      if (agentSource) report(node, "unverifiable dynamic import; use a string literal");
      return;
    }
    if (agentSource && !allowedModuleSpecifier(value)) {
      report(node, `agent module specifier must be a bare package name or relative path: ${value}`);
    }
    const { targets, testExempt, error } = importTargets(root, projects, file, value);
    if (error) {
      report(node, `${error}: ${value}`);
      return;
    }
    if (!ctx.test && testExempt)
      report(node, `non-test source must not import a test-exempt module: ${value}`);
    for (const target of targets)
      for (const failure of importFailures(ctx, target, typeOnly, false, value))
        report(node, `${failure}: ${value}`);
  }
  function visit(node) {
    // Reject capabilities at their reference, so wrappers and aliases cannot hide them.
    if (agentSource) {
      if (ts.isIdentifier(node)) {
        if (commonJsLoaders.has(node.text)) {
          if (!commonJsAllowed)
            report(node, "CommonJS loaders are forbidden; use literal ESM imports");
        }
        if (forbiddenGlobals.has(node.text) && !isPropertyName(node))
          report(node, `forbidden agent identifier: ${node.text}; use the guarded-fetch adapter`);
      } else if (ts.isStringLiteralLike(node) && commonJsLoaders.has(node.text)) {
        let reference = node;
        while (reference.parent && ts.isOuterExpression(reference.parent))
          reference = reference.parent;
        const parent = reference.parent;
        if (
          (ts.isElementAccessExpression(parent) && parent.argumentExpression === reference) ||
          ts.isComputedPropertyName(parent) ||
          (ts.isBindingElement(parent) && parent.propertyName === reference) ||
          ts.isImportSpecifier(parent) ||
          ts.isExportSpecifier(parent)
        ) {
          if (!commonJsAllowed)
            report(node, "CommonJS loaders are forbidden; use literal ESM imports");
        }
      }
    }
    if (ts.isImportDeclaration(node)) {
      // Inline type specifiers still emit a module load under verbatimModuleSyntax.
      checkImport(node, node.moduleSpecifier, node.importClause?.isTypeOnly);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      checkImport(node, node.moduleSpecifier, node.isTypeOnly);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      if (agentSource) report(node, "CommonJS import-equals is forbidden; use literal ESM imports");
      checkImport(node, node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      checkImport(node, node.argument.literal, true);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || commonJsLoad(node.expression))
    )
      checkImport(node, node.arguments[0]);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return failures;
}

/** Check a workspace (or isolated fixture workspace) without executing any source. */
export function checkAgentLayers(root = repoRoot) {
  const failures = [];
  const projects = workspaceProjects(root);
  for (const file of walk(root)) {
    if (sourceExtensions.has(extname(file))) failures.push(...sourceFailures(root, file, projects));
    if (file.endsWith("/package.json")) {
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      const ctx = context(root, file, projects);
      for (const field of [...dependencyFields, "devDependencies"]) {
        for (const [name, version] of Object.entries(manifest[field] ?? {})) {
          // Resolve npm aliases as well as direct dependency names.
          const target = version.startsWith("npm:")
            ? version.slice(4).replace(/@[^@/]*$/, "")
            : name;
          const dependencyContext = field === "devDependencies" ? { ...ctx, test: true } : ctx;
          for (const failure of importFailures(dependencyContext, target, false, true))
            failures.push(`${ctx.path}: ${failure}: ${target}`);
        }
      }
    }
  }
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const failures = checkAgentLayers(process.argv[2] ? resolve(process.argv[2]) : repoRoot);
  if (failures.length) {
    console.error(
      `Agent layer guard failed:\n${failures.map((failure) => `- ${failure}`).join("\n")}`,
    );
    process.exitCode = 1;
  } else console.log("Agent layer guard passed.");
}
