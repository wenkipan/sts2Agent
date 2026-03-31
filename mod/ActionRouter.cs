using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using MegaCrit.Sts2.Core.AutoSlay.Helpers;
using MegaCrit.Sts2.Core.Combat;
using MegaCrit.Sts2.Core.Commands;
using MegaCrit.Sts2.Core.Context;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Assets;
using MegaCrit.Sts2.Core.GameActions;
using MegaCrit.Sts2.Core.GameActions.Multiplayer;
using MegaCrit.Sts2.Core.Logging;
using MegaCrit.Sts2.Core.Multiplayer;
using MegaCrit.Sts2.Core.Nodes.Audio;
using MegaCrit.Sts2.Core.Saves;
using MegaCrit.Sts2.Core.Map;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Nodes;
using MegaCrit.Sts2.Core.Nodes.Cards;
using MegaCrit.Sts2.Core.Nodes.Cards.Holders;
using MegaCrit.Sts2.Core.Nodes.CommonUi;
using MegaCrit.Sts2.Core.Nodes.GodotExtensions;
using MegaCrit.Sts2.Core.Nodes.Events;
using MegaCrit.Sts2.Core.Nodes.RestSite;
using MegaCrit.Sts2.Core.Nodes.Rewards;
using MegaCrit.Sts2.Core.Nodes.Rooms;
using MegaCrit.Sts2.Core.Nodes.Screens;
using MegaCrit.Sts2.Core.Nodes.Screens.CardSelection;
using MegaCrit.Sts2.Core.Nodes.Screens.Map;
using MegaCrit.Sts2.Core.Nodes.Screens.Overlays;
using MegaCrit.Sts2.Core.Nodes.Combat;
using MegaCrit.Sts2.Core.Nodes.Screens.Shops;
using MegaCrit.Sts2.Core.Nodes.Screens.TreasureRoomRelic;
using MegaCrit.Sts2.Core.Runs;

namespace Sts2Agent;

public static class ActionRouter
{
    public static string Dispatch(string json)
    {
        JsonDocument doc;
        try { doc = JsonDocument.Parse(json); }
        catch (Exception e) { return Error($"Invalid JSON: {e.Message}"); }

        var root = doc.RootElement;
        if (!root.TryGetProperty("type", out var typeProp))
            return Error("Missing 'type' field");

        string type = typeProp.GetString() ?? "";

        try
        {
            return MainThread.Execute(() => RouteAction(type, root));
        }
        catch (Exception e)
        {
            Log.Error($"[Agent] Action '{type}' failed: {e}");
            return Error(e.Message);
        }
    }

    private static async Task<string> RouteAction(string type, JsonElement root)
    {
        Log.Info($"[Agent] Action: {type} params={root}");
        var result = type switch
        {
            "play_card" => await PlayCard(root),
            "play_cards" => await PlayCards(root),
            "end_turn" => await EndTurn(),
            "use_potion" => await UsePotion(root),
            "discard_potion" => await DiscardPotion(root),
            "choose" => await Choose(root),
            "return_to_main_menu" => await ReturnToMainMenu(),
            "continue_run" => await ContinueRun(),
            _ => Error($"Unknown action type: {type}")
        };
        Log.Info($"[Agent] Result: {result}");
        return result;
    }

    // ── Combat actions ──────────────────────────────────────

    private static async Task<string> PlayCard(JsonElement root)
    {
        if (!root.TryGetProperty("card_index", out var ciProp))
            return Error("Missing 'card_index'");
        int cardIndex = ciProp.GetInt32();

        var cm = CombatManager.Instance;
        if (!cm.IsInProgress || !cm.IsPlayPhase)
            return Error("Not in play phase");

        var cs = cm.DebugOnlyGetState()!;
        var player = LocalContext.GetMe(cs);
        if (player?.PlayerCombatState == null) return Error("Player not found");

        var hand = player.PlayerCombatState.Hand.Cards;
        if (cardIndex < 0 || cardIndex >= hand.Count)
            return Error($"Card index {cardIndex} out of range (hand: {hand.Count})");

        var card = hand[cardIndex];
        if (!card.CanPlay()) return Error($"Card '{card.Id}' cannot be played");

        Creature? target = null;
        if (card.TargetType == TargetType.AnyEnemy)
        {
            if (!root.TryGetProperty("target_index", out var tiProp))
                return Error("Card requires 'target_index'");
            int ti = tiProp.GetInt32();
            var enemies = cs.HittableEnemies;
            if (ti < 0 || ti >= enemies.Count) return Error($"Target index {ti} out of range");
            target = enemies[ti];
        }

        Log.Info($"[Agent] Playing card {card.Id} target={target?.Monster?.Id}");
        if (!card.TryManualPlay(target))
            return Error($"Card '{card.Id}' cannot be played");

        // Wait for the action queue to process the card play
        for (int i = 0; i < 100; i++)
        {
            await Task.Delay(50);
            if (card.Pile == null || card.Pile.Type != PileType.Hand)
                break;
            if (!cm.IsInProgress)
                break;
        }

        // Wait for card effects to settle (hand selection or overlay may appear)
        await WaitForEffectSettle(cm);

        return Ok();
    }

