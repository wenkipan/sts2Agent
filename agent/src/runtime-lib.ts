/**
 * 运行时知识库 — 从 API 响应中提取实体描述，累积写入 runtime.md
 *
 * - 只写不读（agent 通过 Read 工具读取）
 * - 每局清空（检测到 main_menu → 非 menu 转换时重置）
 */

import { writeFileSync, unlinkSync, existsSync } from "fs";
import { resolve } from "path";

interface EntityEntry {
  category: string;
  desc: string;
}

const CATEGORY_ORDER = ["卡牌", "遗物", "药水", "力量"] as const;
const IMAGE_TAG_RE = /\[\/?img\]/g;
const ENERGY_ICON_RE = /res:\/\/images\/packed\/sprite_fonts\/[a-z_]+_energy_icon\.png/g;
const STAR_ICON_RE = /res:\/\/images\/packed\/sprite_fonts\/star_icon\.png/g;

export class RuntimeLib {
  private entries = new Map<string, EntityEntry>();
  private currentHand: string[] = [];
  private filePath: string;
  private lastPhase: string | null = null;
  private dirty = false;

  constructor(knowledgePath: string) {
    this.filePath = resolve(knowledgePath, "runtime.md");
  }

  /** 每次 API 响应后调用，提取实体并更新文件 */
  ingest(data: any): void {
    if (!data || typeof data !== "object") return;

    const phase = data.phase as string | undefined;

    // 检测新局开始：main_menu → 非 menu
    if (this.lastPhase === "main_menu" && phase && phase !== "main_menu") {
      this.reset();
    }
    this.lastPhase = phase ?? this.lastPhase;

    const before = this.entries.size;
    let handChanged = false;

    if (Array.isArray(data.hand)) {
      handChanged = this.updateCurrentHand(data.hand);
    } else if (phase !== "combat") {
      handChanged = this.updateCurrentHand(undefined);
    }

    // 战斗状态
    if (phase === "combat") {
      this.extractCards(data.hand);
      this.extractPowers(data.player?.powers);
      this.extractEnemyPowers(data.enemies);
      this.extractPotions(data.potions);
      this.extractRelics(data.relics);
    }

    // 选择状态
    if (phase === "choose") {
      this.extractOptions(data.options, data.context);
      this.extractPotions(data.potions);
      this.extractRelics(data.relics);
      // run 上下文中的遗物和药水
      if (data.run) {
        this.extractRelics(data.run.relics);
        this.extractPotions(data.run.potions);
      }
    }

    // action 响应（含 ok 字段的也走一遍）
    if (data.ok != null) {
      this.extractCards(data.hand);
      this.extractPowers(data.player?.powers);
      this.extractEnemyPowers(data.enemies);
      this.extractPotions(data.potions);
      this.extractRelics(data.relics);
      this.extractOptions(data.options, data.context);
      if (data.run) {
        this.extractRelics(data.run.relics);
        this.extractPotions(data.run.potions);
      }
    }

    if (this.dirty || this.entries.size > before || handChanged) {
      this.dirty = false;
      this.flush();
    }
  }

  private add(id: string, category: string, desc: string): void {
    const normalizedDesc = this.normalizeDesc(desc);
    if (!normalizedDesc) return;
    if (this.entries.has(id)) return;
    this.entries.set(id, { category, desc: normalizedDesc });
    this.dirty = true;
  }

  private extractCards(cards: any[] | undefined): void {
    if (!cards) return;
    for (const c of cards) {
      if (c?.id && c?.desc) this.add(c.id, "卡牌", c.desc);
    }
  }

  private extractPowers(powers: any[] | undefined): void {
    if (!powers) return;
    for (const p of powers) {
      if (p?.id && p?.desc) this.add(p.id, "力量", p.desc);
    }
  }

  private extractEnemyPowers(enemies: any[] | undefined): void {
    if (!enemies) return;
    for (const e of enemies) {
      this.extractPowers(e?.powers);
    }
  }

