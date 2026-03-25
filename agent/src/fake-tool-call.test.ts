import test from "node:test";
import assert from "node:assert/strict";
import {
  executeFakeToolCall,
  parseFakeToolArgs,
  type FakeToolApi,
  type FakeToolTraceEvent,
} from "./fake-tool-call.js";

test("parseFakeToolArgs parses choose with explicit index", () => {
  assert.deepEqual(parseFakeToolArgs(["choose", "--index", "3"]), {
    tool: "choose",
    index: 3,
  });
});

test("parseFakeToolArgs parses choose without index as skip", () => {
  assert.deepEqual(parseFakeToolArgs(["choose"]), {
    tool: "choose",
  });
});

test("parseFakeToolArgs parses map_graph", () => {
  assert.deepEqual(parseFakeToolArgs(["map_graph"]), {
    tool: "map_graph",
  });
});

test("parseFakeToolArgs captures optional log path", () => {
  assert.deepEqual(parseFakeToolArgs(["get_state", "--log", "/tmp/trace.log"]), {
    tool: "get_state",
    logPath: "/tmp/trace.log",
  });
});

test("parseFakeToolArgs parses play_cards sequence JSON", () => {
  assert.deepEqual(
    parseFakeToolArgs(["play_cards", "--sequence", '[{"card_index":0,"target_index":1}]']),
    {
      tool: "play_cards",
      sequence: [{ card_index: 0, target_index: 1 }],
    },
  );
});

test("parseFakeToolArgs parses use_potion with optional target", () => {
  assert.deepEqual(
    parseFakeToolArgs(["use_potion", "--potion-index", "1", "--target-index", "0"]),
    {
      tool: "use_potion",
      potion_index: 1,
      target_index: 0,
    },
  );
});

test("parseFakeToolArgs parses discard_potion", () => {
  assert.deepEqual(parseFakeToolArgs(["discard_potion", "--potion-index", "2"]), {
    tool: "discard_potion",
    potion_index: 2,
  });
});

test("executeFakeToolCall formats get_state using agent-facing state formatter", async () => {
  const apiCalls: Array<{ method: string; path: string; body: unknown }> = [];
  const fakeApi: FakeToolApi = async (method, path, body) => {
    apiCalls.push({ method, path, body });
    return {
      phase: "combat",
      round: 4,
      turn: "player",
      player: { hp: "54/80", energy: "3/3" },
      hand: [{ index: 0, id: "CARD.BASH", cost: 2, can_play: true, target_type: "AnyEnemy", type: "Attack" }],
      enemies: [{ index: 0, name: "Test", hp: "20/20", intent: [{ type: "attack", damage: 8, hits: 1 }] }],
      draw_pile_count: 10,
      discard_pile_count: 4,
      exhaust_pile_count: 0,
      potions: [{ index: 0, id: "POTION.SKILL_POTION" }, null, null],
    };
  };

  const output = await executeFakeToolCall({ tool: "get_state" }, fakeApi);

  assert.deepEqual(apiCalls, [{ method: "GET", path: "/phase", body: undefined }]);
  assert.match(output, /=== COMBAT R4 ===/);
  assert.match(output, /Potions: \[0\]SKILL_POTION/);
});

test("executeFakeToolCall formats map_graph using the agent map formatter", async () => {
  const apiCalls: Array<{ method: string; path: string; body: unknown }> = [];
  const fakeApi: FakeToolApi = async (method, path, body) => {
    apiCalls.push({ method, path, body });
    return {
      run: {
        act: "ACT.UNDERDOCKS",
        map_graph: {
          width: 7,
          height: 16,
          current: { col: 3, row: 1 },
          nodes: [
            { col: 3, row: 1, type: "monster", current: true, visited: true, travelable: false, children: [{ col: 2, row: 2 }] },
            { col: 2, row: 2, type: "unknown", current: false, visited: false, travelable: true, children: [] },
          ],
        },
      },
    };
  };

  const output = await executeFakeToolCall({ tool: "map_graph" }, fakeApi);

  assert.deepEqual(apiCalls, [{ method: "GET", path: "/phase", body: undefined }]);
  assert.match(output, /=== MAP GRAPH ===/);
  assert.match(output, /Reachable now: \(2,2\) unknown/);
});