    private static async Task<string> PlayCards(JsonElement root)
    {
        if (!root.TryGetProperty("sequence", out var seqProp) || seqProp.ValueKind != JsonValueKind.Array)
            return Error("Missing 'sequence' array");

        int played = 0;
        string? interruptedBy = null;
        string Fail(string msg) => ErrorWithContext(msg, played);

        var cm = CombatManager.Instance;
        if (!cm.IsInProgress || !cm.IsPlayPhase)
            return Fail("Not in play phase");

        var cs = cm.DebugOnlyGetState()!;
        var player = LocalContext.GetMe(cs);
        if (player?.PlayerCombatState == null) return Fail("Player not found");

        // Snapshot initial hand/enemies — agent indices always refer to these
        var initialHand = player.PlayerCombatState.Hand.Cards.ToList();
        var initialEnemies = cs.HittableEnemies.ToList();

        foreach (var step in seqProp.EnumerateArray())
        {
            if (!cm.IsInProgress || !cm.IsPlayPhase) break;

            if (!step.TryGetProperty("card_index", out var ciProp))
                return Fail($"Step {played}: missing 'card_index'");
            int cardIndex = ciProp.GetInt32();

            if (cardIndex < 0 || cardIndex >= initialHand.Count)
                return Fail($"Step {played}: card_index {cardIndex} out of range (initial hand: {initialHand.Count})");

            var card = initialHand[cardIndex];

            // Re-read current state — verify card is still in hand
            cs = cm.DebugOnlyGetState()!;
            player = LocalContext.GetMe(cs);
            if (player?.PlayerCombatState == null) break;

            var currentHand = player.PlayerCombatState.Hand.Cards;
            if (!currentHand.Contains(card))
                return Fail($"Step {played}: card '{card.Id}' (initial index {cardIndex}) no longer in hand");

            if (!card.CanPlay())
                return Fail($"Step {played}: card '{card.Id}' cannot be played");

            Creature? target = null;
            if (card.TargetType == TargetType.AnyEnemy)
            {
                if (!step.TryGetProperty("target_index", out var tiProp))
                    return Fail($"Step {played}: card requires 'target_index'");
                int ti = tiProp.GetInt32();
                if (ti < 0 || ti >= initialEnemies.Count)
                    return Fail($"Step {played}: target_index {ti} out of range (initial enemies: {initialEnemies.Count})");

                target = initialEnemies[ti];

                // Verify snapshot target is still a valid hittable enemy in current state.
                var currentEnemies = cs.HittableEnemies;
                if (!currentEnemies.Contains(target))
                {
                    var targetId = target.Monster != null ? target.Monster.Id.ToString() : "UNKNOWN";
                    return Fail($"Step {played}: target '{targetId}' (initial index {ti}) no longer targetable");
                }
            }

            Log.Info($"[Agent] PlayCards[{played}]: {card.Id} (initial idx {cardIndex}) target={target?.Monster?.Id}");
            if (!card.TryManualPlay(target))
                return Fail($"Step {played}: card '{card.Id}' TryManualPlay failed");

            // Wait for card to leave hand
            for (int i = 0; i < 100; i++)
            {
                await Task.Delay(50);
                if (card.Pile == null || card.Pile.Type != PileType.Hand) break;
                if (!cm.IsInProgress) break;
            }

            // Wait for card effects to settle
            await WaitForEffectSettle(cm);

            played++;

            // If hand entered selection mode or an overlay appeared, stop the sequence
            var playerHand = NPlayerHand.Instance;
            if (playerHand != null && playerHand.CurrentMode != NPlayerHand.Mode.Play
                                   && playerHand.CurrentMode != NPlayerHand.Mode.None)
            {
                Log.Info($"[Agent] PlayCards interrupted: hand in {playerHand.CurrentMode} mode after step {played}");
                interruptedBy = $"hand_mode:{playerHand.CurrentMode.ToString().ToLowerInvariant()}";
                break;
            }
            if (NOverlayStack.Instance?.ScreenCount > 0)
            {
                Log.Info($"[Agent] PlayCards interrupted: overlay appeared after step {played}");
                interruptedBy = "overlay";
                break;
            }
        }

        return AddPlayCardsSuccessMetadata(Ok(), played, interruptedBy);
    }

    private static async Task<string> EndTurn()
    {
        var cm = CombatManager.Instance;
        if (!cm.IsInProgress || !cm.IsPlayPhase) return Error("Not in play phase");

        var player = LocalContext.GetMe(cm.DebugOnlyGetState()!);
        if (player == null) return Error("Player not found");

        Log.Info("[Agent] Ending turn");
        PlayerCmd.EndTurn(player, canBackOut: false);
        await WaitForDecisionState(timeoutMs: 60000);
        return Ok();
    }

    private static async Task<string> UsePotion(JsonElement root)
    {
        if (!root.TryGetProperty("potion_index", out var piProp))
            return Error("Missing 'potion_index'");
        int potionIndex = piProp.GetInt32();

        var cm = CombatManager.Instance;
        if (!cm.IsInProgress) return Error("Not in combat");

        var cs = cm.DebugOnlyGetState()!;
        var player = LocalContext.GetMe(cs);
        if (player == null) return Error("Player not found");

        var slots = player.PotionSlots;
        if (potionIndex < 0 || potionIndex >= slots.Count)
            return Error($"Potion index {potionIndex} out of range");

        var potion = slots[potionIndex];
        if (potion == null) return Error($"No potion at index {potionIndex}");

        // Resolve target based on TargetType
        Creature? target = null;
        switch (potion.TargetType)
        {
            case TargetType.AnyEnemy:
            {
                if (!root.TryGetProperty("target_index", out var tiProp))
                    return Error("Potion requires 'target_index'");
                int ti = tiProp.GetInt32();
                var enemies = cs.HittableEnemies;
                if (ti < 0 || ti >= enemies.Count) return Error($"Target index {ti} out of range");
                target = enemies[ti];
                break;
            }
            case TargetType.AnyPlayer:
            case TargetType.AnyAlly:
            case TargetType.Self:
                target = player.Creature;
                break;
            // None, AllEnemies, RandomEnemy, TargetedNoCreature, Osty → no explicit target needed
        }

        Log.Info($"[Agent] Using potion {potion.Id} target={target?.Name}");
        potion.EnqueueManualUse(target);

        // Wait for the potion action to process
        for (int i = 0; i < 60; i++) // up to ~3s
        {
            await Task.Delay(50);
            if (!cm.IsInProgress) break;
            // Potion has been consumed (removed from slot)
            if (player.PotionSlots.Count <= potionIndex || player.PotionSlots[potionIndex] != potion)
                break;
        }

        // Wait for potion effects to settle
        await WaitForEffectSettle(cm);

        return Ok();
    }

