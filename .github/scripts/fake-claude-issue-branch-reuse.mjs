#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";

const runnerTemp = process.env.RUNNER_TEMP || "/tmp";
const proofTxtPath = path.join(runnerTemp, "issue-branch-reuse-proof.txt");
const proofJsonPath = path.join(runnerTemp, "issue-branch-reuse-proof.json");
const githubActionPath = process.env.GITHUB_ACTION_PATH;
const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
const runId = process.env.GITHUB_RUN_ID || "unknown";

function logLine(line) {
  fs.appendFileSync(proofTxtPath, `${line}\n`);
  process.stderr.write(`${line}\n`);
}

function parseMcpConfig(argv) {
  const values = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mcp-config" && argv[i + 1]) {
      values.push(argv[i + 1]);
      i++;
      continue;
    }
    if (arg.startsWith("--mcp-config=")) {
      values.push(arg.slice("--mcp-config=".length));
    }
  }
  for (const value of values) {
    try {
      const parsed = JSON.parse(value);
      if (parsed?.mcpServers?.github_file_ops) {
        return parsed;
      }
    } catch {}
  }
  throw new Error("Could not find github_file_ops MCP config");
}

async function callCommitFilesTool(mcpConfig, args) {
  const sdkBase = path.join(
    githubActionPath,
    "node_modules",
    "@modelcontextprotocol",
    "sdk",
    "dist",
    "esm",
  );
  const { Client } = await import(
    pathToFileURL(path.join(sdkBase, "client/index.js")).href
  );
  const { StdioClientTransport } = await import(
    pathToFileURL(path.join(sdkBase, "client/stdio.js")).href
  );

  const fileOpsServer = mcpConfig.mcpServers.github_file_ops;
  const transport = new StdioClientTransport({
    command: fileOpsServer.command,
    args: fileOpsServer.args,
    env: {
      ...process.env,
      ...fileOpsServer.env,
    },
  });

  const client = new Client({
    name: "fake-issue-branch-reuse-client",
    version: "1.0.0",
  });
  await client.connect(transport);
  const result = await client.callTool({
    name: "commit_files",
    arguments: args,
  });
  await client.close();
  return result;
}

async function main() {
  fs.writeFileSync(proofTxtPath, "");
  const mcpConfig = parseMcpConfig(process.argv.slice(2));
  const branchName =
    mcpConfig.mcpServers.github_file_ops?.env?.BRANCH_NAME || "";
  const baseBranch =
    mcpConfig.mcpServers.github_file_ops?.env?.BASE_BRANCH || "";
  const markerRelPath = `markers/run-${runId}.txt`;
  const markerAbsPath = path.join(workspace, markerRelPath);

  fs.mkdirSync(path.dirname(markerAbsPath), { recursive: true });
  fs.writeFileSync(
    markerAbsPath,
    [
      `RUN_ID=${runId}`,
      `BRANCH_NAME=${branchName}`,
      `BASE_BRANCH=${baseBranch}`,
      `CREATED_AT=${new Date().toISOString()}`,
    ].join("\n") + "\n",
  );

  logLine(`RUN_ID=${runId}`);
  logLine(`BRANCH_NAME=${branchName}`);
  logLine(`BASE_BRANCH=${baseBranch}`);
  logLine(`MARKER_FILE=${markerRelPath}`);

  const result = await callCommitFilesTool(mcpConfig, {
    files: [markerRelPath],
    message: `issue-branch-reuse proof run ${runId}`,
  });

  const textBlock = Array.isArray(result.content)
    ? result.content.find((c) => c.type === "text")?.text || ""
    : "";
  let parsedResult = {};
  try {
    parsedResult = JSON.parse(textBlock);
  } catch {}

  const proof = {
    run_id: runId,
    branch_name: branchName,
    base_branch: baseBranch,
    marker_file: markerRelPath,
    commit_result: parsedResult,
  };
  fs.writeFileSync(proofJsonPath, JSON.stringify(proof, null, 2));
  logLine(`COMMIT_RESULT=${textBlock}`);

  await new Promise((resolve) => setTimeout(resolve, 15000));

  process.stdout.write(
    JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: `fake-issue-branch-reuse-${runId}`,
      model: "fake-model",
    }) + "\n",
  );
  process.stdout.write(
    JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      duration_ms: 1,
      duration_api_ms: 0,
      num_turns: 1,
      result: "fake-issue-branch-reuse-ok",
      session_id: `fake-issue-branch-reuse-${runId}`,
      total_cost_usd: 0,
    }) + "\n",
  );
}

main().catch((error) => {
  logLine(`FAKE_CLI_ERROR=${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.stdout.write(
    JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: `fake-issue-branch-reuse-${runId}`,
      model: "fake-model",
    }) + "\n",
  );
  process.stdout.write(
    JSON.stringify({
      type: "result",
      subtype: "error_max_turns",
      is_error: true,
      duration_ms: 1,
      duration_api_ms: 0,
      num_turns: 1,
      result: "fake-issue-branch-reuse-failed",
      session_id: `fake-issue-branch-reuse-${runId}`,
      total_cost_usd: 0,
      errors: [error instanceof Error ? error.message : String(error)],
    }) + "\n",
  );
  process.exit(0);
});
