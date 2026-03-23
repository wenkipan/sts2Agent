using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Helpers;
using MegaCrit.Sts2.Core.Models;

namespace Sts2Agent;

/// <summary>
/// GET /dump/{type} — 导出游戏静态数据为 grep 友好的纯文本。
/// 游戏更新后跑一次 curl 保存即可。
/// </summary>
public static class DataDumper
{
    private static readonly Regex BbCodeRegex = new(@"\[/?[a-zA-Z_]+\]", RegexOptions.Compiled);
    private static string Strip(string s) => BbCodeRegex.Replace(s, "").Trim();

    private static string Safe(string s) => s.Replace("|", "/").Replace("\n", " ").Replace("\r", "");

    private static string? TryDesc(Func<string> getter)
    {
        try
        {
            var raw = getter();
            if (string.IsNullOrWhiteSpace(raw)) return null;
            return Safe(Strip(raw));
        }
        catch
        {
            return null;
        }
    }

    private static string RenderCardDesc(CardModel card)
    {
        return TryDesc(() => card.GetDescriptionForPile(PileType.None))
               ?? TryDesc(() => card.Description.GetFormattedText())
               ?? "";
    }

    private static string RenderRelicDesc(RelicModel relic)
    {
        return TryDesc(() => relic.DynamicDescription.GetFormattedText())
               ?? TryDesc(() => relic.Description.GetFormattedText())
               ?? "";
    }

    private static string RenderPotionDesc(PotionModel potion)
    {
        return TryDesc(() => potion.DynamicDescription.GetFormattedText())
               ?? TryDesc(() => potion.Description.GetFormattedText())
               ?? "";
    }

    private static string RenderPowerDesc(PowerModel power)
    {
        var smart = TryDesc(() =>
        {
            var desc = power.SmartDescription;
            desc.Add("Amount", power.Amount);
            desc.Add("singleStarIcon", "[img]res://images/packed/sprite_fonts/star_icon.png[/img]");
            desc.Add("energyPrefix", EnergyIconHelper.GetPrefix(power));
            power.DynamicVars.AddTo(desc);
            return desc.GetFormattedText();
        });
        if (!string.IsNullOrEmpty(smart)) return smart;

        var basic = TryDesc(() =>
        {
            var desc = power.Description;
            desc.Add("Amount", power.Amount);
            desc.Add("singleStarIcon", "[img]res://images/packed/sprite_fonts/star_icon.png[/img]");
            desc.Add("energyPrefix", EnergyIconHelper.GetPrefix(power));
            power.DynamicVars.AddTo(desc);
            return desc.GetFormattedText();
        });
        if (!string.IsNullOrEmpty(basic)) return basic;

        return TryDesc(() => power.Description.GetFormattedText()) ?? "";
    }

    public static string Dump(string type)
    {
        return MainThread.Read(() =>
        {
            return type switch
            {
                "cards" => DumpCards(),
                "relics" => DumpRelics(),
                "potions" => DumpPotions(),
                "powers" => DumpPowers(),
                _ => throw new ArgumentException($"Unknown dump type: {type}. Valid: cards, relics, potions, powers")
            };
        });
    }

    private static string DumpCards()
    {
        var sb = new StringBuilder();
        sb.AppendLine("# ID | Cost | Type | Rarity | Keywords | Description");
        foreach (var c in ModelDb.AllCards.OrderBy(c => c.Id.ToString()))
        {
            try
            {
                string cost = c.EnergyCost.CostsX ? "X" : c.EnergyCost.Canonical.ToString();
                string type = c.Type.ToString();
                string rarity = c.Rarity.ToString();
                string desc = RenderCardDesc(c);
                var kw = c.Keywords.Where(k => k != CardKeyword.None).Select(k => k.ToString());
                string keywords = string.Join(",", kw);
                sb.AppendLine($"{c.Id} | {cost} | {type} | {rarity} | {keywords} | {desc}");
            }
            catch { /* skip cards that fail to resolve */ }
        }
        return sb.ToString();
    }

    private static string DumpRelics()
    {
        var sb = new StringBuilder();
        sb.AppendLine("# ID | Rarity | Description");
        foreach (var r in ModelDb.AllRelics.OrderBy(r => r.Id.ToString()))
        {
            try
            {
                string desc = RenderRelicDesc(r);
                sb.AppendLine($"{r.Id} | {r.Rarity} | {desc}");
            }
            catch { }
        }
        return sb.ToString();
    }

    private static string DumpPotions()
    {
        var sb = new StringBuilder();
        sb.AppendLine("# ID | Rarity | Description");
        foreach (var p in ModelDb.AllPotions.OrderBy(p => p.Id.ToString()))
        {
            try
            {
                string desc = RenderPotionDesc(p);
                sb.AppendLine($"{p.Id} | {p.Rarity} | {desc}");
            }
            catch { }
        }
        return sb.ToString();
    }

    private static string DumpPowers()
    {
        var sb = new StringBuilder();
        sb.AppendLine("# ID | Description");
        foreach (var p in ModelDb.AllPowers.OrderBy(p => p.Id.ToString()))
        {
            try
            {
                string desc = RenderPowerDesc(p);
                sb.AppendLine($"{p.Id} | {desc}");
            }
            catch { }
        }
        return sb.ToString();
    }
}