    private static async Task<string> DiscardPotion(JsonElement root)
    {
        if (!root.TryGetProperty("potion_index", out var piProp))
            return Error("Missing 'potion_index'");
        int potionIndex = piProp.GetInt32();

        var rs = RunManager.Instance.DebugOnlyGetState();
        if (rs == null) return Error("No active run");
        var player = LocalContext.GetMe(rs);
        if (player == null) return Error("Player not found");

        var slots = player.PotionSlots;
        if (potionIndex < 0 || potionIndex >= slots.Count)
            return Error($"Potion index {potionIndex} out of range");

        var potion = slots[potionIndex];
        if (potion == null) return Error($"No potion at index {potionIndex}");

        Log.Info($"[Agent] Discarding potion {potion.Id} at slot {potionIndex}");
        var action = new DiscardPotionGameAction(player, (uint)potionIndex, CombatManager.Instance.IsInProgress);
        RunManager.Instance.ActionQueueSynchronizer.RequestEnqueue(action);

        // Wait for potion to be removed from slot
        for (int i = 0; i < 60; i++)
        {
            await Task.Delay(50);
            if (slots.Count <= potionIndex || slots[potionIndex] != potion)
                break;
        }

        return Ok();
    }

    // ── Choose — unified "pick the Nth option" ──────────────

    private static async Task<string> Choose(JsonElement root)
    {
        int index = root.TryGetProperty("index", out var idxProp) ? idxProp.GetInt32() : -1;
        var (phase, context) = StateReader.DetectPhasePublic();
        Log.Info($"[Agent] Choose: phase={phase} context={context} index={index}");

        if (phase != "choose")
            return Error($"Cannot choose in phase '{phase}'");

        return context switch
        {
            "map" => await ChooseMap(index),
            "treasure" => await ChooseTreasure(index),
            "event" => await ChooseEvent(index),
            "rest_site" => await ChooseRest(index),
            "shop" => await ChooseShop(index),
            "reward" => await ChooseReward(index),
            "card_reward" => await ChooseCardReward(index),
            "choose_a_card" or "choose_a_relic" or "choose_a_bundle"
                => await ChooseOverlayPick(index),
            "deck_upgrade" or "deck_transform" or "deck_enchant"
                or "deck_card_select" or "simple_card_select"
                => await ChooseOverlayConfirm(root, index),
            "hand_select" => await ChooseHandSelect(root, index),
            _ => Error($"Cannot choose in context '{context}'")
        };
    }

    // ── Choose: context-specific implementations ────────────

    private static async Task<string> ChooseMap(int index)
    {
        var rs = RunManager.Instance.DebugOnlyGetState();
        if (rs == null) return Error("No run");

        // Build same point list as StateReader.FillMapOptions for index consistency
        int col, row;
        var currentPoint = rs.CurrentMapPoint;
        if (currentPoint != null && currentPoint.Children.Count > 0)
        {
            var children = currentPoint.Children.ToList();
            if (index < 0 || index >= children.Count)
                return Error($"Index {index} out of range (map points: {children.Count})");
            col = children[index].coord.col;
            row = children[index].coord.row;
        }
        else if (rs.VisitedMapCoords.Count == 0)
        {
            // New act start: only StartingMapPoint is travelable
            var start = rs.Map.StartingMapPoint;
            if (start == null || index != 0)
                return Error($"Index {index} out of range (map points: {(start != null ? 1 : 0)})");
            col = start.coord.col;
            row = start.coord.row;
        }
        else
        {
            return Error("No travelable map points");
        }

        var nrun = NRun.Instance;
        if (nrun == null) return Error("No run");
        var mapScreen = nrun.GlobalUi.MapScreen;
        var uiPoints = UiHelper.FindAll<NMapPoint>(mapScreen);
        var target = uiPoints.FirstOrDefault(p => p.Point.coord.col == col && p.Point.coord.row == row);
        if (target == null) return Error($"Map point ({col},{row}) not found on screen");
        if (target.State != MapPointState.Travelable)
            return Error($"Map point ({col},{row}) not travelable (state: {target.State})");

        var (oldPhase, oldCtx) = StateReader.DetectPhasePublic();
        Log.Info($"[Agent] Selecting map point ({col},{row})");
        await UiHelper.Click(target);
        return await OkAfterPhaseChange(oldPhase, oldCtx, 5000);
    }

    private static async Task<string> ChooseTreasure(int index)
    {
        var nrun = NRun.Instance;
        var room = nrun?.TreasureRoom;
        if (room == null) return Error("Not in treasure room");

        // index == -1: leave treasure room
        if (index == -1)
        {
            var proceed = room.ProceedButton;
            if (proceed == null || !proceed.Visible || !proceed.IsEnabled)
                return Error("Treasure proceed button not available");
            Log.Info("[Agent] Leaving treasure room");
            await UiHelper.Click(proceed);
            return await OkAfterPhaseChange("choose", "treasure", 5000);
        }

        var relicHolders = UiHelper.FindAll<NTreasureRoomRelicHolder>(room)
            .Where(h => h.IsVisibleInTree() && h.IsEnabled).ToList();

        if (relicHolders.Count == 0)
        {
            // If proceed button is enabled, chest was already opened and looted
            if (room.ProceedButton?.IsEnabled == true)
                return Error("Chest already looted — use index=-1 to proceed");

            // Chest not opened yet — click the chest
            var chestButton = UiHelper.FindFirst<NClickableControl>(room);
            if (chestButton == null) return Error("Chest button not found");
            Log.Info("[Agent] Opening chest");
            await UiHelper.Click(chestButton);
            for (int i = 0; i < 40; i++)
            {
                await Task.Delay(50);
                var holders = UiHelper.FindAll<NTreasureRoomRelicHolder>(room);
                if (holders.Any(h => h.IsVisibleInTree() && h.IsEnabled)) break;
            }
            return Ok();
        }

        if (index < 0 || index >= relicHolders.Count)
            return Error($"Index {index} out of range (relics: {relicHolders.Count})");

        int gameIndex = relicHolders[index].Index;
        Log.Info($"[Agent] Claiming relic {index} (gameIndex={gameIndex})");
        RunManager.Instance.TreasureRoomRelicSynchronizer.PickRelicLocally(gameIndex);

        for (int i = 0; i < 100; i++)
        {
            await Task.Delay(50);
            if (room.ProceedButton?.IsEnabled == true) break;
        }
        return Ok();
    }

