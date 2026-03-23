import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RuntimeLib } from "./runtime-lib.js";

function makeCombat(hand: Array<Record<string, unknown>>) {
  return {
    phase: "combat",
    hand,
    player: {
      powers: [],
    },
    enemies: [],
    potions: [],
    relics: [],
  };
}

test("runtime.md includes a current hand section with dynamic descriptions", () => {
  const dir = mkdtempSync(join(tmpdir(), "sts2-runtime-lib-"));
  try {
    const lib = new RuntimeLib(dir);

    lib.ingest(
      makeCombat([
        {
          index: 0,
          id: "CARD.ANGER",
          cost: 0,
          can_play: true,
          target_type: "AnyEnemy",
          type: "Attack",
          desc: "造成14点伤害。将一张此牌的复制品加入你的弃牌堆。",
        },
        {
          index: 1,
          id: "CARD.DEFEND_IRONCLAD",
          cost: 1,
          can_play: false,
          target_type: "None",
          type: "Skill",
          desc: "获得8点格挡。",
        },
      ]),
    );

    const text = readFileSync(join(dir, "runtime.md"), "utf-8");
    assert.match(text, /## 当前手牌/);
    assert.match(
      text,
      /- \[0\] CARD\.ANGER \| cost=0 \| can_play=1 \| target=enemy \| desc=造成14点伤害。将一张此牌的复制品加入你的弃牌堆。/,
    );
    assert.match(
      text,
      /- \[1\] CARD\.DEFEND_IRONCLAD \| cost=1 \| can_play=0 \| target=none \| desc=获得8点格挡。/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runtime.md normalizes raw energy icon asset paths in descriptions", () => {
  const dir = mkdtempSync(join(tmpdir(), "sts2-runtime-lib-"));
  try {
    const lib = new RuntimeLib(dir);
    const energyIcon = "res://images/packed/sprite_fonts/ironclad_energy_icon.png";

    lib.ingest(
      makeCombat([
        {
          index: 0,
          id: "CARD.BLOODLETTING",
          cost: 0,
          can_play: true,
          target_type: "None",
          type: "Skill",
          desc: `失去3点生命。获得${energyIcon}${energyIcon}${energyIcon}。`,
        },
      ]),
    );

    const text = readFileSync(join(dir, "runtime.md"), "utf-8");
    assert.match(
      text,
      /- \[0\] CARD\.BLOODLETTING \| cost=0 \| can_play=1 \| target=none \| desc=失去3点生命。获得\[能量\]\[能量\]\[能量\]。/,
    );
    assert.doesNotMatch(text, /res:\/\/images\/packed\/sprite_fonts\/ironclad_energy_icon\.png/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("current hand section refreshes when card descriptions change", () => {
  const dir = mkdtempSync(join(tmpdir(), "sts2-runtime-lib-"));
  try {
    const lib = new RuntimeLib(dir);

    lib.ingest(
      makeCombat([
        {
          index: 0,
          id: "CARD.ANGER",
          cost: 0,
          can_play: true,
          target_type: "AnyEnemy",
          type: "Attack",
          desc: "造成14点伤害。",
        },
      ]),
    );
    lib.ingest(
      makeCombat([
        {
          index: 0,
          id: "CARD.ANGER",
          cost: 0,
          can_play: true,
          target_type: "AnyEnemy",
          type: "Attack",
          desc: "造成6点伤害。",
        },
      ]),
    );

    const text = readFileSync(join(dir, "runtime.md"), "utf-8");
    assert.match(text, /- \[0\] CARD\.ANGER \| cost=0 \| can_play=1 \| target=enemy \| desc=造成6点伤害。/);
    assert.doesNotMatch(text, /- \[0\] CARD\.ANGER \| cost=0 \| can_play=1 \| target=enemy \| desc=造成14点伤害。/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("current hand section is removed outside combat when no hand is present", () => {
  const dir = mkdtempSync(join(tmpdir(), "sts2-runtime-lib-"));
  try {
    const lib = new RuntimeLib(dir);

    lib.ingest(
      makeCombat([
        {
          index: 0,
          id: "CARD.ANGER",
          cost: 0,
          can_play: true,
          target_type: "AnyEnemy",
          type: "Attack",
          desc: "造成14点伤害。",
        },
      ]),
    );
    lib.ingest({
      phase: "choose",
      context: "map",
      options: [],
    });

    const text = readFileSync(join(dir, "runtime.md"), "utf-8");
    assert.doesNotMatch(text, /## 当前手牌/);
    assert.match(text, /## 卡牌/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
