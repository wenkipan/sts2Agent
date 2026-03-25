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

  assert.match(output, /=== COMBAT R7 ===/);
  assert.doesNotMatch(output, /YOUR TURN|ENEMY TURN/);
  assert.match(output, /HAND:/);
  assert.match(output, /ENEMIES:/);
  assert.doesNotMatch(output, /Encounter:/);
  assert.doesNotMatch(output, /Potions:/);
  assert.doesNotMatch(output, /Relics:/);
});

test("combat state strips noisy card, power, potion, and relic prefixes from display text", () => {
  const output = __test__.formatState(combatState);

  assert.match(output, /Powers: PYRE_POWER\(1\), RINGING_POWER\(1\)/);
  assert.match(output, /\[0\] DEFEND_IRONCLAD\+1 \(1\) Skill/);
  assert.match(output, /\[1\] BASH\+1 \(2\) Attack→Enemy/);
  assert.match(output, /\[0\] 仪式兽 100\/252 \| Intent: ATK 15 \| VULNERABLE_POWER\(3\)/);
  assert.match(output, /Potions: \[0\]ATTACK_POTION \[1\]empty \[2\]EXPLOSIVE_AMPOULE/);
  assert.match(output, /Relics: BURNING_BLOOD, RAZOR_TOOTH/);
  assert.doesNotMatch(output, /CARD\.|POWER\.|POTION\.|RELIC\./);
});

test("combat state surfaces compact power descriptions when desc is present", () => {
  const output = __test__.formatState({
    phase: "combat",
    round: 4,
    player: {
      hp: "55/80",
      energy: "3/3",
      powers: [
        {
          id: "POWER.PLATING_POWER",
          amount: 3,
          desc: "在你的回合结束时获得3点格挡。覆甲会在你的回合开始时减少1层。",
        },
      ],
    },
    hand: [],
    enemies: [
      {
        index: 0,
        name: "鬼祟珊瑚群",
        hp: "19/79",
        intent: [{ type: "attack", damage: 9, hits: 2 }],
        powers: [
          {
            id: "POWER.HARDENED_SHELL_POWER",
            amount: 20,
            desc: "{OwnerName}每回合失去的生命值不会超过{Amount}点。",
          },
        ],
      },
    ],
    draw_pile_count: 16,
    discard_pile_count: 0,
    exhaust_pile_count: 0,
  });

  assert.match(
    output,
    /Powers: PLATING_POWER\(3\) — 在你的回合结束时获得3点格挡。覆甲会在你的回合开始时减少1层。/,
  );
  assert.match(
    output,
    /HARDENED_SHELL_POWER\(20\) — 鬼祟珊瑚群每回合失去的生命值不会超过20点。/,
  );
});

test("compact action result reuses the trimmed combat formatter", () => {
  const output = __test__.formatActionResult(
    { ok: true, ...combatState },
    ["detail", "potions", "relics"],
  );

  assert.match(output, /^OK\n=== COMBAT R7 ===/);
  assert.doesNotMatch(output, /YOUR TURN|ENEMY TURN/);
  assert.doesNotMatch(output, /Encounter:/);
  assert.doesNotMatch(output, /Potions:/);
  assert.doesNotMatch(output, /Relics:/);
});

test("successful play_cards result surfaces execution summary and interruption reason", () => {
  const output = __test__.formatActionResult(
    {
      ok: true,
      played_steps: 2,
      interrupted_by: "overlay",
      phase: "choose",
      context: "simple_card_select",
      can_skip: false,
      options: [{ index: 0, id: "CARD.BASH", cost: 2, type: "Attack" }],
    },
    ["detail", "potions", "relics"],
  );

  assert.match(output, /^OK\nPLAY_CARDS: played 2 step\(s\) \| interrupted by overlay\n=== CHOOSE: simple_card_select ===/);
});

test("partial action error includes current state for continued decision-making", () => {
  const output = __test__.formatActionResult(
    {
      ok: false,
      error: "Step 2: card 'CARD.DEFEND_IRONCLAD' cannot be played",
      partial: true,
      played_steps: 2,
      failed_step: 2,
      ...combatState,
    },
    ["detail", "potions", "relics"],
  );

  assert.match(
    output,
    /^ERROR: Step 2: card 'CARD\.DEFEND_IRONCLAD' cannot be played\nPARTIAL: played 2 step\(s\), failed at step 2\n=== COMBAT R7 ===/s,
  );
  assert.match(output, /HAND:/);
  assert.match(output, /ENEMIES:/);
});