    private static async Task<string> ChooseEvent(int index)
    {
        var nrun = NRun.Instance;
        if (nrun?.EventRoom == null) return Error("Not in event room");

        // Ancient Event dialogue advancement: index -1 clicks through dialogue
        var layout = nrun.EventRoom.Layout;
        if (layout is NAncientEventLayout ancientLayout)
        {
            var hitbox = ((Node)ancientLayout).GetNodeOrNull<NClickableControl>("%DialogueHitbox");
            if (hitbox != null && hitbox is Control ctrl && ctrl.Visible && hitbox.IsEnabled)
            {
                if (index < 0)
                {
                    Log.Info("[Agent] Advancing Ancient event dialogue");
                    hitbox.EmitSignal(NClickableControl.SignalName.Released, hitbox);
                    await WaitUntil(() =>
                    {
                        // Dialogue advanced: hitbox hidden or event options appeared
                        if (!(ctrl.Visible && hitbox.IsEnabled)) return true;
                        if (UiHelper.FindAll<NEventOptionButton>(nrun.EventRoom).Count > 0) return true;
                        return false;
                    }, 3000);
                    return Ok();
                }
            }
        }

        var buttons = UiHelper.FindAll<NEventOptionButton>(nrun.EventRoom);
        if (index < 0 || index >= buttons.Count)
            return Error($"Index {index} out of range (options: {buttons.Count})");

        var buttonCount = buttons.Count;
        Log.Info($"[Agent] Choosing event option {index}");
        await UiHelper.Click(buttons[index]);
        await WaitUntil(() =>
        {
            var (p, c) = StateReader.DetectPhasePublic();
            if (p != "choose" || c != "event") return true; // left event
            return UiHelper.FindAll<NEventOptionButton>(nrun.EventRoom).Count != buttonCount; // options changed
        }, 3000);
        return Ok();
    }

    private static async Task<string> ChooseRest(int index)
    {
        var nrun = NRun.Instance;
        if (nrun?.RestSiteRoom == null) return Error("Not at rest site");

        // index == -1: leave rest site (proceed button must be enabled)
        if (index == -1)
        {
            var proceed = nrun.RestSiteRoom.ProceedButton;
            if (proceed == null || !proceed.Visible || !proceed.IsEnabled)
                return Error("Rest proceed button not available (choose a rest option first)");
            Log.Info("[Agent] Leaving rest site");
            await UiHelper.Click(proceed);
            return await OkAfterPhaseChange("choose", "rest_site", 5000);
        }

        var buttons = UiHelper.FindAll<NRestSiteButton>(nrun.RestSiteRoom);
        if (index < 0 || index >= buttons.Count)
            return Error($"Index {index} out of range (options: {buttons.Count})");

        Log.Info($"[Agent] Choosing rest option {index}");
        await UiHelper.Click(buttons[index]);
        await WaitUntil(() =>
        {
            var (phase, context) = StateReader.DetectPhasePublic();
            var proceed = nrun.RestSiteRoom?.ProceedButton;
            return AgentUiPolicy.RestChoiceResolved(
                phase,
                context,
                proceed?.Visible ?? false,
                proceed?.IsEnabled ?? false
            );
        }, 3000);
        return Ok();
    }

    private static async Task<string> ChooseShop(int index)
    {
        var nrun = NRun.Instance;
        if (nrun?.MerchantRoom == null) return Error("Not in shop");

        // index == -1: leave shop
        if (index == -1)
        {
            var proceed = nrun.MerchantRoom.ProceedButton;
            if (proceed == null || !proceed.Visible || !proceed.IsEnabled)
                return Error("Shop proceed button not available");
            Log.Info("[Agent] Leaving shop");
            await UiHelper.Click(proceed);
            return await OkAfterPhaseChange("choose", "shop", 5000);
        }

        var slots = nrun.MerchantRoom.Inventory?.GetAllSlots()
            .Where(s => s.Entry.IsStocked).ToList();
        if (slots == null || index < 0 || index >= slots.Count)
            return Error($"Index {index} out of range");

        var inventory = nrun.MerchantRoom.Inventory;
        if (inventory == null)
            return Error("Shop inventory unavailable");

        var slot = slots[index];
        if (!slot.Entry.EnoughGold)
            return Error("Not enough gold");

        if (slot is NMerchantCardRemoval)
        {
            Log.Info($"[Agent] Buying card removal (item {index})");
            _ = slot.Entry.OnTryPurchaseWrapper(inventory.Inventory);
            await WaitUntil(() => NOverlayStack.Instance?.Peek() is NDeckCardSelectScreen, 3000);
            return Ok();
        }

        Log.Info($"[Agent] Buying shop item {index}");
        await slot.Entry.OnTryPurchaseWrapper(inventory.Inventory);
        await WaitUntil(() => !slot.Entry.IsStocked, 3000);
        return Ok();
    }

