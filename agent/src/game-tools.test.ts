import test from "node:test";
import assert from "node:assert/strict";
import { __test__ } from "./game-tools.js";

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
