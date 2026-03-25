using System;

namespace Sts2Agent;

internal readonly record struct DecisionStateSnapshot(
    string Phase,
    string? Turn,
    string? Context
);

internal enum PhaseTransitionWaitKind
{
    Interactable,
    DecisionReady
}

internal static class DecisionState
{
    internal static bool IsDecisionReady(DecisionStateSnapshot snapshot) =>
        snapshot.Phase switch
        {
            "combat" => string.Equals(snapshot.Turn, "player", StringComparison.Ordinal),
            "choose" or "game_over" or "main_menu" => true,
            _ => false,
        };

    internal static PhaseTransitionWaitKind WaitKindAfterPhaseChange(DecisionStateSnapshot snapshot) =>
        snapshot.Phase == "combat"
            ? PhaseTransitionWaitKind.DecisionReady
            : PhaseTransitionWaitKind.Interactable;
}
