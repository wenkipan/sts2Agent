using System;
using MegaCrit.Sts2.Core.Map;

namespace Sts2Agent;

internal enum InteractableWaitKind
{
    None,
    RestSite,
    Event,
    Shop,
    Treasure,
    Overlay
}

internal static class AgentUiPolicy
{
    internal static InteractableWaitKind GetInteractableWaitKind(string? context) =>
        context switch
        {
            "rest_site" => InteractableWaitKind.RestSite,
            "event" => InteractableWaitKind.Event,
            "shop" => InteractableWaitKind.Shop,
            "treasure" => InteractableWaitKind.Treasure,
            "deck_upgrade" or "deck_transform" or "deck_enchant"
                or "deck_card_select" or "simple_card_select"
                or "choose_a_card" or "choose_a_relic" or "choose_a_bundle"
                or "crystal_sphere"
                => InteractableWaitKind.Overlay,
            _ => InteractableWaitKind.None,
        };

    internal static string ToApiMapPointType(MapPointType pointType) => ToSnakeCase(pointType.ToString());

    internal static bool RestChoiceResolved(string phase, string? context, bool proceedVisible, bool proceedEnabled) =>
        !string.Equals(phase, "choose", StringComparison.Ordinal)
        || !string.Equals(context, "rest_site", StringComparison.Ordinal)
        || (proceedVisible && proceedEnabled);

    internal static bool OverlaySelectionCompleted(bool overlayStillOpen) => !overlayStillOpen;

    private static string ToSnakeCase(string value)
    {
        if (string.IsNullOrEmpty(value)) return value;

        var chars = new System.Text.StringBuilder(value.Length + 4);
        for (int i = 0; i < value.Length; i++)
        {
            var ch = value[i];
            if (char.IsUpper(ch))
            {
                if (i > 0) chars.Append('_');
                chars.Append(char.ToLowerInvariant(ch));
            }
            else
            {
                chars.Append(ch);
            }
        }

        return chars.ToString();
    }
}
