import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { __test__ } from "./game-tools.js";

const here = dirname(fileURLToPath(import.meta.url));

const combatState = {
  phase: "combat",
  round: 7,
  turn: "player",
  detail: "ENCOUNTER.CEREMONIAL_BEAST_BOSS",
  player: {
    hp: "14/87",
    energy: "4/4",
    powers: [
      { id: "POWER.PYRE_POWER", amount: 1 },
      { id: "POWER.RINGING_POWER", amount: 1 },
    ],
  },
  hand: [
    {
      index: 0,
      id: "CARD.DEFEND_IRONCLAD",
      upgrade_level: 1,
      cost: 1,
      can_play: true,
      target_type: "None",
      type: "Skill",
    },
    {
      index: 1,
      id: "CARD.BASH",
      upgrade_level: 1,
      cost: 2,
      can_play: true,
      target_type: "AnyEnemy",
      type: "Attack",
    },
  ],
  enemies: [
    {
      index: 0,
      name: "仪式兽",
      hp: "100/252",
      intent: [{ type: "attack", damage: 15, hits: 1 }],
      powers: [{ id: "POWER.VULNERABLE_POWER", amount: 3 }],
    },
  ],
  draw_pile_count: 10,
  discard_pile_count: 5,
  exhaust_pile_count: 1,
  potions: [
    { index: 0, id: "POTION.ATTACK_POTION" },
    null,
    { index: 2, id: "POTION.EXPLOSIVE_AMPOULE" },
  ],
  relics: ["RELIC.BURNING_BLOOD", "RELIC.RAZOR_TOOTH"],
};

test("compact combat state omits encounter potions and relics", () => {
  const output = __test__.formatState(combatState, ["detail", "potions", "relics"]);

  assert.match(output, /=== COMBAT R7 \| YOUR TURN ===/);
  assert.match(output, /HAND:/);
  assert.match(output, /ENEMIES:/);
  assert.doesNotMatch(output, /Encounter:/);
  assert.doesNotMatch(output, /Potions:/);
  assert.doesNotMatch(output, /Relics:/);
});

test("compact action result reuses the trimmed combat formatter", () => {
  const output = __test__.formatActionResult(
    { ok: true, ...combatState },
    ["detail", "potions", "relics"],
  );

  assert.match(output, /^OK\n=== COMBAT R7 \| YOUR TURN ===/);
  assert.doesNotMatch(output, /Encounter:/);
  assert.doesNotMatch(output, /Potions:/);
  assert.doesNotMatch(output, /Relics:/);
});

test("non-combat choose options include descriptions when available", () => {
  const output = __test__.formatState({
    phase: "choose",
    context: "card_reward",
    can_skip: true,
    options: [
      {
        index: 0,
        id: "CARD.PILLAGE",
        cost: 1,
        type: "Attack",
        desc: "造成6点伤害。抽牌直到你抽到一张非攻击牌。",
      },
    ],
  });

  assert.match(output, /=== CHOOSE: card_reward ===/);
  assert.match(
    output,
    /\[0\] CARD\.PILLAGE \(1\) Attack — 造成6点伤害。抽牌直到你抽到一张非攻击牌。/,
  );
});

test("end_turn uses full action-result formatting", () => {
  const source = readFileSync(resolve(here, "game-tools.ts"), "utf8");
  const endTurnStart = source.indexOf('tool(\n        "end_turn"');
  const nextToolStart = source.indexOf('tool(\n        "use_potion"', endTurnStart);
  const endTurnBlock = source.slice(endTurnStart, nextToolStart);

  assert.notEqual(endTurnStart, -1);
  assert.match(endTurnBlock, /formatActionResult\(data\)/);
  assert.doesNotMatch(endTurnBlock, /formatActionOkOnly\(data\)/);
});

test("agent-facing surface no longer references wait_for_player_turn", () => {
  const gameToolsSource = readFileSync(resolve(here, "game-tools.ts"), "utf8");
  const promptSource = readFileSync(resolve(here, "../prompts/main-system.md"), "utf8");

  assert.doesNotMatch(gameToolsSource, /wait_for_player_turn/);
  assert.doesNotMatch(promptSource, /wait_for_player_turn/);
});