test("non-combat choose options include descriptions when available", () => {
  const output = __test__.formatState({
    phase: "choose",
    context: "card_reward",
    can_skip: true,
    run: {
      character: "CHARACTER.IRONCLAD",
      act: "ACT.OVERGROWTH",
      hp: "54/80",
      gold: 124,
      deck: [
        "CARD.STRIKE_IRONCLAD",
        "CARD.STRIKE_IRONCLAD",
        "CARD.DEFEND_IRONCLAD",
        "CARD.BASH",
      ],
    },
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
    /\[0\] PILLAGE \(1\) Attack — 造成6点伤害。抽牌直到你抽到一张非攻击牌。/,
  );
  assert.match(
    output,
    /Deck Summary \(4\): STRIKE_IRONCLAD x2, DEFEND_IRONCLAD, BASH/,
  );
});

test("map choose state omits deck details from run summary", () => {
  const output = __test__.formatState({
    phase: "choose",
    context: "map",
    run: {
      character: "CHARACTER.IRONCLAD",
      act: "ACT.OVERGROWTH",
      hp: "54/80",
      gold: 124,
      map: { col: 5, row: 11 },
      deck: [
        "CARD.STRIKE_IRONCLAD",
        "CARD.STRIKE_IRONCLAD",
        "CARD.DEFEND_IRONCLAD",
        "CARD.BASH",
      ],
    },
    options: [{ index: 0, col: 5, row: 12, type: "monster" }],
  });

  assert.match(output, /=== CHOOSE: map ===/);
  assert.match(output, /Map: \(5,11\)/);
  assert.doesNotMatch(output, /Deck Summary/);
  assert.doesNotMatch(output, /CARD\.STRIKE_IRONCLAD/);
});

test("shop card removal falls back to type when id is missing", () => {
  const output = __test__.formatState({
    phase: "choose",
    context: "shop",
    gold: 142,
    can_skip: true,
    options: [
      {
        index: 1,
        type: "card_removal",
        cost: 75,
        affordable: true,
      },
    ],
  });

  assert.match(output, /\[1\] card_removal \(75g\)/);
  assert.doesNotMatch(output, /undefined/);
});

test("reward relic options without id or rarity fall back to a stable label", () => {
  const output = __test__.formatState({
    phase: "choose",
    context: "reward",
    can_skip: true,
    options: [
      {
        index: 0,
        type: "relic",
        claimed: false,
      },
      {
        index: 1,
        type: "card_reward",
        claimed: false,
      },
    ],
  });

  assert.match(output, /\[0\] relic reward/);
  assert.doesNotMatch(output, /undefined/);
});

test("map_graph formatter summarizes route-planning graph", () => {
  const output = __test__.formatMapGraph({
    phase: "choose",
    context: "map",
    run: {
      act: "ACT.OVERGROWTH",
      map: { col: 2, row: 3 },
      map_graph: {
        width: 7,
        height: 15,
        current: { col: 2, row: 3 },
        start: {
          col: 3,
          row: -1,
          type: "monster",
          children: [{ col: 2, row: 0 }, { col: 4, row: 0 }],
        },
        boss: {
          col: 3,
          row: 15,
          type: "boss",
          children: [],
        },
        start_coords: [{ col: 2, row: 0 }, { col: 4, row: 0 }],
        nodes: [
          {
            col: 2,
            row: 3,
            type: "monster",
            visited: true,
            current: true,
            travelable: false,
            children: [{ col: 1, row: 4 }, { col: 3, row: 4 }],
          },
          {
            col: 1,
            row: 4,
            type: "rest_site",
            visited: false,
            current: false,
            travelable: true,
            children: [{ col: 1, row: 5 }],
          },
          {
            col: 3,
            row: 4,
            type: "elite",
            visited: false,
            current: false,
            travelable: true,
            children: [{ col: 3, row: 5 }],
          },
        ],
      },
    },
  });

  assert.match(output, /=== MAP GRAPH ===/);
  assert.match(output, /Act: ACT\.OVERGROWTH \| Size: 7x15/);
  assert.match(output, /Current: \(2,3\) monster/);
  assert.match(output, /Reachable now: \(1,4\) rest_site, \(3,4\) elite/);
  assert.match(output, /\(2,3\) monster \[current, visited\] -> \(1,4\), \(3,4\)/);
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

test("play_cards keeps potion ids in combat action results", () => {
  const source = readFileSync(resolve(here, "game-tools.ts"), "utf8");
  const playCardsStart = source.indexOf('tool(\n        "play_cards"');
  const nextToolStart = source.indexOf('tool(\n        "end_turn"', playCardsStart);
  const playCardsBlock = source.slice(playCardsStart, nextToolStart);

  assert.notEqual(playCardsStart, -1);
  assert.match(playCardsBlock, /formatActionResult\(data, \["detail", "relics"\]\)/);
});

test("agent-facing surface no longer references wait_for_player_turn", () => {
  const gameToolsSource = readFileSync(resolve(here, "game-tools.ts"), "utf8");
  const promptSource = readFileSync(resolve(here, "../prompts/main-system.md"), "utf8");

  assert.doesNotMatch(gameToolsSource, /wait_for_player_turn/);
  assert.doesNotMatch(promptSource, /wait_for_player_turn/);
});

test("agent-facing surface exposes the map_graph tool", () => {
  const gameToolsSource = readFileSync(resolve(here, "game-tools.ts"), "utf8");
  const promptSource = readFileSync(resolve(here, "../prompts/main-system.md"), "utf8");

  assert.match(gameToolsSource, /tool\(\n\s*"map_graph"/);
  assert.match(promptSource, /`map_graph`/);
});
