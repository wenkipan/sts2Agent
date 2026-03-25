using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using Godot;
using MegaCrit.Sts2.Core.AutoSlay.Helpers;
using MegaCrit.Sts2.Core.Combat;
using MegaCrit.Sts2.Core.Context;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Entities.Creatures;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Entities.Merchant;
using MegaCrit.Sts2.Core.Entities.RestSite;
using MegaCrit.Sts2.Core.Helpers;
using MegaCrit.Sts2.Core.Map;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Nodes;
using MegaCrit.Sts2.Core.Nodes.Cards.Holders;
using MegaCrit.Sts2.Core.Nodes.Combat;
using MegaCrit.Sts2.Core.Nodes.Events;
using MegaCrit.Sts2.Core.Nodes.Events.Custom.CrystalSphere;
using MegaCrit.Sts2.Core.Nodes.RestSite;
using MegaCrit.Sts2.Core.Nodes.Rewards;
using MegaCrit.Sts2.Core.Nodes.Rooms;
using MegaCrit.Sts2.Core.Nodes.Screens;
using MegaCrit.Sts2.Core.Nodes.Screens.CardSelection;
using MegaCrit.Sts2.Core.Nodes.Screens.GameOverScreen;
using MegaCrit.Sts2.Core.Nodes.Screens.Map;
using MegaCrit.Sts2.Core.Nodes.Screens.Overlays;
using MegaCrit.Sts2.Core.Nodes.Screens.Shops;
using MegaCrit.Sts2.Core.Nodes.Screens.TreasureRoomRelic;
using MegaCrit.Sts2.Core.Rewards;
using MegaCrit.Sts2.Core.Rooms;
using MegaCrit.Sts2.Core.Logging;
using MegaCrit.Sts2.Core.MonsterMoves.Intents;
using MegaCrit.Sts2.Core.Runs;

namespace Sts2Agent;