    private static async Task<string> ChooseReward(int index)
    {
        var overlayStack = NOverlayStack.Instance;
        var screen = overlayStack?.Peek() as NRewardsScreen;
        if (screen == null) return Error("Not on reward screen");

        // index == -1: proceed/leave reward screen
        if (index == -1)
        {
            var node = (Node)screen;
            var proceed = UiHelper.FindFirst<NProceedButton>(node);
            if (proceed == null) return Error("No proceed button on reward screen");

            // Wait for proceed button to become enabled (up to 3s)
            if (!proceed.IsEnabled)
            {
                Log.Info("[Agent] Reward proceed disabled, waiting...");
                for (int i = 0; i < 60; i++)
                {
                    await Task.Delay(50);
                    if (proceed.IsEnabled) break;
                }
                if (!proceed.IsEnabled) return Error("Reward proceed button not enabled");
            }

            Log.Info($"[Agent] Clicking reward proceed (enabled={proceed.IsEnabled})");
            await UiHelper.Click(proceed);

            // Wait for overlay removal or map open (matching game's RewardsScreenHandler, 10s)
            for (int i = 0; i < 200; i++)
            {
                await Task.Delay(50);
                try
                {
                    bool nodeFreed = !GodotObject.IsInstanceValid(node);
                    bool notOnTop = overlayStack?.Peek() != screen;
                    bool mapOpen = NMapScreen.Instance?.IsOpen ?? false;
                    if (nodeFreed || notOnTop || mapOpen)
                    {
                        // Fallback: if map opened but overlay still on stack, remove it
                        if (mapOpen && !nodeFreed && !notOnTop)
                        {
                            Log.Info("[Agent] Map open but reward overlay stuck, removing");
                            overlayStack?.Remove(screen);
                        }
                        return Ok();
                    }
                }
                catch { /* transition in progress */ }
            }
            Log.Info("[Agent] Reward proceed timed out (10s)");
            return Ok();
        }

        var buttons = UiHelper.FindAll<NRewardButton>(screen);
        if (index < 0 || index >= buttons.Count)
            return Error($"Index {index} out of range (rewards: {buttons.Count})");

        var btn = buttons[index];
        Log.Info($"[Agent] Claiming reward {index}");
        await UiHelper.Click(btn);

        // Wait for claim to process (button disables on click, re-enables on failure)
        for (int i = 0; i < 20; i++)
        {
            await Task.Delay(50);
            if (!GodotObject.IsInstanceValid(btn)) break; // button freed = screen changed
            if (btn.IsEnabled) // re-enabled = claim failed (e.g. potions full)
            {
                return Error("Reward claim failed — potion slots may be full, discard a potion first");
            }
        }
        return Ok();
    }

    private static async Task<string> ChooseCardReward(int index)
    {
        var screen = NOverlayStack.Instance?.Peek() as NCardRewardSelectionScreen;
        if (screen == null) return Error("Not on card reward screen");
        var node = (Node)screen;

        // index == -1: skip card reward
        if (index == -1)
        {
            var altBtn = UiHelper.FindFirst<NCardRewardAlternativeButton>(node) as NClickableControl
                         ?? UiHelper.FindFirst<NBackButton>(node) as NClickableControl;
            if (altBtn == null) return Error("No skip button on card reward screen");

            Log.Info($"[Agent] Skipping card reward via {altBtn.GetType().Name}");
            await UiHelper.Click(altBtn);
            await WaitScreenClosed(node, 5000);
            return Ok();
        }

        var holders = UiHelper.FindAll<NCardHolder>(screen);
        if (index < 0 || index >= holders.Count)
            return Error($"Index {index} out of range (cards: {holders.Count})");

        Log.Info($"[Agent] Picking card reward {index}");
        holders[index].EmitSignal(NCardHolder.SignalName.Pressed, holders[index]);
        await WaitScreenClosed(node, 3000);
        return Ok();
    }

    // ── Choose: hand card selection (in-combat) ───────────────

    private static async Task<string> ChooseHandSelect(JsonElement root, int singleIndex)
    {
        var hand = NPlayerHand.Instance;
        if (hand == null) return Error("No player hand");
        if (hand.CurrentMode != NPlayerHand.Mode.SimpleSelect
            && hand.CurrentMode != NPlayerHand.Mode.UpgradeSelect)
            return Error($"Hand not in selection mode (mode: {hand.CurrentMode})");

        // Collect indices — support both single 'index' and 'indices' array
        var indices = new List<int>();
        if (root.TryGetProperty("indices", out var indicesProp))
        {
            foreach (var el in indicesProp.EnumerateArray())
                indices.Add(el.GetInt32());
        }
        else if (singleIndex >= 0)
        {
            indices.Add(singleIndex);
        }
        else
        {
            return Error("Missing 'index' or 'indices'");
        }

        var holders = hand.ActiveHolders;

        foreach (var idx in indices)
        {
            if (idx < 0 || idx >= holders.Count)
                return Error($"Index {idx} out of range (selectable cards: {holders.Count})");

            var holder = holders[idx];
            Log.Info($"[Agent] Hand select: card {idx} ({holder.CardNode?.Model?.Id})");
            holder.EmitSignal(NCardHolder.SignalName.Pressed, holder);
            // Selection logic is synchronous on signal; short delay for UI animation
            await Task.Delay(100);

            // If selection auto-completed (MaxSelect reached), we're done
            if (hand.CurrentMode == NPlayerHand.Mode.Play || hand.CurrentMode == NPlayerHand.Mode.None)
            {
                Log.Info("[Agent] Hand selection auto-completed");
                await WaitForEffectSettle(CombatManager.Instance);
                return Ok();
            }
        }

        // Check if confirm button is available and enabled (MinSelect <= count < MaxSelect)
        var confirmBtn = hand.GetNodeOrNull<NConfirmButton>("%SelectModeConfirmButton");
        if (confirmBtn != null && confirmBtn.IsEnabled)
        {
            Log.Info("[Agent] Clicking hand select confirm");
            await UiHelper.Click(confirmBtn);

            // Wait for selection mode to end
            for (int i = 0; i < 40; i++)
            {
                await Task.Delay(50);
                if (hand.CurrentMode == NPlayerHand.Mode.Play || hand.CurrentMode == NPlayerHand.Mode.None)
                    break;
            }
        }

        await WaitForEffectSettle(CombatManager.Instance);
        return Ok();
    }