  private extractPotions(potions: any[] | undefined): void {
    if (!potions) return;
    for (const p of potions) {
      if (p?.id && p?.desc) this.add(p.id, "药水", p.desc);
    }
  }

  private extractRelics(relics: any[] | undefined): void {
    if (!relics) return;
    for (const r of relics) {
      if (r?.id && r?.desc) this.add(r.id, "遗物", r.desc);
    }
  }

  private extractOptions(options: any[] | undefined, context: string | undefined): void {
    if (!options) return;
    for (const o of options) {
      // 卡牌选项（card_reward / shop / overlay）
      if (o?.id && o?.desc) {
        if (o.id.startsWith("CARD.")) this.add(o.id, "卡牌", o.desc);
        else if (o.id.startsWith("RELIC.")) this.add(o.id, "遗物", o.desc);
        else if (o.id.startsWith("POTION.")) this.add(o.id, "药水", o.desc);
      }
      // reward 中的遗物/药水
      if (o?.type === "relic" && o?.id && o?.desc) this.add(o.id, "遗物", o.desc);
      if (o?.type === "potion" && o?.id && o?.desc) this.add(o.id, "药水", o.desc);
    }
  }

  private updateCurrentHand(cards: any[] | undefined): boolean {
    const next = (cards ?? []).map((card) => {
      const up = Number.isInteger(card?.upgrade_level) && card.upgrade_level > 0
        ? `+${card.upgrade_level}`
        : "";
      const cost = card?.cost === -1 ? "X" : String(card?.cost ?? "?");
      const canPlay = card?.can_play ? "1" : "0";
      const target = this.normalizeTarget(card?.target_type);
      const desc = this.normalizeDesc(card?.desc) || "(no desc)";
      return `- [${card?.index ?? "?"}] ${card?.id ?? "UNKNOWN"}${up} | cost=${cost} | can_play=${canPlay} | target=${target} | desc=${desc}`;
    });

    if (next.length === this.currentHand.length && next.every((line, i) => line === this.currentHand[i])) {
      return false;
    }

    this.currentHand = next;
    return true;
  }

  private normalizeTarget(targetType: unknown): string {
    const raw = String(targetType ?? "").trim();
    if (raw === "AnyEnemy") return "enemy";
    if (raw === "None") return "none";
    return raw ? raw.toLowerCase() : "none";
  }

  private normalizeDesc(desc: unknown): string {
    return String(desc ?? "")
      .trim()
      .replace(IMAGE_TAG_RE, "")
      .replace(ENERGY_ICON_RE, "[能量]")
      .replace(STAR_ICON_RE, "[星]");
  }

  private reset(): void {
    this.entries.clear();
    this.currentHand = [];
    this.dirty = false;
    try {
      if (existsSync(this.filePath)) unlinkSync(this.filePath);
    } catch { /* ignore */ }
  }

  private flush(): void {
    if (this.entries.size === 0 && this.currentHand.length === 0) return;

    // 按类别分组
    const grouped = new Map<string, string[]>();
    for (const cat of CATEGORY_ORDER) grouped.set(cat, []);

    for (const [id, { category, desc }] of this.entries) {
      const list = grouped.get(category);
      if (list) list.push(`- ${id}: ${desc}`);
    }

    const lines = ["# 运行时知识库（本局自动生成，只读）", ""];
    if (this.currentHand.length > 0) {
      lines.push("## 当前手牌", "");
      lines.push(...this.currentHand);
      lines.push("");
    }
    for (const cat of CATEGORY_ORDER) {
      const items = grouped.get(cat)!;
      if (items.length === 0) continue;
      lines.push(`## ${cat}`, "");
      items.sort();
      lines.push(...items);
      lines.push("");
    }

    writeFileSync(this.filePath, lines.join("\n"), "utf-8");
  }
}
