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

export async function callGameApi(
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

function formatCoord(coord: { col: number; row: number } | undefined): string {
  if (!coord) return "(?,?)";
  return `(${coord.col},${coord.row})`;
}

function entityId(entity: any): string {
  if (typeof entity === "string") return entity;
  if (entity && typeof entity === "object") {
    if (typeof entity.id === "string") return entity.id;
    if (entity.id != null) return String(entity.id);
  }
  return String(entity);
}

const DISPLAY_PREFIXES = [
  "CARD.",
  "POWER.",
  "POTION.",
  "RELIC.",
];

function displayId(entity: any): string {
  const id = entityId(entity);
  for (const prefix of DISPLAY_PREFIXES) {
    if (id.startsWith(prefix)) return id.slice(prefix.length);
  }
  return id;
}

function compactText(value: unknown): string {
  return String(value).replace(/\s+/g, " ").trim();
}

function formatPowerLabel(power: any): string {
  const id = displayId(power);
  return power?.amount != null ? `${id}(${power.amount})` : id;
}

function formatPowerDesc(power: any, ownerName?: string, isPlayer = false): string {
  if (!power?.desc) return "";

  let desc = compactText(power.desc);
  if (!desc) return "";

  desc = desc.replace(/\{OnPlayer:([^|{}]+)\|\{OwnerName\}的\}/g, (_, playerText: string) =>
    isPlayer ? playerText : ownerName ? `${ownerName}的` : playerText,
  );
  if (power.amount != null) desc = desc.replaceAll("{Amount}", String(power.amount));
  if (ownerName) desc = desc.replaceAll("{OwnerName}", ownerName);

  return compactText(desc);
}

function formatPowerSummary(power: any, ownerName?: string, isPlayer = false): string {
  const label = formatPowerLabel(power);
  const desc = formatPowerDesc(power, ownerName, isPlayer);
  return desc ? `${label} — ${desc}` : label;
}

function formatRelics(relics: any[] | undefined): string {
  if (!relics?.length) return "";
  return relics.map(displayId).join(", ");
}

function formatDeckSummary(deck: any[] | undefined): string {
  if (!deck?.length) return "";

  const ordered: Array<{ id: string; count: number }> = [];
  const byId = new Map<string, { id: string; count: number }>();

  for (const card of deck) {
    const id = entityId(card);
    const existing = byId.get(id);
    if (existing) {
      existing.count += 1;
      continue;
    }
    const entry = { id, count: 1 };
    byId.set(id, entry);
    ordered.push(entry);
  }

  return ordered
    .map((entry) => {
      const label = displayId(entry.id);
      return entry.count > 1 ? `${label} x${entry.count}` : label;
    })
    .join(", ");
}

function shouldShowDeckSummary(context: string | undefined): boolean {
  return new Set([
    "card_reward",
    "shop",
    "rest_site",
    "deck_upgrade",
    "deck_transform",
    "deck_enchant",
    "deck_card_select",
  ]).has(context ?? "");
}

export function formatMapGraph(data: any): string {
  const graph = data?.run?.map_graph;
  if (!graph) return "MAP GRAPH unavailable in current state.";

  const lines: string[] = [];
  const nodes = Array.isArray(graph.nodes) ? [...graph.nodes] : [];
  nodes.sort((a, b) => (a.row - b.row) || (a.col - b.col));

  const currentNode = nodes.find((node) => node.current)
    ?? (graph.current
      ? nodes.find((node) => node.col === graph.current.col && node.row === graph.current.row)
      : undefined);
  const travelable = nodes.filter((node) => node.travelable);

  lines.push("=== MAP GRAPH ===");
  if (data?.run?.act || graph.width != null || graph.height != null) {
    lines.push(`Act: ${data?.run?.act ?? "UNKNOWN"} | Size: ${graph.width ?? "?"}x${graph.height ?? "?"}`);
  }
  if (currentNode) lines.push(`Current: ${formatCoord(currentNode)} ${currentNode.type}`);
  else if (graph.current) lines.push(`Current: ${formatCoord(graph.current)}`);
  if (graph.start) lines.push(`Start: ${formatCoord(graph.start)} ${graph.start.type}`);
  if (Array.isArray(graph.start_coords) && graph.start_coords.length) {
    lines.push(`Entry points: ${graph.start_coords.map(formatCoord).join(", ")}`);
  }
  if (graph.boss) lines.push(`Boss: ${formatCoord(graph.boss)} ${graph.boss.type}`);
  if (graph.second_boss) lines.push(`Second boss: ${formatCoord(graph.second_boss)} ${graph.second_boss.type}`);
  if (travelable.length) {
    lines.push(`Reachable now: ${travelable.map((node) => `${formatCoord(node)} ${node.type}`).join(", ")}`);
  }

  if (nodes.length) {
    lines.push("");
    lines.push("NODES:");
    for (const node of nodes) {
      const parts = [`${formatCoord(node)} ${node.type}`];
      const flags: string[] = [];
      if (node.current) flags.push("current");
      if (node.visited) flags.push("visited");
      if (node.travelable) flags.push("travelable");
      if (flags.length) parts.push(`[${flags.join(", ")}]`);
      const children = Array.isArray(node.children) ? node.children : [];
      if (children.length) parts.push(`-> ${children.map(formatCoord).join(", ")}`);
      lines.push(`  ${parts.join(" ")}`);
    }
  }

  return lines.join("\n");
}

// ── Formatters ──────────────────────────────────────────

export function formatState(data: any, omitCombatFields: readonly string[] = []): string {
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
  lines.push(`=== COMBAT R${d.round} ===`);

  // Player
  const p = d.player;
  if (p) {
    let pLine = `HP ${p.hp} | Energy ${p.energy}`;
    if (p.block) pLine += ` | Block ${p.block}`;
    lines.push(pLine);
    if (p.powers?.length)
      lines.push(
        `Powers: ${p.powers.map((pw: any) => formatPowerSummary(pw, undefined, true)).join(", ")}`,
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
        `  [${c.index}] ${displayId(c)}${up} (${cost}) ${c.type}${target}${kw}${playable}`,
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
        eLine += ` | ${e.powers.map((pw: any) => formatPowerSummary(pw, e.name)).join(", ")}`;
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
      .map((p: any, i: number) => (p ? `[${p.index}]${displayId(p)}` : `[${i}]empty`))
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
  if (["hand_select", "simple_card_select", "choose_a_card"].includes(d.context)) {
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
        if (o.id) parts.push(`${displayId(o)} (${cost}g) ${o.type}`);
        else parts.push(`${o.type ?? "unknown"} (${cost}g)`);
        if (o.on_sale) parts.push("[SALE]");
        if (o.affordable === false) parts.push("[can't afford]");
      }
      // Reward
      else if (o.type === "gold") parts.push(`gold +${o.amount}${o.claimed ? " [claimed]" : ""}`);
      else if (o.type === "potion") parts.push(`${displayId(o)}${o.claimed ? " [claimed]" : ""}`);
      else if (o.type === "card_reward") parts.push(`card_reward${o.claimed ? " [claimed]" : ""}`);
      else if (o.type === "relic") {
        const label = o.id ? displayId(o) : "relic reward";
        const rarity = o.rarity ? ` (${o.rarity})` : "";
        parts.push(`${label}${rarity}${o.claimed ? " [claimed]" : ""}`);
      }
      // Card (fallback for overlay selects etc.)
      else if (o.id && o.cost != null) {
        const cost = o.cost === -1 ? "X" : o.cost;
        parts.push(`${displayId(o)} (${cost}) ${o.type}`);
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
  if (d.in_combat && d.player) {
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
    if (r.deck?.length && shouldShowDeckSummary(d.context)) {
      lines.push(`Deck Summary (${r.deck.length}): ${formatDeckSummary(r.deck)}`);
    }
    if (r.relics?.length) lines.push(`Relics: ${formatRelics(r.relics)}`);
    if (r.potions) {
      const filled = r.potions.filter((p: any) => p != null).length;
      const max = r.potion_max_slots ?? r.potions.length;
      const pots = r.potions
        .map((p: any, i: number) => (p ? `[${p.index}]${displayId(p)}` : null))
        .filter(Boolean)
        .join(" ");
      lines.push(`Potions (${filled}/${max}): ${pots || "empty"}`);
    }
  }

  return lines.join("\n");
}

export function formatActionResult(data: any, omitFields: readonly string[] = []): string {
  const clean = omitFieldsDeep(data, omitFields);

  if (!clean || typeof clean !== "object") return String(clean);
  if (clean.ok === false) {
    const header = `ERROR: ${clean.error}`;
    const hasState = typeof clean.phase === "string";
    if (!hasState) return header;

    if (clean.partial === true) {
      const playedSteps = clean.played_steps ?? "?";
      const failedStep = clean.failed_step ?? "?";
      return `${header}\nPARTIAL: played ${playedSteps} step(s), failed at step ${failedStep}\n${formatState(clean, omitFields)}`;
    }

    return `${header}\n${formatState(clean, omitFields)}`;
  }

  // Action succeeded — format the resulting state
  let header = "OK";
  if (typeof clean.played_steps === "number") {
    header += `\nPLAY_CARDS: played ${clean.played_steps} step(s)`;
    if (typeof clean.interrupted_by === "string" && clean.interrupted_by.length > 0) {
      header += ` | interrupted by ${clean.interrupted_by}`;
    }
  }
  return `${header}\n${formatState(clean, omitFields)}`;
}

export const __test__ = {
  formatMapGraph,
  formatState,
  formatActionResult,
};

// ── MCP Server factory ───────────────────────────────────

export function createGameTools(
  apiBase: string,
  runtimeLib?: RuntimeLib,
  paths?: { knowledgePath: string; reviewPromptPath: string },
) {
  /** 调用 API 并自动 ingest 响应到运行时知识库 */
  const gameApi = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const data = await callGameApi(apiBase, method, path, body);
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
        "map_graph",
        `获取当前 run 的完整地图图结构，专门用于路线规划。

何时调用：
- 进入地图选择前后，需要看整张图时
- 战斗后回到地图，需要权衡后续多层路径时
- 休息站、商店、精英分叉前，需要重新评估路线时

说明：
- 不改变当前可点击选项；真正能走的下一步仍以 choose/map 的 options 为准
- 返回 full graph，包括所有已知节点、连线、当前坐标、起点、Boss、当前可达节点`,
        {},
        async () => {
          const data = await gameApi("GET", "/phase");
          return text(formatMapGraph(data));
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
当序列中某张牌触发这类选择时，后续卡牌不会继续打出，返回值会进入对应的 choose 选择上下文（如 hand_select、simple_card_select、choose_a_card）。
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
          return text(formatActionResult(data, ["detail", "relics"]));
        },
      ),

      tool(
        "end_turn",
        `结束当前回合，并等待直到下一个可决策状态后返回。仅在 phase=combat 且 turn=player 时使用。

何时调用：
- 本回合所有想打的牌已通过 play_cards 打出后
- 能量用尽或剩余手牌不值得/无法打出时
- 返回值直接包含下一次决策所需的完整状态`,
        {},
        async () => {
          const data = await gameApi("POST", "/action", {
            type: "end_turn",
          });
          return text(formatActionResult(data));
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
        "return_to_main_menu",
        `退出到主界面（不存档），与 continue_run 配对实现回档。

配对用法：return_to_main_menu → continue_run = 撤销到最近存档点。

游戏自动存档时机与回档效果：
- 进入新房间时存档 → 战斗中途回档会重打整场战斗
- 战斗胜利后存档（含房间快照）→ 奖励/选牌阶段回档会回到奖励阶段重新选
- 事件选完后存档 → 事件中途回档会回到事件开头重选

何时使用：
- 出牌严重失误导致大量 HP 损失时
- 选牌/遗物选错时（奖励阶段回档可重选）
- 事件选了明显亏损选项时（中途回档可重选）
- 不要在结果尚可接受时使用——回档有时间成本`,
        {},
        async () => {
          const data = await gameApi("POST", "/action", {
            type: "return_to_main_menu",
          });
          return text(formatActionResult(data));
        },
      ),

      tool(
        "continue_run",
        `从主界面加载存档继续游戏。仅在 return_to_main_menu 之后使用。

返回值包含恢复后的完整状态，可直接据此继续决策。`,
        {},
        async () => {
          const data = await gameApi("POST", "/action", {
            type: "continue_run",
          });
          return text(formatActionResult(data));
        },
      ),

    ],
  });
}