    // ── Choose: overlay implementations ─────────────────────

    private static async Task<string> ChooseOverlayPick(int index)
    {
        var screen = NOverlayStack.Instance?.Peek();
        if (screen == null) return Error("No overlay screen");
        var node = (Node)screen;

        // index == -1: close overlay via back button
        if (index == -1)
        {
            var back = UiHelper.FindFirst<NBackButton>(node) as NClickableControl;
            if (back == null) return Error($"No back button on {screen.GetType().Name}");
            Log.Info($"[Agent] Closing overlay {screen.GetType().Name} via back button");
            await UiHelper.Click(back);
            await WaitScreenClosed(node, 5000);
            return Ok();
        }

        if (screen is NChooseACardSelectionScreen)
        {
            var holders = UiHelper.FindAll<NCardHolder>(node);
            if (index < 0 || index >= holders.Count)
                return Error($"Index {index} out of range (items: {holders.Count})");
            Log.Info($"[Agent] Picking card {index}");
            holders[index].EmitSignal(NCardHolder.SignalName.Pressed, holders[index]);
            await WaitScreenClosed(node, 3000);
            return Ok();
        }

        if (screen is NChooseARelicSelection)
        {
            var items = UiHelper.FindAll<NClickableControl>(node);
            if (index < 0 || index >= items.Count)
                return Error($"Index {index} out of range (items: {items.Count})");
            Log.Info($"[Agent] Picking relic {index}");
            await UiHelper.Click(items[index]);
            await WaitScreenClosed(node, 3000);
            return Ok();
        }

        if (screen is NChooseABundleSelectionScreen)
        {
            var bundles = UiHelper.FindAll<NCardBundle>(node);
            if (index < 0 || index >= bundles.Count)
                return Error($"Index {index} out of range (bundles: {bundles.Count})");
            Log.Info($"[Agent] Picking bundle {index}");
            await UiHelper.Click(bundles[index].Hitbox);
            var confirm = UiHelper.FindFirst<NConfirmButton>(node);
            if (confirm != null)
            {
                await WaitEnabled(confirm, 3000);
                await UiHelper.Click(confirm);
                await WaitScreenClosed(node, 5000);
            }
            return Ok();
        }

        return Error($"Overlay pick not supported for {screen.GetType().Name}");
    }

    private static async Task<string> ChooseOverlayConfirm(JsonElement root, int singleIndex)
    {
        var indices = new List<int>();
        if (root.TryGetProperty("indices", out var indicesProp))
        {
            foreach (var el in indicesProp.EnumerateArray())
                indices.Add(el.GetInt32());
        }
        else if (singleIndex >= 0)
        {
            indices.Add(singleIndex);
        }
        else
        {
            // index == -1: close overlay via back button
            var overlayScreen = NOverlayStack.Instance?.Peek();
            if (overlayScreen != null)
            {
                var overlayNode = (Node)overlayScreen;
                var back = UiHelper.FindFirst<NBackButton>(overlayNode) as NClickableControl;
                if (back != null)
                {
                    Log.Info($"[Agent] Closing overlay {overlayScreen.GetType().Name} via back button");
                    await UiHelper.Click(back);
                    await WaitScreenClosed(overlayNode, 5000);
                    return Ok();
                }
            }
            return Error("Missing 'index' or 'indices'");
        }

        var screen = NOverlayStack.Instance?.Peek();
        if (screen == null) return Error("No overlay screen");
        var node = (Node)screen;

        var cardHolders = UiHelper.FindAll<NGridCardHolder>(node);
        if (cardHolders.Count == 0) return Error("No card holders found");

        foreach (var idx in indices)
        {
            if (idx < 0 || idx >= cardHolders.Count)
                return Error($"Index {idx} out of range (items: {cardHolders.Count})");

            Log.Info($"[Agent] Selecting card {idx}");
            var ch = cardHolders[idx];
            ch.EmitSignal(NCardHolder.SignalName.Pressed, ch);
            // Selection logic is synchronous on signal; short delay for UI animation
            await Task.Delay(100);
        }

        if (AgentUiPolicy.OverlaySelectionCompleted(IsOverlayStillOpen(node)))
            return Ok();

        var singlePreview = node is Control c1 ? c1.GetNodeOrNull<Control>("%UpgradeSinglePreviewContainer") : null;
        var multiPreview = node is Control c2 ? c2.GetNodeOrNull<Control>("%UpgradeMultiPreviewContainer") : null;
        var genericPreview = node is Control c3 ? c3.GetNodeOrNull<Control>("%PreviewContainer") : null;

        Control? visiblePreview = null;
        for (int i = 0; i < 20; i++)
        {
            if (singlePreview?.Visible == true) { visiblePreview = singlePreview; break; }
            if (multiPreview?.Visible == true) { visiblePreview = multiPreview; break; }
            if (genericPreview?.Visible == true) { visiblePreview = genericPreview; break; }
            var mainConfirm = node is Control c4 ? c4.GetNodeOrNull<NConfirmButton>("%Confirm") : null;
            if (mainConfirm != null && mainConfirm.IsEnabled)
            {
                Log.Info("[Agent] Clicking main confirm");
                await UiHelper.Click(mainConfirm);
                await WaitUntil(() =>
                {
                    if (genericPreview?.Visible == true) return true;
                    if (singlePreview?.Visible == true) return true;
                    if (multiPreview?.Visible == true) return true;
                    if (!GodotObject.IsInstanceValid(node) || !(node as Control)!.IsVisibleInTree()) return true;
                    return false;
                }, 3000);
                if (genericPreview?.Visible == true) { visiblePreview = genericPreview; break; }
                if (!GodotObject.IsInstanceValid(node) || !(node as Control)!.IsVisibleInTree())
                    return Ok();
            }
            await Task.Delay(100);
        }

        if (visiblePreview != null)
        {
            var previewConfirm = visiblePreview.GetNodeOrNull<NConfirmButton>("Confirm")
                                 ?? visiblePreview.GetNodeOrNull<NConfirmButton>("%PreviewConfirm");
            if (previewConfirm == null)
                previewConfirm = UiHelper.FindAll<NConfirmButton>(node).FirstOrDefault(b => b.IsEnabled);
            if (previewConfirm != null)
            {
                await WaitEnabled(previewConfirm, 5000);
                Log.Info("[Agent] Clicking preview confirm");
                await UiHelper.Click(previewConfirm);
                await WaitScreenClosed(node, 5000);
            }
            else
            {
                return Error("Preview visible but no confirm button found");
            }
        }
        else
        {
            var fallback = UiHelper.FindAll<NConfirmButton>(node).FirstOrDefault(b => b.IsEnabled);
            if (fallback != null)
            {
                Log.Info("[Agent] Clicking fallback confirm");
                await UiHelper.Click(fallback);
                await WaitScreenClosed(node, 5000);
            }
            else if (!GodotObject.IsInstanceValid(node) || !(node as Control)!.IsVisibleInTree())
            {
                return Ok();
            }
            else
            {
                return Error("No preview or confirm button found");
            }
        }

        return Ok();
    }

