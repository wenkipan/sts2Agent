# End Turn Wait Merge Design

Date: 2026-03-25
Status: Approved in chat, pending implementation plan

## Goal

Remove `wait_for_player_turn` from the agent-facing MCP tool surface and make `end_turn` return the next decision-ready state by itself.

After this change, the agent loop should become:

1. `play_cards`
2. `end_turn`
3. Continue reasoning directly from the state returned by `end_turn`

## Current Behavior

### Mod HTTP API

`/action` dispatches `type: "end_turn"` to `ActionRouter.EndTurn()`.

Current `EndTurn()`:

1. Verifies the game is in combat play phase.
2. Calls `PlayerCmd.EndTurn(...)`.
3. Returns `Ok()`.

`Ok()` already serializes `StateReader.ReadContext()`, so `/action end_turn` does not return a bare success flag. It returns an immediate post-action snapshot, which is typically `phase=combat` and `turn=enemy`.

### Agent MCP Layer

The agent-side `end_turn` tool discards the returned state and renders only `OK`.

The separate `wait_for_player_turn` tool polls `/phase` until:

- `phase != combat`, or
- `phase == combat && turn == player`

That means the current responsibility split is:

- Mod: end the turn and return the immediate state
- Agent: wait until the next decision-ready state

## Approved Product Decision

The approved design is:

- Remove `wait_for_player_turn` from the prompt and MCP tool list
- Move the wait-until-decision-state responsibility into `/action end_turn`
- Keep the tool name `end_turn`
- Make `end_turn` return the next decision-ready state, not the immediate enemy-turn snapshot

## Approaches Considered

### 1. Agent-only merge

Keep the mod API unchanged and let the MCP `end_turn` tool internally call `/action end_turn` plus `/phase` polling.

Pros:

- Minimal code churn
- No mod-side behavior change

Cons:

- Waiting semantics remain duplicated in the agent layer
- Any non-agent client would still need to reimplement the polling contract

### 2. Mod API semantic upgrade

Upgrade `/action end_turn` itself so it waits until the next decision-ready state before returning.

Pros:

- Single source of truth
- Better API contract
- Simpler MCP layer

Cons:

- Requires a bounded refactor in `ActionRouter`

### 3. Introduce a new low-level action

Add something like `end_turn_and_wait`, but keep MCP exposing `end_turn`.

Pros:

- Explicit separation at the HTTP API layer

Cons:

- Adds extra concepts with little user-facing benefit

### Recommendation

Use approach 2.

This is a bounded API semantic refactor, not a combat-system rewrite. The necessary building blocks already exist:

- `StateReader.ReadContext()` for structured responses
- `StateReader.DetectPhasePublic()` for phase detection
- `OkAfterPhaseChange(...)` readiness checks that can be reused

## Target Behavior

Calling `/action` with `{ "type": "end_turn" }` in combat player phase should:

1. End the current player turn
2. Wait until the next decision-ready state is available
3. Return the structured state for that decision-ready state

Decision-ready states are:

- `phase == combat && turn == player`
- `phase == choose`
- `phase == game_over`
- `phase == main_menu`

Non-ready states:

- `phase == combat && turn == enemy`

## Design

### 1. ActionRouter end_turn flow

Change `EndTurn()` from a synchronous method returning the immediate state snapshot into an asynchronous method that:

1. Validates combat play phase
2. Calls `PlayerCmd.EndTurn(...)`
3. Awaits `WaitForDecisionState(timeoutMs: 60000)`
4. Returns `Ok()`

`Ok()` stays unchanged because it already serializes the current structured context.

### 2. Decision-state waiting helper

Add a dedicated helper in `ActionRouter`:

- `WaitForDecisionState(int timeoutMs = 60000)`

Responsibilities:

- Poll phase every 50 ms
- Return only when the game reaches a decision-ready state
- Reuse existing readiness stabilization logic before returning
- Log a timeout and fall back to `Ok()` if the state never stabilizes

### 3. Readiness stabilization

Extract the readiness checks currently embedded in `OkAfterPhaseChange(...)` into a reusable helper:

- `WaitUntilInteractable(string phase, string? context)`

Expected reuse:

- `WaitForDecisionState(...)`
- Existing `OkAfterPhaseChange(...)`

This keeps the refactor bounded and avoids duplicating UI stabilization logic.

### 4. Agent MCP changes

In `agent/src/game-tools.ts`:

- Remove the `wait_for_player_turn` tool definition
- Update the `end_turn` tool description to say it returns the next decision-ready state
- Change `end_turn` rendering from `formatActionOkOnly(data)` to `formatActionResult(data)`

In `agent/prompts/main-system.md`:

- Remove `wait_for_player_turn` from the tool list
- Remove instructions that tell the model to call `wait_for_player_turn` after `end_turn`
- Clarify that `end_turn` returns the next decision-ready state directly

## Files Expected To Change

- `mod/ActionRouter.cs`
- `agent/src/game-tools.ts`
- `agent/prompts/main-system.md`
- `agent/src/game-tools.test.ts`
- `mod/tests/Sts2Agent.Tests/Program.cs`

## Testing Strategy

## Test-first rule

Implementation should follow TDD:

1. Write a failing test
2. Observe the failure
3. Implement the minimum code to pass
4. Re-run verification

### Mod-side coverage

The existing mod test harness is lightweight and not suited for full in-engine integration testing. To keep the change testable:

- Extract at least one small decision-state helper that can be tested without the live game runtime
- Add failing tests for decision-state classification such as:
  - combat enemy turn is not ready
  - combat player turn is ready
  - choose/reward is ready
  - game_over is ready

### Agent-side coverage

Add or update tests in `agent/src/game-tools.test.ts` to ensure action results with combat, choose, and game-over payloads still render correctly when `end_turn` starts returning full state.

### Command verification

Run:

- `cd agent && npx tsc --noEmit`
- `dotnet run --project mod/tests/Sts2Agent.Tests/Sts2Agent.Tests.csproj`
- `cd mod && dotnet build -c Release`

## Scope Boundaries

In scope:

- Change `/action end_turn` semantics
- Remove `wait_for_player_turn` from the agent-facing interface
- Reuse and lightly refactor existing readiness logic

Out of scope:

- Reworking combat action semantics beyond `end_turn`
- Changing card play sequencing behavior
- Broader MCP surface redesign

## Risk Notes

Primary risk is not code volume but contract correctness:

- Returning too early during enemy-turn transitions
- Returning before overlay or choose UI is actually interactable
- Timeout behavior masking a real stuck transition

The design mitigates this by:

- Waiting specifically for decision-ready states
- Reusing existing readiness guards
- Keeping `Ok()` and `StateReader.ReadContext()` unchanged

## Implementation Follow-up

After user review of this spec, the next step is to create a concrete implementation plan and then execute it with TDD.
