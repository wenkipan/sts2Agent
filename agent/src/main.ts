import {
  query,
  type HookCallback,
  type PreToolUseHookInput,
} from "@anthropic-ai/claude-agent-sdk";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { config } from "dotenv";
import { Logger } from "./logger.js";
import { createGameTools } from "./game-tools.js";
import { RuntimeLib } from "./runtime-lib.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const agentRoot = resolve(__dirname, "..");
const projectRoot = resolve(agentRoot, "..");

config({ path: resolve(projectRoot, ".env") });

/** 路径类 env var 统一基于 projectRoot 解析（不依赖 process.cwd()） */
const resolvePath = (p: string) => resolve(projectRoot, p);

const env = {
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
  ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL || undefined,
  STS2_API: process.env.STS2_API ?? "http://localhost:5555",
  KNOWLEDGE_PATH: resolvePath(process.env.KNOWLEDGE_PATH ?? "knowledge"),
  MODEL: process.env.MODEL ?? process.env.MAIN_MODEL ?? "sonnet",
  MAX_TURNS: Number(process.env.MAX_TURNS ?? "200"),
  MAX_THINKING_TOKENS: Number(process.env.MAX_THINKING_TOKENS || "0"),
};

const log = new Logger(resolve(projectRoot, "logs"));

function injectVars(template: string): string {
  return template.replaceAll("{{KNOWLEDGE_PATH}}", env.KNOWLEDGE_PATH);
}

const systemPrompt = injectVars(
  readFileSync(resolve(agentRoot, "prompts/main-system.md"), "utf-8"),
);

log.info("config", `API: ${env.STS2_API}`);
log.info("config", `知识库: ${env.KNOWLEDGE_PATH}`);
log.info("config", `模型: ${env.MODEL}`);
log.info("config", `最大轮数: ${env.MAX_TURNS}`);
log.info("config", `思考 tokens: ${env.MAX_THINKING_TOKENS || "关闭"}`);

// 透传 API key / base URL 到 SDK 子进程
const sdkEnv: Record<string, string | undefined> = {};
if (env.ANTHROPIC_API_KEY) sdkEnv.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY;
if (env.ANTHROPIC_BASE_URL) sdkEnv.ANTHROPIC_BASE_URL = env.ANTHROPIC_BASE_URL;

const runtimeLib = new RuntimeLib(env.KNOWLEDGE_PATH);
const gameServer = createGameTools(env.STS2_API, runtimeLib, {
  knowledgePath: env.KNOWLEDGE_PATH,
  reviewPromptPath: resolve(agentRoot, "prompts/review.md"),
});

// ── Hook: 限制文件访问范围在 knowledge/ 内 ──

const knowledgePrefix = env.KNOWLEDGE_PATH;

const denyAccess = () => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse" as const,
    permissionDecision: "deny" as const,
    permissionDecisionReason:
      `仅允许访问 ${knowledgePrefix}/ 下的文件。` +
      `请使用正确路径，例如：Read file_path="${knowledgePrefix}/cards.txt"` +
      `、Grep path="${knowledgePrefix}" pattern="CARD.BASH"` +
      `、Glob pattern="${knowledgePrefix}/*.txt"`,
  },
});

/** 检查路径是否在 knowledge/ 内 */
const isInsideKnowledge = (p: string) => {
  const resolved = resolve(projectRoot, p);
  return resolved === knowledgePrefix || resolved.startsWith(knowledgePrefix + "/");
};

const fileGuard: HookCallback = async (input) => {
  const hi = input as PreToolUseHookInput;
  const ti = hi.tool_input as Record<string, unknown>;

  const paths: string[] = [];
  if (typeof ti?.file_path === "string") paths.push(ti.file_path);
  if (typeof ti?.path === "string") paths.push(ti.path);
  if (hi.tool_name === "Glob" && typeof ti?.pattern === "string")
    paths.push(ti.pattern);

  // 无显式路径 → 默认 cwd，不在 knowledge/ 内，拒绝
  if (paths.length === 0) return denyAccess();

  for (const p of paths) {
    if (!isInsideKnowledge(p)) return denyAccess();
  }
  return {};
};

const stream = query({
  prompt: "开始爬塔。调用 get_state 获取当前状态并决策，直到 game_over。",
  options: {
    systemPrompt: { type: "preset", preset: "claude_code", append: systemPrompt },
    model: env.MODEL,
    cwd: projectRoot,
    permissionMode: "bypassPermissions",
    maxTurns: env.MAX_TURNS,
    tools: ["Read", "Write", "Grep", "Glob", "Edit"],
    mcpServers: { sts2: gameServer },
    disallowedTools: ["Bash"],
    hooks: {
      PreToolUse: [
        { matcher: "Read|Write|Glob|Grep|Edit", hooks: [fileGuard] },
      ],
    },
    ...(env.MAX_THINKING_TOKENS > 0 && {
      thinking: { type: "enabled" as const, budgetTokens: env.MAX_THINKING_TOKENS },
    }),
    ...(Object.keys(sdkEnv).length > 0 && { env: sdkEnv }),
  },
});

for await (const message of stream) {
  log.processMessage(message);
}

log.close();