    // ── Meta actions: return to main menu / continue run ──────

    private static async Task<string> ReturnToMainMenu()
    {
        var (phase, _) = StateReader.DetectPhasePublic();
        if (phase == "main_menu")
            return Error("Already at main menu");

        Log.Info("[Agent] Returning to main menu (no save)");
        NRunMusicController.Instance?.StopMusic();
        await NGame.Instance.ReturnToMainMenu();

        return """{"ok":true,"phase":"main_menu"}""";
    }

    private static async Task<string> ContinueRun()
    {
        var (phase, _) = StateReader.DetectPhasePublic();
        if (phase != "main_menu")
            return Error($"Not at main menu (current phase: {phase})");

        var saveResult = SaveManager.Instance.LoadRunSave();
        if (saveResult == null || !saveResult.Success || saveResult.SaveData == null)
            return Error("No saved run found");

        var save = saveResult.SaveData;
        var runState = RunState.FromSerializable(save);

        Log.Info($"[Agent] Continuing run: character={save.Players[0].CharacterId}");
        NAudioManager.Instance?.StopMusic();
        RunManager.Instance.SetUpSavedSinglePlayer(runState, save);

        SfxCmd.Play(runState.Players[0].Character.CharacterTransitionSfx);
        await NGame.Instance.Transition.FadeOut(0.8f,
            runState.Players[0].Character.CharacterSelectTransitionPath);
        NGame.Instance.ReactionContainer.InitializeNetworking(
            new NetSingleplayerGameService());
        await NGame.Instance.LoadRun(runState, save.PreFinishedRoom);
        await NGame.Instance.Transition.FadeIn();

        // Wait for the game to reach a decision-ready state
        await WaitForDecisionState(15000);
        return Ok();
    }

    // ── Async helpers ────────────────────────────────────────

    private static async Task WaitUntil(Func<bool> predicate, int timeoutMs = 3000)
    {
        for (int i = 0; i < timeoutMs / 50; i++)
        {
            try { if (predicate()) return; } catch { /* UI node may be invalid during transition */ }
            await Task.Delay(50);
        }
        Log.Info("[Agent] WaitUntil timed out");
    }

    /// <summary>
    /// After a card leaves hand, wait until card effects settle.
    /// Detects hand selection mode (e.g. Armaments upgrade pick) or overlay screens
    /// (e.g. Headbutt discard pile pick) appearing as a result of the card's OnPlay.
    /// </summary>
    private static async Task WaitForEffectSettle(CombatManager cm)
    {
        for (int i = 0; i < 20; i++) // up to ~1s
        {
            await Task.Delay(50);
            if (!cm.IsInProgress) return;

            // Hand entered card selection mode (FromHand / FromHandForUpgrade etc.)
            var hand = NPlayerHand.Instance;
            if (hand != null && hand.CurrentMode != NPlayerHand.Mode.Play
                             && hand.CurrentMode != NPlayerHand.Mode.None)
                return;

            // An overlay screen appeared (FromSimpleGrid etc.)
            if (NOverlayStack.Instance?.ScreenCount > 0)
                return;
        }
    }

    private static async Task WaitEnabled(NConfirmButton btn, int timeoutMs)
    {
        for (int i = 0; i < timeoutMs / 50; i++)
        {
            if (btn.IsEnabled) return;
            await Task.Delay(50);
        }
    }

    private static async Task WaitScreenClosed(Node node, int timeoutMs)
    {
        for (int i = 0; i < timeoutMs / 50; i++)
        {
            if (!GodotObject.IsInstanceValid(node) || !(node as Control)!.IsVisibleInTree()) return;
            await Task.Delay(50);
        }
    }

    private static DecisionStateSnapshot ReadDecisionStateSnapshot()
    {
        var (phase, context) = StateReader.DetectPhasePublic();
        string? turn = phase == "combat"
            ? (CombatManager.Instance.IsPlayPhase ? "player" : "enemy")
            : null;
        return new DecisionStateSnapshot(phase, turn, context);
    }

