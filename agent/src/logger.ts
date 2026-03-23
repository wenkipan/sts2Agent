import { createWriteStream, mkdirSync, type WriteStream } from "fs";
import { resolve } from "path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

type ContentBlock = {
  type: string;
  text?: string;
  name?: string;
  input?: unknown;
  id?: string;
  thinking?: string;
};

type APIMessage = {
  content?: ContentBlock[];
  role?: string;
};

export class Logger {
  private stream: WriteStream;
  private turnCount = 0;

  constructor(logDir: string) {
    mkdirSync(logDir, { recursive: true });
    const ts = new Date().toISOString().slice(0, 19).replace(/[:.]/g, "-");
    const logPath = resolve(logDir, `run-${ts}.log`);
    this.stream = createWriteStream(logPath, { flags: "a" });
    this.info("logger", `日志文件: ${logPath}`);
  }

  private write(level: string, category: string, msg: string) {
    const ts = new Date().toISOString().slice(11, 23);
    const line = `[${ts}] [${level.padEnd(5)}] [${category}] ${msg}`;
    console.log(line);
    this.stream.write(line + "\n");
  }

  info(category: string, msg: string) {
    this.write("INFO", category, msg);
  }

  warn(category: string, msg: string) {
    this.write("WARN", category, msg);
  }

  error(category: string, msg: string) {
    this.write("ERROR", category, msg);
  }

  processMessage(message: SDKMessage) {
    switch (message.type) {
      case "system": {
        const sys = message as SDKMessage & {
          subtype: string;
          model?: string;
          tools?: string[];
          agents?: string[];
          compact_metadata?: { trigger: string; pre_tokens: number };
        };
        if (sys.subtype === "init") {
          this.info("init", `模型: ${sys.model}`);
          if (sys.tools) this.info("init", `工具: ${sys.tools.join(", ")}`);
          if (sys.agents?.length) this.info("init", `agents: ${sys.agents.join(", ")}`);
        } else if (sys.subtype === "compact_boundary") {
          this.warn(
            "compact",
            `上下文压缩 (${sys.compact_metadata?.trigger}, 压缩前 ${sys.compact_metadata?.pre_tokens} tokens)`,
          );
        }
        break;
      }

      case "assistant": {
        this.turnCount++;
        const msg = (message as any).message as APIMessage;
        if (!msg?.content) break;

        for (const block of msg.content) {
          if (block.type === "thinking" && block.thinking) {
            const full = block.thinking.replace(/\n/g, " ");
            this.info("think", full);
          } else if (block.type === "text" && block.text) {
            const full = block.text.replace(/\n/g, " ");
            this.info("text", full);
          } else if (block.type === "tool_use") {
            const input = JSON.stringify(block.input ?? {});
            this.info("tool", `${block.name}(${input})`);
          }
        }
        break;
      }

      case "user": {
        const userMsg = (message as any).message as APIMessage;
        if (!userMsg?.content) break;
        const contents = Array.isArray(userMsg.content) ? userMsg.content : [];
        for (const block of contents) {
          if (block.type === "tool_result") {
            const rb = block as ContentBlock & { tool_use_id?: string; content?: unknown };
            const body = typeof rb.content === "string"
              ? rb.content
              : JSON.stringify(rb.content ?? "");
            const full = body.replace(/\n/g, " ");
            this.info("result", `← ${full}`);
          }
        }
        break;
      }

      case "result": {
        const res = message as SDKMessage & {
          subtype: string;
          result?: string;
          total_cost_usd: number;
          num_turns: number;
          duration_ms: number;
          usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
          modelUsage?: Record<string, { inputTokens: number; outputTokens: number; costUSD: number }>;
        };
        this.info("result", `状态: ${res.subtype}`);
        const u = res.usage;
        const tokenInfo = u ? ` | tokens: ${u.input_tokens}in/${u.output_tokens}out` + (u.cache_read_input_tokens ? ` (cache_read: ${u.cache_read_input_tokens})` : "") : "";
        this.info("result", `轮数: ${res.num_turns}, 花费: $${res.total_cost_usd.toFixed(4)}${tokenInfo}, 耗时: ${(res.duration_ms / 1000).toFixed(1)}s`);
        if (res.modelUsage) {
          for (const [model, mu] of Object.entries(res.modelUsage)) {
            this.info("result", `  ${model}: ${mu.inputTokens}in/${mu.outputTokens}out, $${mu.costUSD.toFixed(4)}`);
          }
        }
        if (res.result) {
          const full = res.result.replace(/\n/g, " ");
          this.info("result", `输出: ${full}`);
        }
        break;
      }
    }
  }

  close() {
    this.stream.end();
  }
}