test("executeFakeToolCall maps choose without index to choose skip semantics", async () => {
  const apiCalls: Array<{ method: string; path: string; body: unknown }> = [];
  const fakeApi: FakeToolApi = async (method, path, body) => {
    apiCalls.push({ method, path, body });
    return { ok: true, phase: "choose", context: "map", options: [] };
  };

  await executeFakeToolCall({ tool: "choose" }, fakeApi);

  assert.deepEqual(apiCalls, [{ method: "POST", path: "/action", body: { type: "choose" } }]);
});

test("executeFakeToolCall reuses play_cards action formatting", async () => {
  const fakeApi: FakeToolApi = async () => ({
    ok: true,
    played_steps: 2,
    interrupted_by: "overlay",
    phase: "choose",
    context: "simple_card_select",
    can_skip: false,
    options: [{ index: 0, id: "CARD.BASH", cost: 2, type: "Attack" }],
  });

  const output = await executeFakeToolCall(
    { tool: "play_cards", sequence: [{ card_index: 0 }, { card_index: 1, target_index: 0 }] },
    fakeApi,
  );

  assert.match(output, /PLAY_CARDS: played 2 step\(s\) \| interrupted by overlay/);
  assert.match(output, /=== CHOOSE: simple_card_select ===/);
});

test("executeFakeToolCall reuses use_potion action payload", async () => {
  const apiCalls: Array<{ method: string; path: string; body: unknown }> = [];
  const fakeApi: FakeToolApi = async (method, path, body) => {
    apiCalls.push({ method, path, body });
    return { ok: true, phase: "combat", round: 1, player: { hp: "50/80", energy: "2/3" } };
  };

  await executeFakeToolCall(
    { tool: "use_potion", potion_index: 1, target_index: 0 },
    fakeApi,
  );

  assert.deepEqual(apiCalls, [
    {
      method: "POST",
      path: "/action",
      body: { type: "use_potion", potion_index: 1, target_index: 0 },
    },
  ]);
});

test("executeFakeToolCall reuses discard_potion action payload", async () => {
  const apiCalls: Array<{ method: string; path: string; body: unknown }> = [];
  const fakeApi: FakeToolApi = async (method, path, body) => {
    apiCalls.push({ method, path, body });
    return { ok: true, phase: "choose", context: "reward", options: [] };
  };

  await executeFakeToolCall(
    { tool: "discard_potion", potion_index: 2 },
    fakeApi,
  );

  assert.deepEqual(apiCalls, [
    {
      method: "POST",
      path: "/action",
      body: { type: "discard_potion", potion_index: 2 },
    },
  ]);
});

test("executeFakeToolCall emits request, raw, and formatted trace events", async () => {
  const events: FakeToolTraceEvent[] = [];
  const fakeApi: FakeToolApi = async () => ({
    ok: true,
    phase: "choose",
    context: "map",
    options: [],
  });

  await executeFakeToolCall(
    { tool: "choose", index: 1 },
    fakeApi,
    async (event) => {
      events.push(event);
    },
  );

  assert.equal(events.length, 3);
  assert.deepEqual(events[0], {
    source: "fake-tool",
    stage: "request",
    method: "POST",
    path: "/action",
    body: { type: "choose", index: 1 },
  });
  assert.deepEqual(events[1], {
    source: "fake-tool",
    stage: "raw",
    data: { ok: true, phase: "choose", context: "map", options: [] },
  });
  assert.deepEqual(events[2], {
    source: "fake-tool",
    stage: "formatted",
    text: "OK\n=== CHOOSE: map ===",
  });
});
