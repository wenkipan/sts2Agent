/**
 * Game API tools — 单一 MCP server，包含所有游戏操作工具
 */

import {
  createSdkMcpServer,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { readFileSync, existsSync } from "fs";
import { RuntimeLib } from "./runtime-lib.js";

// ── HTTP helpers ────────────────────────────────────────

async function api(
  base: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const url = `${base}${path}`;
  const resp = await fetch(url, {
    method,
    ...(body != null && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const text = await resp.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function text(s: string) {
  return { content: [{ type: "text" as const, text: s }] };
}

function relicId(r: any): string {
  if (typeof r === "string") return r;
  if (r && typeof r === "object") {
    if (typeof r.id === "string") return r.id;
    if (r.id != null) return String(r.id);
  }
  return String(r);
}

function formatRelics(relics: any[] | undefined): string {
  if (!relics?.length) return "";
  return relics.map(relicId).join(", ");
}

// ── Formatters ──────────────────────────────────────────

function formatState(data: any, omitCombatFields: readonly string[] = []): string {
  if (!data || typeof data !== "object") return JSON.stringify(data);

  const phase = data.phase;

  if (phase === "combat") return formatCombat(data, omitCombatFields);
  if (phase === "choose") return formatChoose(data);
  if (phase === "game_over") return "PHASE: game_over";
  if (phase === "main_menu") return "PHASE: main_menu";

  return JSON.stringify(data);
}

/**
 * Recursively remove keys from JSON-like payloads.
 * Useful when different tools want to hide noisy fields in responses.
 */
function omitFieldsDeep<T>(data: T, fields: readonly string[]): T {
  if (!fields.length) return data;
  const denied = new Set(fields);

  const walk = (value: any): any => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;

    const out: Record<string, any> = {};
    for (const [key, child] of Object.entries(value)) {
      if (denied.has(key)) continue;
      out[key] = walk(child);
    }
    return out;
  };

  return walk(data) as T;
}

function formatCombat(d: any, omitFields: readonly string[] = []): string {
  const omit = new Set(omitFields);
  const lines: string[] = [];
  lines.push(
    `=== COMBAT R${d.round} | ${d.turn === "player" ? "YOUR TURN" : "ENEMY TURN"} ===`,
  );
  if (!omit.has("detail") && d.detail) lines.push(`Encounter: ${d.detail}`);

  // Player
  const p = d.player;
  if (p) {
    let pLine = `HP ${p.hp} | Energy ${p.energy}`;
    if (p.block) pLine += ` | Block ${p.block}`;
    lines.push(pLine);
    if (p.powers?.length)
      lines.push(
        `Powers: ${p.powers.map((pw: any) => `${pw.id}(${pw.amount})`).join(", ")}`,
      );
  }

  // Hand
  if (d.hand?.length) {
    lines.push("");
    lines.push("HAND:");
    for (const c of d.hand) {
      const cost = c.cost === -1 ? "X" : c.cost;
      const playable = c.can_play ? "" : " [UNPLAYABLE]";
      const target = c.target_type === "AnyEnemy" ? "→Enemy" : "";
      const up = c.upgrade_level ? `+${c.upgrade_level}` : "";
      const kw = c.keywords?.length ? ` [${c.keywords.join(",")}]` : "";
      lines.push(
        `  [${c.index}] ${c.id}${up} (${cost}) ${c.type}${target}${kw}${playable}`,
      );
    }
  }

  // Enemies
  if (d.enemies?.length) {
    lines.push("");
    lines.push("ENEMIES:");
    for (const e of d.enemies) {
      let eLine = `  [${e.index}] ${e.name} ${e.hp}`;
      if (e.block) eLine += ` Block:${e.block}`;

      // Intent
      if (e.intent?.length) {
        const parts = e.intent.map((i: any) => {
          if (i.type === "attack") {
            return i.hits > 1
              ? `ATK ${i.damage}x${i.hits}`
              : `ATK ${i.damage}`;
          }
          return i.type.toUpperCase();
        });
        eLine += ` | Intent: ${parts.join("+")}`;
      } else if (e.move_id) {
        eLine += ` | Move: ${e.move_id}`;
      }

      if (e.powers?.length)
        eLine += ` | ${e.powers.map((pw: any) => `${pw.id}(${pw.amount})`).join(",")}`;
      if (e.is_stunned) eLine += " [STUNNED]";
      lines.push(eLine);
    }
  }

  // Piles
  lines.push("");
  lines.push(
    `Draw:${d.draw_pile_count} Discard:${d.discard_pile_count} Exhaust:${d.exhaust_pile_count}`,
  );

  // Potions
  if (!omit.has("potions") && d.potions) {
    const pots = d.potions
      .map((p: any, i: number) => (p ? `[${p.index}]${p.id}` : `[${i}]empty`))
      .join(" ");
    lines.push(`Potions: ${pots}`);
  }

  // Relics
  if (!omit.has("relics") && d.relics?.length) {
    lines.push(`Relics: ${formatRelics(d.relics)}`);
  }

  return lines.join("\n");
}

function formatChoose(d: any): string {
  const lines: string[] = [];
  lines.push(`=== CHOOSE: ${d.context} ===`);

  // Hand selection — show prompt and combat context
  if (d.context === "hand_select") {
    if (d.prompt) lines.push(`Prompt: ${d.prompt}`);
    if (d.select_mode) lines.push(`Mode: ${d.select_mode}`);
    if (d.min_select != null || d.max_select != null)
      lines.push(`Select: ${d.min_select ?? "?"}–${d.max_select ?? "?"} cards`);
  }

  if (d.event_id) lines.push(`Event: ${d.event_id}`);
  if (d.event_body) lines.push(`"${d.event_body}"`);
  if (d.dialogue_pending) lines.push(`[Ancient event dialogue pending — use choose() with no index to advance]`);
  if (d.gold != null) lines.push(`Gold: ${d.gold}`);
  if (d.can_skip != null) lines.push(`Can skip: ${d.can_skip}`);

  if (d.options?.length) {
    lines.push("");
    lines.push("OPTIONS:");
    for (const o of d.options) {
      const parts = [`[${o.index}]`];
      const includeDesc = d.context !== "hand_select" && !!o.desc;
      // Map
      if (o.col != null) parts.push(`(${o.col},${o.row}) ${o.type}`);
      // Shop items (have cost + affordable)
      else if (o.cost != null && o.affordable != null) {
        const cost = o.cost === -1 ? "X" : o.cost;
        parts.push(`${o.id} (${cost}g) ${o.type}`);
        if (o.on_sale) parts.push("[SALE]");
        if (o.affordable === false) parts.push("[can't afford]");
      }
      // Reward
      else if (o.type === "gold") parts.push(`gold +${o.amount}${o.claimed ? " [claimed]" : ""}`);
      else if (o.type === "potion") parts.push(`${o.id}${o.claimed ? " [claimed]" : ""}`);
      else if (o.type === "card_reward") parts.push(`card_reward${o.claimed ? " [claimed]" : ""}`);
      else if (o.type === "relic") parts.push(`${o.id} (${o.rarity})`);
      // Card (fallback for overlay selects etc.)
      else if (o.id && o.cost != null) {
        const cost = o.cost === -1 ? "X" : o.cost;
        parts.push(`${o.id} (${cost}) ${o.type}`);
      }
      // Event
      else if (o.text) {
        parts.push(o.text);
        if (o.enabled === false) parts.push("[disabled]");
        if (o.description) parts.push(`— ${o.description}`);
      }
      // Rest
      else if (o.type) {
        parts.push(o.type);
        if (o.enabled === false) parts.push("[disabled]");
      }
      // Fallback
      else parts.push(JSON.stringify(o));
      if (includeDesc) parts.push(`— ${o.desc}`);
      lines.push(`  ${parts.join(" ")}`);
    }
  }

  // Hand select — also show combat context (player HP, enemies, etc.)
  if (d.context === "hand_select" && d.player) {
    lines.push("");
    lines.push("--- Combat Context ---");
    const p = d.player;
    let pLine = `HP ${p.hp} | Energy ${p.energy}`;
    if (p.block) pLine += ` | Block ${p.block}`;
    lines.push(pLine);
    if (d.enemies?.length) {
      for (const e of d.enemies) {
        let eLine = `  [${e.index}] ${e.name} ${e.hp}`;
        if (e.block) eLine += ` Block:${e.block}`;
        if (e.intent?.length) {
          const parts = e.intent.map((i: any) =>
            i.type === "attack"
              ? i.hits > 1 ? `ATK ${i.damage}x${i.hits}` : `ATK ${i.damage}`
              : i.type.toUpperCase()
          );
          eLine += ` | Intent: ${parts.join("+")}`;
        }
        lines.push(eLine);
      }
    }
  }

  // Run context
  if (d.run) {
    const r = d.run;
    lines.push("");
    lines.push(`--- Run: ${r.character} ${r.act} ---`);
    lines.push(`HP ${r.hp} | Gold ${r.gold}`);
    if (r.map) lines.push(`Map: (${r.map.col},${r.map.row})`);
    if (r.deck?.length) lines.push(`Deck (${r.deck.length}): ${r.deck.join(", ")}`);
    if (r.relics?.length) lines.push(`Relics: ${formatRelics(r.relics)}`);
    if (r.potions) {
      const filled = r.potions.filter((p: any) => p != null).length;
      const max = r.potion_max_slots ?? r.potions.length;
      const pots = r.potions
        .map((p: any, i: number) => (p ? `[${p.index}]${p.id}` : null))
        .filter(Boolean)
        .join(" ");
      lines.push(`Potions (${filled}/${max}): ${pots || "empty"}`);
    }
  }

  return lines.join("\n");
}

function formatActionResult(data: any, omitFields: readonly string[] = []): string {
  const clean = omitFieldsDeep(data, omitFields);

  if (!clean || typeof clean !== "object") return String(clean);
  if (clean.ok === false) return `ERROR: ${clean.error}`;

  // Action succeeded — format the resulting state
  return "OK\n" + formatState(clean, omitFields);
}

export const __test__ = {
  formatState,
  formatActionResult,
};

function formatActionOkOnly(data: any): string {
  if (!data || typeof data !== "object") return String(data);
  if (data.ok === false) return `ERROR: ${data.error}`;
  return "OK";
}

// ── MCP Server factory ───────────────────────────────────

export function createGameTools(
  apiBase: string,
  runtimeLib?: RuntimeLib,
  paths?: { knowledgePath: string; reviewPromptPath: string },
) {
  /** 调用 API 并自动 ingest 响应到运行时知识库 */
  const gameApi = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const data = await api(apiBase, method, path, body);
    runtimeLib?.ingest(data);
    return data;
  };

  return createSdkMcpServer({
    name: "sts2",
    tools: [
      tool(
        "get_state",
        `获取当前游戏状态（phase + 完整上下文）。

何时调用：
- 对局开始时首次获取状态
- 需要确认当前 phase 时
- 通常不需要重复调用——其他工具（choose/play_cards/end_turn 等）的返回值已包含最新状态

返回格式：
- combat: 回合信息、玩家 HP/能量/格挡/powers、手牌列表、敌人列表（含意图）、牌堆计数、药水、遗物
- choose: context 类型、选项列表、can_skip、run 上下文（HP/gold/牌组/遗物）
- game_over / main_menu: 仅 phase 标识`,
        {},
        async () => {
          const data = await gameApi("GET", "/phase");
          let result = formatState(data);

          // game_over 时披露复盘提示词，驱动 agent 进入复盘工作流
          if ((data as any)?.phase === "game_over" && paths?.reviewPromptPath) {
            if (existsSync(paths.reviewPromptPath)) {
              const prompt = readFileSync(paths.reviewPromptPath, "utf-8")
                .replaceAll("{{KNOWLEDGE_PATH}}", paths.knowledgePath);
              result += "\n\n---\n" + prompt;
            }
          }

          return text(result);
        },
        { annotations: { readOnly: true } },
      ),

      tool(
        "choose",
        `选择一个选项（传 index）或跳过/离开（不传 index）。适用于所有 choose phase 场景。

使用场景与决策要点：
- map（地图选路）：权衡路径上的节点类型（monster/elite/rest/shop/event/treasure/boss）。HP 低优先休息站，牌组强时可走精英。
- reward（战后奖励）：依次领取 claimed=false 的 gold/potion/card_reward。全部领完后不传 index 离开。
- card_reward（选牌）：评估牌对当前牌组的价值——费用曲线、combo 补件、防御充足性。不需要则不传 index 跳过。不确定效果时查知识库。
- event（事件）：阅读选项文本，结合 HP/gold/牌组状态选择。
- shop（商店）：按需购买，注意 affordable 字段。不传 index 离开。
- rest_site（休息站）：选完后不传 index 离开。
- treasure（宝箱）：评估遗物价值。拿完后不传 index 离开。
- overlay 类（deck_upgrade/deck_transform 等）：根据具体选项和牌组状态决策。
- hand_select（战斗中手牌选择）：由卡牌效果触发（如 Armaments 选牌升级、Prepared 选牌弃置）。查看 prompt 了解操作类型，从 options 中选卡。支持 indices 数组多选。完成后自动回到 combat。`,
        {
          index: z.number().optional().describe("选项 index，不传表示跳过/离开"),
        },
        async ({ index }) => {
          const body: any = { type: "choose" };
          if (index != null) body.index = index;
          const data = await gameApi("POST", "/action", body);
          return text(formatActionResult(data));
        },
      ),

      tool(
        "play_cards",
        `在战斗中按顺序打出多张手牌。仅在 phase=combat 且 turn=player 时使用。

关键规则：
- sequence 中所有 card_index 均基于调用时看到的初始手牌，无需考虑打出后 index 变化
- 标有 →Enemy 的牌必须指定 target_index（基于调用时看到的初始敌人index）
- 卡片效果查阅知识库
- [UNPLAYABLE] 标记的牌不能打出
- 先完整规划本回合出牌顺序和能量cost，再一次性调用


注意查看手牌 can_play 和 cost，结合当前 energy 规划。注意 powers（buff/debuff）对伤害计算的影响。

⚠️ 交互卡中断：部分卡牌打出后需要额外选择（如 Armaments 选一张手牌升级、Prepared 选牌弃置等）。
当序列中某张牌触发这类选择时，后续卡牌不会继续打出，返回值变为 phase=choose context=hand_select。
此时需用 choose 工具完成选择，之后再继续出牌。`,
        {
          sequence: z
            .array(
              z.object({
                card_index: z.number().describe("手牌 index"),
                target_index: z
                  .number()
                  .optional()
                  .describe("目标敌人 index（AnyEnemy 类卡牌必填；基于调用时初始敌人列表）"),
              }),
            )
            .describe("按顺序打出的卡牌列表"),
        },
        async ({ sequence }) => {
          const data = await gameApi("POST", "/action", {
            type: "play_cards",
            sequence,
          });
          return text(formatActionResult(data, ["detail", "relics", "potions"]));
        },
      ),

      tool(
        "end_turn",
        `结束当前回合。仅在 phase=combat 且 turn=player 时使用。

何时调用：
- 本回合所有想打的牌已通过 play_cards 打出后
- 能量用尽或剩余手牌不值得/无法打出时
- 调用后游戏进入敌人回合，需接着调用 wait_for_player_turn 等待`,
        {},
        async () => {
          const data = await gameApi("POST", "/action", {
            type: "end_turn",
          });
          return text(formatActionOkOnly(data));
        },
      ),

      tool(
        "use_potion",
        `使用药水。

何时使用：
- 需要保全HP时
- 不要吝惜——药水是消耗品
- 需要指定目标的药水（如伤害药水）须传 target_index`,
        {
          potion_index: z.number(),
          target_index: z
            .number()
            .optional()
            .describe("目标敌人 index（需要指定目标的药水）"),
        },
        async ({ potion_index, target_index }) => {
          const body: any = { type: "use_potion", potion_index };
          if (target_index != null) body.target_index = target_index;
          const data = await gameApi("POST", "/action", body);
          return text(formatActionResult(data));
        },
      ),

      tool(
        "discard_potion",
        `丢弃一个药水以腾出药水栏位。可在任何时候使用（战斗中或战斗外）。

何时使用：
- 药水栏已满时，想要领取新药水奖励前先丢弃不需要的药水
- 丢弃价值较低的药水为更好的药水腾位`,
        {
          potion_index: z.number().describe("要丢弃的药水 index"),
        },
        async ({ potion_index }) => {
          const data = await gameApi("POST", "/action", {
            type: "discard_potion",
            potion_index,
          });
          return text(formatActionResult(data));
        },
      ),

      tool(
        "wait_for_player_turn",
        `等待敌人回合结束，返回新的战斗状态。

何时调用：仅在 phase=combat 且 turn=enemy 时
- end_turn 后 phase 仍是 combat 时，先调此工具等待敌人行动完毕
- 返回值包含新回合的完整状态（新手牌、敌人新意图等），直接用于下一轮决策
- 最长等待 60 秒，超时返回当前状态`,
        {},
        async () => {
          for (let i = 0; i < 120; i++) {
            const data = (await gameApi("GET", "/phase")) as any;
            if (data.phase !== "combat" || data.turn === "player") {
              return text(formatState(data, ["detail", "potions", "relics"]));
            }
            await new Promise((r) => setTimeout(r, 500));
          }
          // 超时后返回当前状态
          const data = await gameApi("GET", "/phase");
          return text(formatState(data as any, ["detail", "potions", "relics"]));
        },
        { annotations: { readOnly: true } },
      ),
    ],
  });
}
