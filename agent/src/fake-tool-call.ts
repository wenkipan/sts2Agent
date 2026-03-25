import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  callGameApi,
  formatActionResult,
  formatMapGraph,
  formatState,
} from "./game-tools.js";
import {
  createTraceWriter,
  resolveTraceLogPath,
  type TraceEvent,
  type TraceWriter,
} from "./trace-log.js";

type FakeToolCommandBase = { logPath?: string };

export type FakeToolCommand =
  | ({ tool: "get_state" } & FakeToolCommandBase)
  | ({ tool: "map_graph" } & FakeToolCommandBase)
  | ({ tool: "choose"; index?: number } & FakeToolCommandBase)
  | {
      tool: "play_cards";
      sequence: Array<{ card_index: number; target_index?: number }>;
      logPath?: string;
    }
  | ({ tool: "end_turn" } & FakeToolCommandBase)
  | ({
      tool: "use_potion";
      potion_index: number;
      target_index?: number;
    } & FakeToolCommandBase)
  | ({
      tool: "discard_potion";
      potion_index: number;
    } & FakeToolCommandBase);

export type FakeToolApi = (
  method: "GET" | "POST",
  path: string,
  body?: unknown,
) => Promise<unknown>;
export type FakeToolTraceEvent = TraceEvent;

function usage(): string {
  return [
    "Usage:",
    "  fake-tool-call.ts get_state [--log <path>]",
    "  fake-tool-call.ts map_graph [--log <path>]",
    "  fake-tool-call.ts choose [--index <n>] [--log <path>]",
    "  fake-tool-call.ts play_cards --sequence '<json>' [--log <path>]",
    "  fake-tool-call.ts end_turn [--log <path>]",
    "  fake-tool-call.ts use_potion --potion-index <n> [--target-index <n>] [--log <path>]",
    "  fake-tool-call.ts discard_potion --potion-index <n> [--log <path>]",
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

export function parseFakeToolArgs(args: string[]): FakeToolCommand {
  const [tool] = args;
  if (!tool) throw new Error(usage());
  const logPath = readFlagValue(args, "--log");

  switch (tool) {
    case "get_state":
      return logPath == null ? { tool } : { tool, logPath };
    case "map_graph":
      return logPath == null ? { tool } : { tool, logPath };
    case "choose": {
      const index = readFlagValue(args, "--index");
      if (index == null) return logPath == null ? { tool } : { tool, logPath };
      return logPath == null ? { tool, index: Number(index) } : { tool, index: Number(index), logPath };
    }
    case "play_cards": {
      const raw = readFlagValue(args, "--sequence");
      if (raw == null) throw new Error("play_cards requires --sequence '<json>'");
      const result: FakeToolCommand = {
        tool,
        sequence: JSON.parse(raw) as Array<{ card_index: number; target_index?: number }>,
      };
      if (logPath != null) result.logPath = logPath;
      return result;
    }
    case "end_turn":
      return logPath == null ? { tool } : { tool, logPath };
    case "use_potion": {
      const potionIndex = readFlagValue(args, "--potion-index");
      if (potionIndex == null) throw new Error("use_potion requires --potion-index <n>");
      const targetIndex = readFlagValue(args, "--target-index");
      const result: FakeToolCommand = {
        tool,
        potion_index: Number(potionIndex),
      };
      if (targetIndex != null) result.target_index = Number(targetIndex);
      if (logPath != null) result.logPath = logPath;
      return result;
    }
    case "discard_potion": {
      const potionIndex = readFlagValue(args, "--potion-index");
      if (potionIndex == null) throw new Error("discard_potion requires --potion-index <n>");
      const result: FakeToolCommand = {
        tool,
        potion_index: Number(potionIndex),
      };
      if (logPath != null) result.logPath = logPath;
      return result;
    }
    default:
      throw new Error(`Unknown fake tool '${tool}'\n${usage()}`);
  }
}

export async function executeFakeToolCall(
  command: FakeToolCommand,
  api: FakeToolApi,
  trace?: TraceWriter,
): Promise<string> {
  switch (command.tool) {
    case "get_state": {
      await trace?.({ source: "fake-tool", stage: "request", method: "GET", path: "/phase", body: undefined });
      const data = await api("GET", "/phase");
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatState(data);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
    case "map_graph": {
      await trace?.({ source: "fake-tool", stage: "request", method: "GET", path: "/phase", body: undefined });
      const data = await api("GET", "/phase");
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatMapGraph(data);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
    case "choose": {
      const body: Record<string, unknown> = { type: "choose" };
      if (command.index != null) body.index = command.index;
      await trace?.({ source: "fake-tool", stage: "request", method: "POST", path: "/action", body });
      const data = await api("POST", "/action", body);
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatActionResult(data);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
    case "play_cards": {
      const body = {
        type: "play_cards",
        sequence: command.sequence,
      };
      await trace?.({ source: "fake-tool", stage: "request", method: "POST", path: "/action", body });
      const data = await api("POST", "/action", body);
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatActionResult(data, ["detail", "relics"]);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
    case "end_turn": {
      const body = { type: "end_turn" };
      await trace?.({ source: "fake-tool", stage: "request", method: "POST", path: "/action", body });
      const data = await api("POST", "/action", body);
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatActionResult(data);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
    case "use_potion": {
      const body: Record<string, unknown> = {
        type: "use_potion",
        potion_index: command.potion_index,
      };
      if (command.target_index != null) body.target_index = command.target_index;
      await trace?.({ source: "fake-tool", stage: "request", method: "POST", path: "/action", body });
      const data = await api("POST", "/action", body);
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatActionResult(data);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
    case "discard_potion": {
      const body = {
        type: "discard_potion",
        potion_index: command.potion_index,
      };
      await trace?.({ source: "fake-tool", stage: "request", method: "POST", path: "/action", body });
      const data = await api("POST", "/action", body);
      await trace?.({ source: "fake-tool", stage: "raw", data });
      const output = formatActionResult(data);
      await trace?.({ source: "fake-tool", stage: "formatted", text: output });
      return output;
    }
  }
}

async function main() {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const agentRoot = resolve(__dirname, "..");
  const projectRoot = resolve(agentRoot, "..");
  config({ path: resolve(projectRoot, ".env") });

  const apiBase = process.env.STS2_API ?? "http://localhost:5555";
  const command = parseFakeToolArgs(process.argv.slice(2));
  const tracePath = command.logPath ?? process.env.TRACE_LOG_PATH;
  const trace = tracePath
    ? createTraceWriter(resolveTraceLogPath(projectRoot, tracePath))
    : undefined;
  const output = await executeFakeToolCall(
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
