import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callGameApi } from "./game-tools.js";
import {
  createTraceWriter,
  resolveTraceLogPath,
  type TraceEvent,
  type TraceWriter,
} from "./trace-log.js";

type LoggedCurlBase = { logPath?: string };

export type LoggedCurlCommand =
  | ({ command: "phase" } & LoggedCurlBase)
  | ({ command: "action"; body: unknown } & LoggedCurlBase);

export type LoggedCurlApi = (
  method: "GET" | "POST",
  path: string,
  body?: unknown,
) => Promise<unknown>;
export type LoggedCurlTraceEvent = TraceEvent;

function usage(): string {
  return [
    "Usage:",
    "  logged-curl.ts phase [--log <path>]",
    `  logged-curl.ts action '{"type":"choose","index":0}' [--log <path>]`,
  ].join("\n");
}

function readFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  const value = args[idx + 1];
  if (value == null || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function formatRawOutput(data: unknown): string {
  return typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

export function parseLoggedCurlArgs(args: string[]): LoggedCurlCommand {
  const [command] = args;
  if (!command) throw new Error(usage());
  const logPath = readFlagValue(args, "--log");

  switch (command) {
    case "phase":
      return logPath == null ? { command } : { command, logPath };
    case "action": {
      const raw = args[1];
      if (!raw || raw.startsWith("--")) {
        throw new Error(`action requires a JSON body\n${usage()}`);
      }
      const result: LoggedCurlCommand = {
        command,
        body: JSON.parse(raw),
      };
      if (logPath != null) result.logPath = logPath;
      return result;
    }
    default:
      throw new Error(`Unknown logged-curl command '${command}'\n${usage()}`);
  }
}

export async function executeLoggedCurl(
  command: LoggedCurlCommand,
  api: LoggedCurlApi,
  trace?: TraceWriter,
): Promise<string> {
  switch (command.command) {
    case "phase": {
      await trace?.({ source: "curl", stage: "request", method: "GET", path: "/phase", body: undefined });
      const data = await api("GET", "/phase");
      await trace?.({ source: "curl", stage: "raw", data });
      return formatRawOutput(data);
    }
    case "action": {
      await trace?.({ source: "curl", stage: "request", method: "POST", path: "/action", body: command.body });
      const data = await api("POST", "/action", command.body);
      await trace?.({ source: "curl", stage: "raw", data });
      return formatRawOutput(data);
    }
  }
}

async function main() {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const agentRoot = resolve(__dirname, "..");
  const projectRoot = resolve(agentRoot, "..");
  config({ path: resolve(projectRoot, ".env") });

  const apiBase = process.env.STS2_API ?? "http://localhost:5555";
  const command = parseLoggedCurlArgs(process.argv.slice(2));
  const tracePath = command.logPath ?? process.env.TRACE_LOG_PATH;
  const trace = tracePath
    ? createTraceWriter(resolveTraceLogPath(projectRoot, tracePath))
    : undefined;
  const output = await executeLoggedCurl(
    command,
    (method, path, body) => callGameApi(apiBase, method, path, body),
    trace,
  );
  console.log(output);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  });
}