public static class StateReader
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false
    };

    private static string J(object o) => JsonSerializer.Serialize(o, JsonOpts);

    /// <summary>安全获取 LocString 描述文本，失败返回 null</summary>
    private static string? GetDesc(Func<string?> getter)
    {
        try
        {
            var raw = getter();
            if (string.IsNullOrWhiteSpace(raw)) return null;
            var normalized = AgentTextNormalizer.Normalize(raw);
            return string.IsNullOrWhiteSpace(normalized) ? null : normalized;
        }
        catch { return null; }
    }

    // ── GET /phase ────────────────────────────────────────

    public static string ReadPhase()
    {
        return MainThread.Read(() =>
        {
            var result = new Dictionary<string, object>();
            var (phase, context) = DetectPhase();
            result["phase"] = phase;

            try
            {
                switch (phase)
                {
                    case "combat":
                        FillCombat(result);
                        break;
                    case "choose":
                        if (context != null) result["context"] = context;
                        if (CombatManager.Instance.IsInProgress)
                            result["in_combat"] = true;
                        FillChoose(result, context);
                        FillRun(result);
                        break;
                    case "game_over":
                    case "main_menu":
                        break;
                }
            }
            catch (Exception e)
            {
                Log.Error($"[Agent] ReadPhase error: {e.Message}");
            }

            return J(result);
        });
    }

    // ── Phase detection ───────────────────────────────────

    internal static (string phase, string? context) DetectPhasePublic() => DetectPhase();

    private static (string phase, string? context) DetectPhase()
    {
        // 1. Overlay screens — checked first because overlays can appear during combat
        //    (e.g., HEADBUTT opens NSimpleCardSelectScreen to pick from discard pile)
        var overlayStack = NOverlayStack.Instance;
        if (overlayStack != null && overlayStack.ScreenCount > 0)
        {
            var screen = overlayStack.Peek();
            if (screen != null)
            {
                if (screen is NGameOverScreen) return ("game_over", null);
                string ctx = screen switch
                {
                    NRewardsScreen => "reward",
                    NCardRewardSelectionScreen => "card_reward",
                    _ => OverlayContext(screen)
                };
                return ("choose", ctx);
            }
        }

        // 2. In-combat hand card selection (e.g. Armaments upgrade pick, Prepared discard)
        //    NPlayerHand.SelectCards sets CurrentMode but does NOT push an overlay.
        var playerHand = NPlayerHand.Instance;
        if (playerHand != null && playerHand.CurrentMode != NPlayerHand.Mode.Play
                               && playerHand.CurrentMode != NPlayerHand.Mode.None)
            return ("choose", "hand_select");

        // 3. Combat (no overlay or hand selection requiring player input)
        var cm = CombatManager.Instance;
        if (cm.IsInProgress)
            return ("combat", null);

        // 3. Map screen open → player choosing next node
        var mapScreen = NMapScreen.Instance;
        if (mapScreen != null && mapScreen.IsOpen)
            return ("choose", "map");

        // 4. Room-specific
        var rs = RunManager.Instance.DebugOnlyGetState();
        if (rs != null)
        {
            var room = rs.CurrentRoom;
            if (room != null)
            {
                return room.RoomType switch
                {
                    RoomType.Event => ("choose", "event"),
                    RoomType.Shop => ("choose", "shop"),
                    RoomType.RestSite => ("choose", "rest_site"),
                    RoomType.Treasure => ("choose", "treasure"),
                    RoomType.Monster or RoomType.Elite or RoomType.Boss => ("combat", null),
                    _ => ("choose", "map")
                };
            }
            return ("choose", "map");
        }

        return ("main_menu", null);
    }

    private static string OverlayContext(IOverlayScreen screen)
    {
        return screen switch
        {
            NDeckUpgradeSelectScreen => "deck_upgrade",
            NDeckTransformSelectScreen => "deck_transform",
            NDeckEnchantSelectScreen => "deck_enchant",
            NDeckCardSelectScreen => "deck_card_select",
            NSimpleCardSelectScreen => "simple_card_select",
            NChooseACardSelectionScreen => "choose_a_card",
            NChooseABundleSelectionScreen => "choose_a_bundle",
            NChooseARelicSelection => "choose_a_relic",
            NCrystalSphereScreen => "crystal_sphere",
            _ => screen.GetType().Name
        };
    }

    // ── Fill: choose (unified) ────────────────────────────

    private static void FillChoose(Dictionary<string, object> r, string? context)
    {
        var options = new List<Dictionary<string, object>>();
        bool canSkip = false;

        switch (context)
        {
            case "map":
                FillMapOptions(options);
                break;
            case "event":
                FillEventOptions(r, options);
                break;
            case "reward":
                FillRewardOptions(options);
                canSkip = true;
                break;
            case "card_reward":
                FillCardRewardOptions(options);
                canSkip = true;
                break;
            case "shop":
                FillShopOptions(r, options);
                canSkip = true;
                break;
            case "rest_site":
                FillRestOptions(options);
                break;
            case "treasure":
                FillTreasureOptions(options, ref canSkip);
                break;
            case "hand_select":
                FillHandSelectOptions(r, options);
                break;
            default:
                FillOverlayOptions(options);
                break;
        }

        r["options"] = options;
        r["can_skip"] = canSkip;
    }

    private static void FillMapOptions(List<Dictionary<string, object>> options)
    {
        var rs = RunManager.Instance.DebugOnlyGetState();
        if (rs == null) return;

        var currentPoint = rs.CurrentMapPoint;
        if (currentPoint != null && currentPoint.Children.Count > 0)
        {
            var children = currentPoint.Children.ToList();
            for (int i = 0; i < children.Count; i++)
            {
                options.Add(new Dictionary<string, object>
                {
                    ["index"] = i,
                    ["col"] = children[i].coord.col,
                    ["row"] = children[i].coord.row,
                    ["type"] = AgentUiPolicy.ToApiMapPointType(children[i].PointType)
                });
            }
        }
        else if (rs.VisitedMapCoords.Count == 0)
        {
            // New act start: StartingMapPoint (the "ancient" entry node) is the only travelable point
            var start = rs.Map.StartingMapPoint;
            if (start != null)
            {
                options.Add(new Dictionary<string, object>
                {
                    ["index"] = 0,
                    ["col"] = start.coord.col,
                    ["row"] = start.coord.row,
                    ["type"] = AgentUiPolicy.ToApiMapPointType(start.PointType)
                });
            }
        }
    }

    private static void FillEventOptions(Dictionary<string, object> r, List<Dictionary<string, object>> options)
    {
        var nrun = NRun.Instance;
        if (nrun?.EventRoom == null) return;

        // Detect Ancient Event dialogue phase
        var layout = nrun.EventRoom.Layout;
        if (layout is NAncientEventLayout)
        {
            r["is_ancient"] = true;
            // Check if dialogue hitbox is still active (dialogue not finished)
            var hitbox = ((Node)layout).GetNodeOrNull<Node>("%DialogueHitbox");
            if (hitbox is Control ctrl && ctrl.Visible)
                r["dialogue_pending"] = true;
        }

        var buttons = UiHelper.FindAll<NEventOptionButton>(nrun.EventRoom);
        for (int i = 0; i < buttons.Count; i++)
        {
            var btn = buttons[i];
            if (!r.ContainsKey("event_id"))
            {
                var eid = btn.Event?.Id.ToString();
                if (eid != null) r["event_id"] = eid;
                // Event body text — use GetDesc to safely handle localization errors
                var bodyText = GetDesc(() => btn.Event?.Description?.GetFormattedText());
                if (bodyText != null) r["event_body"] = bodyText;
            }
            var text = GetDesc(() => btn.Option.Title.GetFormattedText()) ?? $"(option {i})";
            var opt = new Dictionary<string, object>
            {
                ["index"] = i,
                ["text"] = text,
                ["enabled"] = !btn.Option.IsLocked && btn.IsEnabled
            };
            var desc = GetDesc(() => btn.Option.Description?.GetFormattedText());
            if (!string.IsNullOrEmpty(desc)) opt["description"] = desc;
            options.Add(opt);
        }
    }

    private static void FillRewardOptions(List<Dictionary<string, object>> options)
    {
        var screen = NOverlayStack.Instance?.Peek() as NRewardsScreen;
        if (screen == null) return;
        var buttons = UiHelper.FindAll<NRewardButton>(screen);
        for (int i = 0; i < buttons.Count; i++)
        {
            var btn = buttons[i];
            var rw = btn.Reward;
            var d = new Dictionary<string, object> { ["index"] = i };
            switch (rw)
            {
                case GoldReward gr: d["type"] = "gold"; d["amount"] = gr.Amount; break;
                case PotionReward pr: d["type"] = "potion"; if (pr.Potion != null) d["id"] = pr.Potion.Id.ToString(); break;
                case CardReward: d["type"] = "card_reward"; break;
                case RelicReward rr: d["type"] = "relic"; if (rr.ClaimedRelic != null) d["id"] = rr.ClaimedRelic.Id.ToString(); break;
                default: d["type"] = rw?.GetType().Name ?? "unknown"; break;
            }
            d["claimed"] = !btn.IsEnabled;
            options.Add(d);
        }
    }

    private static void FillCardRewardOptions(List<Dictionary<string, object>> options)
    {
        var screen = NOverlayStack.Instance?.Peek() as NCardRewardSelectionScreen;
        if (screen == null) return;
        var holders = UiHelper.FindAll<NCardHolder>(screen);
        for (int i = 0; i < holders.Count; i++)
        {
            var c = holders[i].CardModel;
            if (c != null) options.Add(BuildCardInfo(i, c));
        }
    }

    private static void FillShopOptions(Dictionary<string, object> r, List<Dictionary<string, object>> options)
    {
        var nrun = NRun.Instance;
        if (nrun?.MerchantRoom == null) return;
        var shopRoom = nrun.MerchantRoom;

        var player = LocalContext.GetMe(RunManager.Instance.DebugOnlyGetState()!);
        r["gold"] = player?.Gold ?? 0;

        var slots = shopRoom.Inventory?.GetAllSlots();
        if (slots == null) return;
        int idx = 0;
        foreach (var slot in slots)
        {
            var entry = slot.Entry;
            if (!entry.IsStocked) continue;
            var d = new Dictionary<string, object>
            {
                ["index"] = idx,
                ["cost"] = entry.Cost,
                ["affordable"] = entry.EnoughGold
            };
            if (slot is NMerchantCardRemoval)
            {
                d["type"] = "card_removal";
            }
            else if (entry is MerchantCardEntry cardEntry)
            {
                var card = cardEntry.CreationResult?.Card;
                if (card != null)
                {
                    d["type"] = "card";
                    d["id"] = card.Id.ToString();
                    d["card_type"] = card.Type.ToString();
                    var desc = GetCardDesc(card);
                    if (desc != null) d["desc"] = desc;
                    if (cardEntry.IsOnSale) d["on_sale"] = true;
                }
            }
            else if (entry is MerchantRelicEntry relicEntry)
            {
                var relic = relicEntry.Model;
                if (relic != null)
                {
                    d["type"] = "relic";
                    d["id"] = relic.Id.ToString();
                    var desc = GetRelicDesc(relic);
                    if (desc != null) d["desc"] = desc;
                }
            }
            else if (entry is MerchantPotionEntry potionEntry)
            {
                var potion = potionEntry.Model;
                if (potion != null)
                {
                    d["type"] = "potion";
                    d["id"] = potion.Id.ToString();
                    var desc = GetPotionDesc(potion);
                    if (desc != null) d["desc"] = desc;
                }
            }
            else
            {
                d["type"] = slot.GetType().Name;
            }
            options.Add(d);
            idx++;
        }
    }

    private static void FillRestOptions(List<Dictionary<string, object>> options)
    {
        var nrun = NRun.Instance;
        if (nrun?.RestSiteRoom == null) return;
        var buttons = UiHelper.FindAll<NRestSiteButton>(nrun.RestSiteRoom);
        for (int i = 0; i < buttons.Count; i++)
        {
            var btn = buttons[i];
            options.Add(new Dictionary<string, object>
            {
                ["index"] = i,
                ["type"] = btn.Option.OptionId,
                ["enabled"] = btn.Option.IsEnabled
            });
        }
    }

    private static void FillTreasureOptions(List<Dictionary<string, object>> options, ref bool canSkip)
    {
        var nrun = NRun.Instance;
        var room = nrun?.TreasureRoom;
        if (room == null) return;

        var relicHolders = UiHelper.FindAll<NTreasureRoomRelicHolder>(room);
        var visibleRelics = relicHolders.Where(h => h.IsVisibleInTree()).ToList();

        if (visibleRelics.Count == 0)
        {
            // If proceed button is already enabled, chest was opened and looted
            if (room.ProceedButton?.IsEnabled == true)
            {
                canSkip = true;
                return;
            }

            // Chest closed — single option to open
            options.Add(new Dictionary<string, object>
            {
                ["index"] = 0,
                ["type"] = "open_chest"
            });
            return;
        }

        var enabledRelics = visibleRelics.Where(h => h.IsEnabled).ToList();
        for (int i = 0; i < enabledRelics.Count; i++)
        {
            var holder = enabledRelics[i];
            var d = new Dictionary<string, object> { ["index"] = i, ["type"] = "relic" };
            try
            {
                var relic = holder.Relic?.Model;
                if (relic != null)
                {
                    d["id"] = relic.Id.ToString();
                    d["rarity"] = relic.Rarity.ToString();
                }
            }
            catch { /* NRelic.Model throws if not yet initialized */ }
            options.Add(d);
        }

        canSkip = room.ProceedButton?.IsEnabled ?? false;
    }

    private static void FillOverlayOptions(List<Dictionary<string, object>> options)
    {
        var screen = NOverlayStack.Instance?.Peek();
        if (screen == null) return;
        var node = (Node)screen;

        var cardHolders = UiHelper.FindAll<NGridCardHolder>(node);
        if (cardHolders.Count > 0)
        {
            for (int i = 0; i < cardHolders.Count; i++)
            {
                var c = cardHolders[i].CardModel;
                if (c != null) options.Add(BuildCardInfo(i, c));
            }
            return;
        }

        var holders = UiHelper.FindAll<NCardHolder>(node);
        for (int i = 0; i < holders.Count; i++)
        {
            var c = holders[i].CardModel;
            if (c != null) options.Add(BuildCardInfo(i, c));
        }
    }

    private static readonly FieldInfo? PrefsField =
        typeof(NPlayerHand).GetField("_prefs", BindingFlags.NonPublic | BindingFlags.Instance);

    private static void FillHandSelectOptions(Dictionary<string, object> r, List<Dictionary<string, object>> options)
    {
        var hand = NPlayerHand.Instance;
        if (hand == null) return;

        r["in_combat"] = true;
        r["select_mode"] = hand.CurrentMode == NPlayerHand.Mode.UpgradeSelect ? "upgrade" : "select";

        // Read CardSelectorPrefs via reflection for min/max/prompt
        if (PrefsField != null)
        {
            try
            {
                var prefs = (MegaCrit.Sts2.Core.CardSelection.CardSelectorPrefs)PrefsField.GetValue(hand)!;
                r["min_select"] = prefs.MinSelect;
                r["max_select"] = prefs.MaxSelect;
                var prompt = GetDesc(() => prefs.Prompt.GetFormattedText());
                if (prompt != null) r["prompt"] = prompt;
            }
            catch { /* reflection failed, continue without prefs */ }
        }

        // ActiveHolders returns only Visible holders — already filtered by the selection filter
        var holders = hand.ActiveHolders;
        for (int i = 0; i < holders.Count; i++)
        {
            var cardNode = holders[i].CardNode;
            if (cardNode?.Model == null) continue;
            options.Add(BuildCardInfo(i, cardNode.Model));
        }

        // Also include combat state so agent has full context
        FillCombat(r);
    }

    // ── Fill: combat ──────────────────────────────────────

    private static void FillCombat(Dictionary<string, object> r)
    {
        var cm = CombatManager.Instance;
        r["turn"] = cm.IsPlayPhase ? "player" : "enemy";

        string? encounter = cm.DebugOnlyGetState()?.Encounter?.Id.ToString();
        if (encounter != null) r["detail"] = encounter;

        var cs = cm.DebugOnlyGetState();
        if (cs == null) return;
        var player = LocalContext.GetMe(cs);
        if (player == null) return;
        var pcs = player.PlayerCombatState;

        r["round"] = cs.RoundNumber;
        r["player"] = BuildPlayerCombat(player.Creature, pcs);
        r["hand"] = pcs != null ? BuildHandCards(pcs.Hand.Cards) : Array.Empty<object>();
        r["draw_pile_count"] = pcs?.DrawPile.Cards.Count ?? 0;
        r["discard_pile_count"] = pcs?.DiscardPile.Cards.Count ?? 0;
        r["exhaust_pile_count"] = pcs?.ExhaustPile.Cards.Count ?? 0;
        r["enemies"] = BuildEnemies(cs.HittableEnemies);
        r["potions"] = BuildPotions(player.PotionSlots);
        r["relics"] = BuildRelics(player.Relics);
    }

    // ── Fill: run context ─────────────────────────────────

    private static void FillRun(Dictionary<string, object> r)
    {
        var rs = RunManager.Instance.DebugOnlyGetState();
        if (rs == null) return;
        var player = LocalContext.GetMe(rs);
        if (player == null) return;

        var run = new Dictionary<string, object>
        {
            ["character"] = player.Character.Id.ToString(),
            ["act"] = rs.Act?.Id.ToString() ?? "UNKNOWN",
            ["hp"] = $"{player.Creature.CurrentHp}/{player.Creature.MaxHp}",
            ["gold"] = player.Gold,
            ["deck"] = player.Deck.Cards.Select(c => c.Id.ToString()).ToList(),
            ["relics"] = BuildRelics(player.Relics),
            ["potions"] = BuildPotions(player.PotionSlots),
            ["potion_max_slots"] = player.MaxPotionCount
        };

        var current = rs.CurrentMapCoord;
        if (current.HasValue)
        {
            run["map"] = new { col = current.Value.col, row = current.Value.row };
        }

        if (rs.Map != null)
        {
            run["map_graph"] = MapGraphSerializer.Build(rs.Map, rs.VisitedMapCoords, current);
        }

        r["run"] = run;
    }

    // ── POST response context ─────────────────────────────

    internal static Dictionary<string, object> ReadContext()
    {
        var result = new Dictionary<string, object> { ["ok"] = true };
        var (phase, context) = DetectPhase();
        result["phase"] = phase;

        try
        {
            switch (phase)
            {
                case "combat":
                    FillCombat(result);
                    break;
                case "choose":
                    if (context != null) result["context"] = context;
                    if (CombatManager.Instance.IsInProgress)
                        result["in_combat"] = true;
                    FillChoose(result, context);
                    break;
                case "game_over":
                case "main_menu":
                    break;
            }
        }
        catch (Exception e)
        {
            Log.Error($"[Agent] ReadContext error: {e.Message}");
        }

        return result;
    }

    // ── Helpers ────────────────────────────────────────────

    private static string? GetCardDesc(CardModel c, PileType fallbackPileType = PileType.None, Creature? target = null)
    {
        var dynamicDesc = GetDesc(() =>
        {
            var pileType = c.Pile?.Type ?? fallbackPileType;
            return c.GetDescriptionForPile(pileType, target);
        });
        return dynamicDesc ?? GetDesc(() => c.Description.GetFormattedText());
    }

    private static string? GetRelicDesc(RelicModel relic)
    {
        return GetDesc(() => relic.DynamicDescription.GetFormattedText())
               ?? GetDesc(() => relic.Description.GetFormattedText());
    }

    private static string? GetPotionDesc(PotionModel potion)
    {
        return GetDesc(() => potion.DynamicDescription.GetFormattedText())
               ?? GetDesc(() => potion.Description.GetFormattedText());
    }

    private static string? GetPowerDesc(PowerModel power)
    {
        var smart = GetDesc(() =>
        {
            var desc = power.SmartDescription;
            desc.Add("Amount", power.Amount);
            desc.Add("singleStarIcon", "[img]res://images/packed/sprite_fonts/star_icon.png[/img]");
            desc.Add("energyPrefix", EnergyIconHelper.GetPrefix(power));
            power.DynamicVars.AddTo(desc);
            return desc.GetFormattedText();
        });
        if (smart != null) return smart;

        var basic = GetDesc(() =>
        {
            var desc = power.Description;
            desc.Add("Amount", power.Amount);
            desc.Add("singleStarIcon", "[img]res://images/packed/sprite_fonts/star_icon.png[/img]");
            desc.Add("energyPrefix", EnergyIconHelper.GetPrefix(power));
            power.DynamicVars.AddTo(desc);
            return desc.GetFormattedText();
        });
        return basic ?? GetDesc(() => power.Description.GetFormattedText());
    }

    private static Dictionary<string, object> BuildCardInfo(int index, CardModel c)
    {
        var d = new Dictionary<string, object>
        {
            ["index"] = index,
            ["id"] = c.Id.ToString(),
            ["type"] = c.Type.ToString(),
            ["cost"] = c.EnergyCost.CostsX ? -1 : c.EnergyCost.Canonical
        };
        var kw = c.Keywords.Where(k => k != CardKeyword.None).Select(k => k.ToString()).ToList();
        if (kw.Count > 0) d["keywords"] = kw;
        if (c.CurrentUpgradeLevel > 0) d["upgrade_level"] = c.CurrentUpgradeLevel;
        var desc = GetCardDesc(c);
        if (desc != null) d["desc"] = desc;
        return d;
    }

    private static Dictionary<string, object> BuildPlayerCombat(Creature creature, PlayerCombatState? pcs)
    {
        var d = new Dictionary<string, object>
        {
            ["hp"] = $"{creature.CurrentHp}/{creature.MaxHp}",
            ["energy"] = $"{pcs?.Energy ?? 0}/{pcs?.MaxEnergy ?? 0}"
        };
        if (creature.Block > 0) d["block"] = creature.Block;
        var powers = BuildPowers(creature.Powers);
        if (powers.Count > 0) d["powers"] = powers;
        return d;
    }

    private static List<Dictionary<string, object>> BuildHandCards(IReadOnlyList<CardModel> cards)
    {
        var list = new List<Dictionary<string, object>>();
        for (int i = 0; i < cards.Count; i++)
        {
            var c = cards[i];
            var card = new Dictionary<string, object>
            {
                ["index"] = i,
                ["id"] = c.Id.ToString(),
                ["cost"] = c.EnergyCost.CostsX ? -1 : c.EnergyCost.GetAmountToSpend(),
                ["can_play"] = c.CanPlay(),
                ["target_type"] = c.TargetType.ToString(),
                ["type"] = c.Type.ToString()
            };
            var kw = c.Keywords.Where(k => k != CardKeyword.None).Select(k => k.ToString()).ToList();
            if (kw.Count > 0) card["keywords"] = kw;
            if (c.CurrentUpgradeLevel > 0) card["upgrade_level"] = c.CurrentUpgradeLevel;
            var desc = GetCardDesc(c, PileType.Hand, c.CurrentTarget);
            if (desc != null) card["desc"] = desc;
            list.Add(card);
        }
        return list;
    }

    private static List<Dictionary<string, object>> BuildEnemies(IReadOnlyList<Creature> enemies)
    {
        var list = new List<Dictionary<string, object>>();
        for (int i = 0; i < enemies.Count; i++)
        {
            var e = enemies[i];
            var monster = e.Monster;
            var enemy = new Dictionary<string, object>
            {
                ["index"] = i,
                ["id"] = monster?.Id.ToString() ?? "UNKNOWN",
                ["name"] = monster?.Title.GetFormattedText() ?? "Unknown",
                ["hp"] = $"{e.CurrentHp}/{e.MaxHp}",
                ["move_id"] = monster?.NextMove?.Id ?? "UNKNOWN",
                ["intent"] = BuildIntent(e, monster)
            };
            if (e.Block > 0) enemy["block"] = e.Block;
            var powers = BuildPowers(e.Powers);
            if (powers.Count > 0) enemy["powers"] = powers;
            if (e.IsStunned) enemy["is_stunned"] = true;
            list.Add(enemy);
        }
        return list;
    }

    private static List<Dictionary<string, object>> BuildIntent(Creature creature, MonsterModel? monster)
    {
        var result = new List<Dictionary<string, object>>();
        if (monster?.NextMove?.Intents == null) return result;

        var targets = new[] { creature }; // placeholder for damage calc
        try
        {
            // Get player creatures as targets for damage calculation
            var cs = creature.CombatState;
            var playerCreatures = cs?.Players.Select(p => p.Creature).ToList();
            var damageTargets = playerCreatures?.Count > 0
                ? (IEnumerable<Creature>)playerCreatures
                : targets;

            foreach (var intent in monster.NextMove.Intents)
            {
                var d = new Dictionary<string, object>
                {
                    ["type"] = intent.IntentType.ToString().ToLower()
                };
                if (intent is AttackIntent atk)
                {
                    try
                    {
                        d["damage"] = atk.GetSingleDamage(damageTargets, creature);
                        d["hits"] = atk.Repeats;
                    }
                    catch { /* damage calc may fail */ }
                }
                result.Add(d);
            }
        }
        catch { /* intent enumeration failed */ }
        return result;
    }

    private static List<Dictionary<string, object>> BuildPowers(IReadOnlyList<PowerModel> powers)
    {
        return powers.Select(p =>
        {
            var d = new Dictionary<string, object>
            {
                ["id"] = p.Id.ToString(),
                ["amount"] = p.Amount
            };
            var desc = GetPowerDesc(p);
            if (desc != null) d["desc"] = desc;
            return d;
        }).ToList();
    }

    private static List<Dictionary<string, object>> BuildRelics(IReadOnlyList<RelicModel> relics)
    {
        return relics.Select(r =>
        {
            var d = new Dictionary<string, object> { ["id"] = r.Id.ToString() };
            var desc = GetRelicDesc(r);
            if (desc != null) d["desc"] = desc;
            return d;
        }).ToList();
    }

    private static List<object?> BuildPotions(IReadOnlyList<PotionModel?> slots)
    {
        var list = new List<object?>();
        for (int i = 0; i < slots.Count; i++)
        {
            var p = slots[i];
            if (p != null)
            {
                var d = new Dictionary<string, object> { ["index"] = i, ["id"] = p.Id.ToString() };
                if (p.TargetType == TargetType.AnyEnemy)
                    d["needs_target"] = true;
                var desc = GetPotionDesc(p);
                if (desc != null) d["desc"] = desc;
                list.Add(d);
            }
            else
            {
                list.Add(null);
            }
        }
        return list;
    }
}