    private static async Task WaitForDecisionState(int timeoutMs = 60000)
    {
        for (int i = 0; i < timeoutMs / 50; i++)
        {
            await Task.Delay(50);
            try
            {
                var snapshot = ReadDecisionStateSnapshot();
                if (!DecisionState.IsDecisionReady(snapshot))
                    continue;

                await WaitUntilInteractable(snapshot.Phase, snapshot.Context);
                return;
            }
            catch
            {
                // Phase detection can fail while scenes are transitioning.
            }
        }

        Log.Info("[Agent] WaitForDecisionState timed out");
    }

    private static async Task WaitUntilInteractable(string phase, string? context)
    {
        if (phase == "combat")
        {
            for (int i = 0; i < 60; i++)
            {
                var cm = CombatManager.Instance;
                var cs = cm.DebugOnlyGetState();
                if (cs != null)
                {
                    var player = LocalContext.GetMe(cs);
                    if (player?.PlayerCombatState != null) return;
                }
                await Task.Delay(50);
            }

            return;
        }

        switch (AgentUiPolicy.GetInteractableWaitKind(context))
        {
            case InteractableWaitKind.RestSite:
                await WaitUntil(() =>
                {
                    var room = NRun.Instance?.RestSiteRoom;
                    return room != null && UiHelper.FindAll<NRestSiteButton>(room).Count > 0;
                });
                return;
            case InteractableWaitKind.Event:
                await WaitUntil(() =>
                {
                    var er = NRun.Instance?.EventRoom;
                    if (er == null) return false;
                    if (UiHelper.FindAll<NEventOptionButton>(er).Count > 0) return true;
                    if (er.Layout is NAncientEventLayout ael)
                    {
                        var hb = ((Node)ael).GetNodeOrNull<NClickableControl>("%DialogueHitbox");
                        if (hb is Control c && c.Visible && hb.IsEnabled) return true;
                    }
                    return false;
                });
                return;
            case InteractableWaitKind.Shop:
                await WaitUntil(() =>
                    NRun.Instance?.MerchantRoom?.Inventory?.GetAllSlots()?.Any() == true);
                return;
            case InteractableWaitKind.Treasure:
                await WaitUntil(() =>
                {
                    var room = NRun.Instance?.TreasureRoom;
                    if (room == null) return false;
                    if (room.ProceedButton?.Visible == true) return true;
                    if (UiHelper.FindFirst<NClickableControl>(room) != null) return true;
                    return UiHelper.FindAll<NTreasureRoomRelicHolder>(room).Any(h => h.IsVisibleInTree());
                });
                return;
            case InteractableWaitKind.Overlay:
                await WaitUntil(() =>
                {
                    var screen = NOverlayStack.Instance?.Peek();
                    if (screen == null) return false;
                    var node = (Node)screen;
                    return UiHelper.FindAll<NGridCardHolder>(node).Count > 0
                        || UiHelper.FindAll<NCardHolder>(node).Count > 0
                        || UiHelper.FindAll<NConfirmButton>(node).Count > 0
                        || UiHelper.FindFirst<NBackButton>(node) != null;
                });
                return;
        }
    }

    private static bool IsOverlayStillOpen(Node? node) =>
        node is Control control
        && GodotObject.IsInstanceValid(node)
        && control.IsVisibleInTree();

    // ── Helpers ─────────────────────────────────────────────

    private static string Ok()
    {
        try
        {
            var ctx = StateReader.ReadContext();
            return JsonSerializer.Serialize(ctx, JsonOpts);
        }
        catch
        {
            return """{"ok":true}""";
        }
    }

    internal static string AddPlayCardsSuccessMetadata(string baseJson, int playedSteps, string? interruptedBy)
    {
        try
        {
            var result = JsonNode.Parse(baseJson)?.AsObject() ?? new JsonObject();
            result["played_steps"] = playedSteps;
            if (!string.IsNullOrWhiteSpace(interruptedBy))
                result["interrupted_by"] = interruptedBy;
            return result.ToJsonString(JsonOpts);
        }
        catch
        {
            var result = new JsonObject
            {
                ["ok"] = true,
                ["played_steps"] = playedSteps
            };
            if (!string.IsNullOrWhiteSpace(interruptedBy))
                result["interrupted_by"] = interruptedBy;
            return result.ToJsonString(JsonOpts);
        }
    }

    private static async Task<string> OkAfterPhaseChange(string oldPhase, string? oldContext, int timeoutMs = 3000)
    {
        for (int i = 0; i < timeoutMs / 50; i++)
        {
            await Task.Delay(50);
            try
            {
                var snapshot = ReadDecisionStateSnapshot();
                if (snapshot.Phase != oldPhase || snapshot.Context != oldContext)
                {
                    var remainingMs = Math.Max(250, timeoutMs - ((i + 1) * 50));
                    if (DecisionState.WaitKindAfterPhaseChange(snapshot) == PhaseTransitionWaitKind.DecisionReady)
                        await WaitForDecisionState(remainingMs);
                    else
                        await WaitUntilInteractable(snapshot.Phase, snapshot.Context);
                    return Ok();
                }
            }
            catch { /* phase detection may fail during transition */ }
        }
        Log.Info($"[Agent] OkAfterPhaseChange timed out from '{oldPhase}:{oldContext}'");
        return Ok();
    }

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false
    };

    private static string ErrorWithContext(string msg, int playedSteps)
    {
        try
        {
            var result = new JsonObject();
            var ctx = StateReader.ReadContext();
            foreach (var kv in ctx)
            {
                result[kv.Key] = JsonSerializer.SerializeToNode(kv.Value, JsonOpts);
            }

            result["ok"] = false;
            result["error"] = msg;

            if (playedSteps > 0)
            {
                result["partial"] = true;
                result["played_steps"] = playedSteps;
                result["failed_step"] = playedSteps;
            }

            return result.ToJsonString(JsonOpts);
        }
        catch
        {
            return Error(msg);
        }
    }

    private static string Error(string msg)
    {
        msg = msg.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n");
        return $"{{\"ok\":false,\"error\":\"{msg}\"}}";
    }
}
